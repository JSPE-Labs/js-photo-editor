#[path="neighbour_windows.rs"]
mod neighbour_windows;
use crate::parity::{self, Blob};
use anyhow::{Result, ensure};
use burn::tensor::{
    Device, Tensor, TensorData, activation, module,
    ops::{ConvOptions, ConvTransposeOptions, DeformConvOptions, PadMode},
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{cell::RefCell, collections::BTreeMap, fs, path::Path, time::Instant};

const CHECKPOINT: &str = "b31bc8e21022389b0b209a9d1e6649485ed4dacc552b7ea04612df5f7515fcf2";
const MANIFEST: &str = "3a56d706ee2e6f06a55293b9ea4b10372bc5bd126ef69077f19beb72f3c87b8e";
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Weights {
    version: u32,
    checkpoint_sha256: String,
    model: String,
    dtype: String,
    tensors: BTreeMap<String, Blob>,
    parameters: usize,
}
pub struct Model {
    conv: BTreeMap<String, Tensor<4>>,
    linear: BTreeMap<String, Tensor<2>>,
    bias: BTreeMap<String, Tensor<1>>,
    selectors: BTreeMap<String, Tensor<4>>,
    binding_limit: u64,
    neighbour_rows: Option<usize>,
    trace: RefCell<Option<Vec<Value>>>,
}

fn expected() -> BTreeMap<String, Vec<usize>> {
    let mut map = BTreeMap::new();
    for (n, s) in [
        ("head", [32, 8, 3, 3]),
        ("down1.1", [64, 32, 2, 2]),
        ("down2.1", [128, 64, 2, 2]),
        ("up2.0", [128, 64, 2, 2]),
        ("up1.0", [64, 32, 2, 2]),
        ("tail", [4, 32, 3, 3]),
    ] {
        map.insert(format!("{n}.weight"), s.to_vec());
    }
    for (name, c, kh, kw) in [
        ("down1.0", 32, 5, 5),
        ("down2.0", 64, 3, 5),
        ("body.0", 128, 3, 3),
        ("up2.1", 64, 3, 5),
        ("up1.1", 32, 5, 5),
    ] {
        let k = kh * kw;
        let ck = c * k;
        for side in ["encoder", "decoder"] {
            map.insert(format!("{name}.{side}.0.dwconv.weight"), vec![c, 1, 7, 7]);
            map.insert(format!("{name}.{side}.0.ffn.ffn.0.weight"), vec![c * 2, c]);
            map.insert(format!("{name}.{side}.0.ffn.ffn.4.weight"), vec![c, c * 2]);
        }
        for i in [0, 2, 4, 6, 8, 10] {
            let cout = if i == 10 { 2 * k } else { c };
            let kernel = if i == 0 || i == 10 { 1 } else { 3 };
            map.insert(
                format!("{name}.offset_cnn.cnn.{i}.weight"),
                vec![cout, c, kernel, kernel],
            );
            map.insert(format!("{name}.offset_cnn.cnn.{i}.bias"), vec![cout]);
        }
        map.insert(format!("{name}.dct_sub.weight"), vec![ck, k, 1, 1]);
        for i in [0, 1, 3, 4, 6, 7] {
            let depth = i == 1 || i == 4 || i == 7;
            map.insert(
                format!("{name}.wiener_sub.{i}.weight"),
                if depth {
                    vec![ck, 1, 3, 3]
                } else {
                    vec![ck, ck, 1, 1]
                },
            );
        }
        map.insert(format!("{name}.inv_dct_sub.0.weight"), vec![ck, k, 1, 1]);
        map.insert(format!("{name}.inv_dct_sub.1.weight"), vec![c, ck, 1, 1]);
    }
    map
}
impl Model {
    pub fn load(path: &Path, device: &Device, binding_limit: u64) -> Result<Self> {
        let bytes = fs::read(path)?;
        let folder = path.parent().unwrap();
        Self::from_reader(&bytes, device, binding_limit, |blob| parity::read(folder, blob))
    }
    // Browser callers provide verified local bytes; graph/math and native file
    // loading share this path without adding a filesystem dependency to JS.
    pub fn from_reader(
        bytes: &[u8],
        device: &Device,
        binding_limit: u64,
        mut read: impl FnMut(&Blob) -> Result<Vec<f32>>,
    ) -> Result<Self> {
        ensure!(
            parity::hash(bytes) == MANIFEST,
            "Unrecognized offline weight manifest"
        );
        let weights: Weights = serde_json::from_slice(bytes)?;
        ensure!(
            weights.version == 1
                && weights.checkpoint_sha256 == CHECKPOINT
                && weights.model == "SimpleBlockMatchingUNet-8-4-32-25-15-9"
                && weights.dtype == "float32-le",
            "Wrong model/version/dtype"
        );
        let specs = expected();
        ensure!(
            weights.tensors.len() == specs.len(),
            "Unexpected weight key count"
        );
        ensure!(weights.parameters == 15_282_866, "Parameter count mismatch");
        for (name, shape) in &specs {
            ensure!(
                weights.tensors.get(name).map(|b| &b.shape) == Some(shape),
                "Missing/wrong-shaped weight {name}"
            );
        }
        let mut model = Self {
            conv: BTreeMap::new(),
            linear: BTreeMap::new(),
            bias: BTreeMap::new(),
            selectors: BTreeMap::new(),
            binding_limit,
            neighbour_rows: None,
            trace: RefCell::new(None),
        };
        for (name, blob) in &weights.tensors {
            match blob.shape.len() {
                4 => {
                    model
                        .conv
                        .insert(name.clone(), Tensor::from_data(TensorData::new(read(blob)?, blob.shape.clone()), device));
                }
                2 => {
                    model
                        .linear
                        .insert(name.clone(), Tensor::from_data(TensorData::new(read(blob)?, blob.shape.clone()), device));
                }
                1 => {
                    model
                        .bias
                        .insert(name.clone(), Tensor::from_data(TensorData::new(read(blob)?, blob.shape.clone()), device));
                }
                _ => anyhow::bail!("Invalid weight rank"),
            }
        }
        for (name, c, kh, kw) in [
            ("down1.0", 32, 5, 5),
            ("down2.0", 64, 3, 5),
            ("body.0", 128, 3, 3),
            ("up2.1", 64, 3, 5),
            ("up1.1", 32, 5, 5),
        ] {
            let k = kh * kw;
            let mut data = vec![0f32; c * k * k];
            for ch in 0..c {
                for j in 0..k {
                    data[(ch * k + j) * k + j] = 1.;
                }
            }
            model.selectors.insert(
                name.into(),
                Tensor::from_data(TensorData::new(data, [c * k, 1, kh, kw]), device),
            );
        }
        Ok(model)
    }
    pub fn stream_neighbours(&mut self, rows: usize) -> Result<()> {
        ensure!((1..=256).contains(&rows), "Neighbour row span must be1..256");
        self.neighbour_rows=Some(rows);Ok(())
    }
    pub fn trace_start(&self) {
        *self.trace.borrow_mut() = Some(Vec::new());
    }
    pub fn trace_finish(&self) -> Vec<Value> {
        self.trace.borrow_mut().take().unwrap_or_default()
    }
    fn measured<const D: usize>(
        &self,
        name: &str,
        device: Device,
        op: impl FnOnce() -> Tensor<D>,
    ) -> Tensor<D> {
        if self.trace.borrow().is_none() {
            return op();
        }
        let pending = Instant::now();
        device.sync().expect("trace pre-sync");
        let pending_ms = pending.elapsed().as_secs_f64() * 1000.;
        let start = Instant::now();
        let result = op();
        device.sync().expect("trace post-sync");
        self.trace.borrow_mut().as_mut().unwrap().push(json!({"name":name,"outputShape":result.dims().to_vec(),"elapsedMs":start.elapsed().as_secs_f64()*1000.,"pendingBeforeMs":pending_ms}));
        result
    }
    fn conv(
        &self,
        name: &str,
        x: Tensor<4>,
        stride: usize,
        pad: usize,
        groups: usize,
    ) -> Tensor<4> {
        self.measured(name, x.device(), || {
            module::conv2d(
                x,
                self.conv[&format!("{name}.weight")].clone(),
                self.bias.get(&format!("{name}.bias")).cloned(),
                ConvOptions::new([stride; 2], [pad; 2], [1; 2], groups),
            )
        })
    }
    fn linear(&self, name: &str, x: Tensor<3>) -> Tensor<3> {
        let [_, _, cin] = x.dims();
        let weight = self.linear[&format!("{name}.weight")].clone();
        let cout = weight.dims()[0];
        self.measured(name, x.device(), || {
            x.matmul(weight.transpose().reshape([1, cin, cout]))
        })
    }
    fn convnext(&self, name: &str, x: Tensor<4>) -> Tensor<4> {
        let [b, c, h, w] = x.dims();
        let y = self
            .conv(&format!("{name}.dwconv"), x.clone(), 1, 3, c)
            .permute([0, 2, 3, 1])
            .reshape([b, h * w, c]);
        let y = activation::relu(self.linear(&format!("{name}.ffn.ffn.0"), y));
        let y = self
            .linear(&format!("{name}.ffn.ffn.4"), y)
            .reshape([b, h, w, c])
            .permute([0, 3, 1, 2]);
        x + y
    }
    fn block(&self, name: &str, x: Tensor<4>, kh: usize, kw: usize) -> Tensor<4> {
        let c = x.dims()[1];
        let x = self.convnext(&format!("{name}.encoder.0"), x);
        let mut offset = x.clone();
        for i in [0, 2, 4, 6, 8, 10] {
            offset = self.conv(
                &format!("{name}.offset_cnn.cnn.{i}"),
                offset,
                1,
                if i == 0 || i == 10 { 0 } else { 1 },
                1,
            );
            if i != 10 {
                offset = activation::leaky_relu(offset, 0.1);
            }
        }
        let offset = offset.tanh() * 9.;
        if let Some(rows)=self.neighbour_rows {
            return self.stream_block(name,x,offset,c,kh,kw,rows);
        }
        let blocks = self.measured(&format!("{name}.deform"), x.device(), || {
            module::deform_conv2d(
                x,
                offset,
                self.selectors[name].clone(),
                None,
                None,
                DeformConvOptions::new([1, 1], [kh / 2, kw / 2], [1, 1], c, 1),
            )
        });
        let result=self.filter_neighbours(name,blocks,c,kh,kw);
        self.convnext(&format!("{name}.decoder.0"),result)
    }
    fn stream_block(&self,name:&str,x:Tensor<4>,offset:Tensor<4>,c:usize,kh:usize,kw:usize,rows:usize)->Tensor<4>{
        let [_,_,h,w]=x.dims();let device=x.device();
        let mut output=Tensor::<4>::zeros([1,c,h,w],&device);
        // Three depthwise3x3 Wiener layers need exactly three input rows.
        // Learned offsets stay within +/-9; the selector adds kh/2.
        for window in neighbour_windows::windows(h,rows,kh).expect("validated selected model geometry") {
            let y=window.start;let end=window.end;
            let filter_top=window.filter_start;let filter_end=window.filter_end;
            let sample_top=window.sample_start;let sample_end=window.sample_end;
            let base=Tensor::<4>::from_data(TensorData::new(
                neighbour_windows::offset_bases(window,kh,kw),[1,2*kh*kw,sample_end-sample_top,1]),&device);
            let cropped=offset.clone().slice([0..1,0..2*kh*kw,sample_top..sample_end,0..w]);
            // Retain tile-global FP32 coordinate rounding before rebasing Y.
            let rebased=(cropped+base.clone())-base;
            let sampled=module::deform_conv2d(
                x.clone().slice([0..1,0..c,sample_top..sample_end,0..w]),
                rebased,
                self.selectors[name].clone(),None,None,
                DeformConvOptions::new([1,1],[kh/2,kw/2],[1,1],c,1));
            let blocks=sampled.slice([0..1,0..c*kh*kw,filter_top-sample_top..filter_end-sample_top,0..w]);
            let filtered=self.filter_neighbours(name,blocks,c,kh,kw);
            let core=filtered.slice([0..1,0..c,y-filter_top..end-filter_top,0..w]);
            output=output.slice_assign([0..1,0..c,y..end,0..w],core);
        }
        // The decoder's7x7 spatial operation sees the assembled global field.
        self.convnext(&format!("{name}.decoder.0"),output)
    }
    fn filter_neighbours(&self,name:&str,blocks:Tensor<4>,c:usize,kh:usize,kw:usize)->Tensor<4>{
        // Official groups=1 makes (g f K)->(f K g) the identity ordering.
        let dct = self.conv(&format!("{name}.dct_sub"), blocks.clone(), 1, 0, c);
        let mut wiener = blocks;
        for i in [0, 1, 3, 4, 6, 7] {
            let depth = i == 1 || i == 4 || i == 7;
            wiener = self.conv(
                &format!("{name}.wiener_sub.{i}"),
                wiener,
                1,
                if depth { 1 } else { 0 },
                if depth { c * kh * kw } else { 1 },
            );
            if i == 1 || i == 4 {
                // Equivalent ReLU for finite F32, avoiding comparison-mask materialization.
                wiener = wiener.clamp(0., f32::INFINITY);
            }
            if i == 7 {
                wiener = activation::sigmoid(wiener);
            }
        }
        let result = self.conv(&format!("{name}.inv_dct_sub.0"), dct * wiener, 1, 0, c);
        let result = self.conv(&format!("{name}.inv_dct_sub.1"), result, 1, 0, 1);
        result
    }
    fn up(&self, name: &str, x: Tensor<4>) -> Tensor<4> {
        self.measured(name, x.device(), || {
            module::conv_transpose2d(
                x,
                self.conv[&format!("{name}.weight")].clone(),
                None,
                ConvTransposeOptions::new([2, 2], [0, 0], [0, 0], [1, 1], 1),
            )
        })
    }
    pub fn forward(&self, x: Tensor<4>) -> Result<Tensor<4>> {
        let [b, c, h, w] = x.dims();
        ensure!(
            b == 1 && c == 8 && h >= 4 && w >= 4,
            "Expected NCHW1x8 input, axes>=4"
        );
        let ph = (4 - h % 4) % 4;
        let pw = (4 - w % 4) % 4;
        let resident_h=self.neighbour_rows.map(|rows|(rows+28).min(h+ph)).unwrap_or(h+ph);
        let largest = resident_h as u64 * (w + pw) as u64 * 800 * 4;
        ensure!(
            largest <= self.binding_limit,
            "Neighbour buffer {largest} exceeds storage binding limit {}",
            self.binding_limit
        );
        let x = if ph + pw > 0 {
            x.pad(
                [(ph / 2, ph - ph / 2), (pw / 2, pw - pw / 2)],
                PadMode::Reflect,
            )
        } else {
            x
        };
        let f0 = self.conv("head", x, 1, 1, 1);
        let f1 = self.conv("down1.1", self.block("down1.0", f0.clone(), 5, 5), 2, 0, 1);
        let f2 = self.conv("down2.1", self.block("down2.0", f1.clone(), 3, 5), 2, 0, 1);
        let f2 = self.block("body.0", f2.clone(), 3, 3) + f2;
        let f1 = self.block("up2.1", self.up("up2.0", f2), 3, 5) + f1;
        let f0 = self.block("up1.1", self.up("up1.0", f1), 5, 5) + f0;
        let out = self.conv("tail", f0, 1, 1, 1);
        Ok(out.slice([0..1, 0..4, ph / 2..ph / 2 + h, pw / 2..pw / 2 + w]))
    }
    pub fn core(&self, x: Tensor<4>, rect: [usize; 4]) -> Result<Tensor<4>> {
        let [_, _, h, w] = x.dims();
        let [y, left, hh, ww] = rect;
        ensure!(
            h % 4 == 0 && w % 4 == 0 && y + hh <= h && left + ww <= w,
            "Core requires one global padded grid"
        );
        let top = y.saturating_sub(128) / 4 * 4;
        let start = left.saturating_sub(128) / 4 * 4;
        let bottom = ((y + hh + 128).div_ceil(4) * 4).min(h);
        let end = ((left + ww + 128).div_ceil(4) * 4).min(w);
        let result = self.forward(x.slice([0..1, 0..8, top..bottom, start..end]))?;
        Ok(result.slice([
            0..1,
            0..4,
            y - top..y - top + hh,
            left - start..left - start + ww,
        ]))
    }
}
fn crop(data: &[f32], h: usize, w: usize, rect: [usize; 4]) -> Vec<f32> {
    let [y, left, hh, ww] = rect;
    let mut out = Vec::with_capacity(4 * hh * ww);
    for c in 0..4 {
        for row in y..y + hh {
            out.extend_from_slice(&data[(c * h + row) * w + left..(c * h + row) * w + left + ww]);
        }
    }
    out
}
pub fn tiles(
    weights: &Path,
    fixtures: &Path,
    output: &Path,
    device: &Device,
    adapter: Value,
) -> Result<Value> {
    let model = Model::load(
        weights,
        device,
        adapter["maxStorageBufferBindingSize"].as_u64().unwrap(),
    )?;
    let manifest: Value = serde_json::from_slice(&fs::read(fixtures)?)?;
    let folder = fixtures.parent().unwrap();
    let mut rows = vec![];
    fs::create_dir_all(output)?;
    for case in manifest["cases"].as_array().unwrap() {
        let blob: Blob = serde_json::from_value(case["inputs"]["x"].clone())?;
        let expected: Blob = serde_json::from_value(case["expected"].clone())?;
        let reference = parity::read(folder, &expected)?;
        let x = parity::tensor::<4>(folder, &blob, device)?;
        let [_, _, h, w] = x.dims();
        let started = Instant::now();
        let whole = model
            .forward(x.clone())?
            .into_data()
            .to_vec::<f32>()
            .map_err(|e| anyhow::anyhow!("{e:?}"))?;
        let (max, relative) = parity::errors(&whole, &reference)?;
        rows.push(json!({"name":case["name"],"comparison":"native-whole/PyTorch-whole","verdict":if max<=5e-4&&relative<=1e-4{"GREEN"}else{"RED"},"maxAbs":max,"relativeRMSE":relative,"elapsedMs":started.elapsed().as_secs_f64()*1000.}));
        for core in case["cores"].as_array().unwrap() {
            let rect: [usize; 4] = serde_json::from_value(core.clone())?;
            let started = Instant::now();
            let actual = model
                .core(x.clone(), rect)?
                .into_data()
                .to_vec::<f32>()
                .map_err(|e| anyhow::anyhow!("{e:?}"))?;
            let elapsed = started.elapsed().as_secs_f64() * 1000.;
            for (name, refdata) in [
                ("native-tile/native-whole", &whole),
                ("native-tile/PyTorch-whole", &reference),
            ] {
                let (max, relative) = parity::errors(&actual, &crop(refdata, h, w, rect))?;
                rows.push(json!({"name":case["name"],"core":rect,"comparison":name,"verdict":if max<=5e-4&&relative<=1e-4{"GREEN"}else{"RED"},"maxAbs":max,"relativeRMSE":relative,"elapsedMs":elapsed}));
            }
        }
    }
    let green = rows.iter().filter(|r| r["verdict"] == "GREEN").count();
    let report = json!({"scope":"Two fixed global padded grids, four tile cores; comparisons counted separately","population":rows.len(),"GREEN":green,"RED":rows.len()-green,"uninspected":0,"adapter":adapter,"checks":rows,"memoryPoolUsage":format!("{:?}",device.memory_pool_usage())});
    fs::write(
        output.join("report.json"),
        serde_json::to_vec_pretty(&report)?,
    )?;
    Ok(report)
}
pub fn verify(
    weights: &Path,
    fixtures: &Path,
    output: &Path,
    device: &Device,
    adapter: Value,
) -> Result<Value> {
    let load = Instant::now();
    let model = Model::load(
        weights,
        device,
        adapter["maxStorageBufferBindingSize"].as_u64().unwrap(),
    )?;
    device.sync()?;
    let load_ms = load.elapsed().as_secs_f64() * 1000.;
    let manifest: Value = serde_json::from_slice(&fs::read(fixtures)?)?;
    let cases = manifest["cases"].as_array().unwrap();
    let folder = fixtures.parent().unwrap();
    let mut rows = vec![];
    for case in cases {
        let input: Blob = serde_json::from_value(case["inputs"]["x"].clone())?;
        let expected: Blob = serde_json::from_value(case["expected"].clone())?;
        let started = Instant::now();
        let actual = model
            .forward(parity::tensor(folder, &input, device)?)?
            .into_data()
            .to_vec::<f32>()
            .map_err(|e| anyhow::anyhow!("{e:?}"))?;
        let (max, relative) = parity::errors(&actual, &parity::read(folder, &expected)?)?;
        let sha = parity::write(
            output,
            &format!("{}.f32", case["name"].as_str().unwrap()),
            &actual,
        )?;
        rows.push(json!({"name":case["name"],"verdict":if max<=5e-4&&relative<=1e-4{"GREEN"}else{"RED"},"maxAbs":max,"relativeRMSE":relative,"sha256":sha,"values":actual.len(),"elapsedMs":started.elapsed().as_secs_f64()*1000.}));
    }
    let green = rows.iter().filter(|r| r["verdict"] == "GREEN").count();
    let report = json!({"scope":"Strict official141 tensors, actual Burn native GPU full network vs PyTorch CUDA FP32","population":cases.len(),"GREEN":green,"RED":rows.len()-green,"uninspected":0,"adapter":adapter,"weightManifestSha256":MANIFEST,"loadAndUploadMs":load_ms,"checks":rows,"memoryPoolUsage":format!("{:?}",device.memory_pool_usage())});
    fs::write(
        output.join("report.json"),
        serde_json::to_vec_pretty(&report)?,
    )?;
    Ok(report)
}
