//! Selected mixed graph. Existing native Model and F32 WebAinr stay separate.
#[path = "../../native-nr/src/neighbour_windows.rs"]
mod neighbour_windows;
use crate::mixed_input::{Binding, Mode};
use anyhow::{Result, ensure};
use burn::tensor::{
    DType, Device, FloatDType, Tensor, TensorCreationOptions, TensorData, activation, module,
    ops::{ConvOptions, ConvTransposeOptions, DeformConvOptions},
};
use std::collections::BTreeMap;
pub fn layer_dtype(name: &str) -> FloatDType {
    if name == "head" || name == "tail" || name.contains(".offset_cnn.") {
        FloatDType::F32
    } else {
        FloatDType::F16
    }
}
pub struct MixedModel {
    conv: BTreeMap<String, Tensor<4>>,
    linear: BTreeMap<String, Tensor<2>>,
    dct: BTreeMap<String, Tensor<3>>,
    bias: BTreeMap<String, Tensor<1>>,
    selectors: BTreeMap<String, Tensor<4>>,
    mode: Mode,
}
impl MixedModel {
    pub fn from_selected(
        mode: Mode,
        specs: &[Binding],
        pending: &mut BTreeMap<String, Vec<u8>>,
        device: &Device,
    ) -> Result<Self> {
        let mut model = Self {
            conv: BTreeMap::new(),
            linear: BTreeMap::new(),
            dct: BTreeMap::new(),
            bias: BTreeMap::new(),
            selectors: BTreeMap::new(),
            mode,
        };
        for b in specs {
            let bytes = pending
                .remove(&b.name)
                .ok_or_else(|| anyhow::anyhow!("Missing selected role {}", b.name))?;
            b.check_bytes(&bytes)?;
            let dtype = if b.storage_dtype == "float16-le" {
                DType::F16
            } else {
                DType::F32
            };
            let layer = b.name.rsplit_once('.').unwrap().0;
            ensure!(
                dtype == DType::from(layer_dtype(layer)),
                "Selected role dtype differs: {}",
                b.name
            );
            let data = TensorData::from_bytes_vec(bytes, b.shape.clone(), dtype);
            let options = TensorCreationOptions::new(device.clone()).with_dtype(dtype);
            match b.shape.len() {
                3 => {
                    model
                        .dct
                        .insert(b.name.clone(), Tensor::from_data(data, options));
                }
                4 => {
                    model
                        .conv
                        .insert(b.name.clone(), Tensor::from_data(data, options));
                }
                2 => {
                    model
                        .linear
                        .insert(b.name.clone(), Tensor::from_data(data, options));
                }
                1 => {
                    model
                        .bias
                        .insert(b.name.clone(), Tensor::from_data(data, options));
                }
                _ => anyhow::bail!("Parameter rank"),
            }
        }
        ensure!(pending.is_empty(), "Unused selected parameter");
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
                Tensor::from_data(
                    TensorData::new(data, [c * k, 1, kh, kw]),
                    TensorCreationOptions::new(device.clone()).with_dtype(DType::F32),
                ),
            );
        }
        Ok(model)
    }
    fn conv(
        &self,
        name: &str,
        x: Tensor<4>,
        stride: usize,
        pad: usize,
        groups: usize,
    ) -> Tensor<4> {
        {
            module::conv2d(
                x.cast(layer_dtype(name)),
                self.conv[&format!("{name}.weight")].clone(),
                self.bias.get(&format!("{name}.bias")).cloned(),
                ConvOptions::new([stride; 2], [pad; 2], [1; 2], groups),
            )
        }
    }
    fn linear(&self, name: &str, x: Tensor<3>) -> Tensor<3> {
        let [_, _, cin] = x.dims();
        let weight = self.linear[&format!("{name}.weight")].clone();
        let cout = weight.dims()[1];
        {
            x.cast(layer_dtype(name))
                .matmul(weight.reshape([1, cin, cout]))
        }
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
        let mut offset = x.clone().cast(FloatDType::F32);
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
        self.stream_block(name, x, offset, c, kh, kw, 16)
    }
    fn stream_block(
        &self,
        name: &str,
        x: Tensor<4>,
        offset: Tensor<4>,
        c: usize,
        kh: usize,
        kw: usize,
        rows: usize,
    ) -> Tensor<4> {
        let [_, _, h, w] = x.dims();
        let device = x.device();
        let mut output = Tensor::<4>::zeros(
            [1, c, h, w],
            TensorCreationOptions::new(device.clone()).with_dtype(DType::F16),
        );
        // Three depthwise3x3 Wiener layers need exactly three input rows.
        // Learned offsets stay within +/-9; the selector adds kh/2.
        for window in
            neighbour_windows::windows(h, rows, kh).expect("validated selected model geometry")
        {
            let y = window.start;
            let end = window.end;
            let filter_top = window.filter_start;
            let filter_end = window.filter_end;
            let sample_top = window.sample_start;
            let sample_end = window.sample_end;
            let base = Tensor::<4>::from_data(
                TensorData::new(
                    neighbour_windows::offset_bases(window, kh, kw),
                    [1, 2 * kh * kw, sample_end - sample_top, 1],
                ),
                &device,
            );
            let cropped =
                offset
                    .clone()
                    .slice([0..1, 0..2 * kh * kw, sample_top..sample_end, 0..w]);
            // Retain tile-global FP32 coordinate rounding before rebasing Y.
            let rebased = (cropped + base.clone()) - base;
            let sampled = module::deform_conv2d(
                x.clone()
                    .slice([0..1, 0..c, sample_top..sample_end, 0..w])
                    .cast(FloatDType::F32),
                rebased,
                self.selectors[name].clone(),
                None,
                None,
                DeformConvOptions::new([1, 1], [kh / 2, kw / 2], [1, 1], c, 1),
            );
            let blocks = sampled.slice([
                0..1,
                0..c * kh * kw,
                filter_top - sample_top..filter_end - sample_top,
                0..w,
            ]);
            let filtered = self.filter_neighbours(name, blocks, c, kh, kw);
            let core = filtered.slice([0..1, 0..c, y - filter_top..end - filter_top, 0..w]);
            output = output.slice_assign([0..1, 0..c, y..end, 0..w], core);
        }
        // The decoder's7x7 spatial operation sees the assembled global field.
        self.convnext(&format!("{name}.decoder.0"), output)
    }
    fn filter_neighbours(
        &self,
        name: &str,
        blocks: Tensor<4>,
        c: usize,
        kh: usize,
        kw: usize,
    ) -> Tensor<4> {
        // Official groups=1 makes (g f K)->(f K g) the identity ordering.
        let blocks = blocks.cast(FloatDType::F16);
        let dct_name = format!("{name}.dct_sub.weight");
        let dct = if let Some(weight) = self.dct.get(&dct_name) {
            let [_, _, h, w] = blocks.dims();
            let k = kh * kw;
            weight
                .clone()
                .matmul(blocks.clone().reshape([c, k, h * w]))
                .reshape([1, c * k, h, w])
        } else {
            // Selected b0/b4 and mini/nano body store the dense block-diagonal kernel.
            self.conv(&format!("{name}.dct_sub"), blocks.clone(), 1, 0, 1)
        };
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
                // Selected Half activation boundary; no offset/sampling cast here.
                wiener = wiener.clamp(0., f32::INFINITY);
            }
            if i == 7 {
                wiener = activation::sigmoid(wiener);
            }
        }
        let result = self.conv(&format!("{name}.inv_dct_folded"), dct * wiener, 1, 0, 1);
        result
    }
    fn up(&self, name: &str, x: Tensor<4>) -> Tensor<4> {
        {
            module::conv_transpose2d(
                x.cast(layer_dtype(name)),
                self.conv[&format!("{name}.weight")].clone(),
                None,
                ConvTransposeOptions::new([2, 2], [0, 0], [0, 0], [1, 1], 1),
            )
        }
    }

    // Kernel2/stride2 has disjoint support. Only each halo-expanded up1 window
    // exists on device; residual addition keeps the selected F16 boundary.
    fn fused_up1_b3(&self, low: Tensor<4>, skip: Tensor<4>) -> Tensor<4> {
        let [_, _, h, w] = skip.dims();
        let mut out = skip;
        for window in crate::mixed_schedule::windows(h, w) {
            let crate::mixed_schedule::Window {
                y,
                left,
                end,
                right,
                top,
                first,
                bottom,
                edge,
            } = window;
            let sy = top / 2;
            let sx = first / 2;
            let ey = bottom.div_ceil(2);
            let ex = edge.div_ceil(2);
            let up = self.up("up2.0", low.clone().slice([0..1, 0..128, sy..ey, sx..ex]));
            let block = self.block(
                "up2.1",
                up.slice([
                    0..1,
                    0..64,
                    top - 2 * sy..bottom - 2 * sy,
                    first - 2 * sx..edge - 2 * sx,
                ]),
                3,
                5,
            );
            let core = block.slice([0..1, 0..64, y - top..end - top, left - first..right - first]);
            let residual = out.clone().slice([0..1, 0..64, y..end, left..right]) + core;
            out = out.slice_assign([0..1, 0..64, y..end, left..right], residual);
        }
        out
    }
    async fn host(x: Tensor<4>) -> Result<TensorData> {
        ensure!(
            x.dtype() == DType::F16,
            "Nano staging must preserve selected Half bytes"
        );
        let data=x.into_data_async()
            .await
            .map_err(|e| anyhow::anyhow!("Host staging: {e:?}"))?;
        ensure!(data.dtype()==DType::F16,"Nano host readback changed storage dtype");
        Ok(data)
    }
    fn restore(data: TensorData, device: &Device) -> Tensor<4> {
        Tensor::from_data(
            data,
            TensorCreationOptions::new(device.clone()).with_dtype(DType::F16),
        )
    }
    pub async fn forward(&self, input: Tensor<4>) -> Result<Tensor<4>> {
        let device = input.device();
        let [b, c, h, w] = input.dims();
        ensure!(
            b == 1 && c == 8 && h >= 4 && w >= 4 && h % 4 == 0 && w % 4 == 0,
            "Aligned global-grid NCHW input required"
        );
        // Input stays F32; f0 is intentionally consumed and recomputed for finalsum.
        let f0 = self
            .conv("head", input.clone(), 1, 1, 1)
            .cast(FloatDType::F16);
        let f1 = self.conv("down1.1", self.block("down1.0", f0, 5, 5), 2, 0, 1);
        let f2 = self.conv("down2.1", self.block("down2.0", f1.clone(), 3, 5), 2, 0, 1);
        let f1 = if self.mode == Mode::Nano {
            let skip1 = Self::host(f1).await?;
            let skip2 = Self::host(f2).await?;
            let body = self.block("body.0", Self::restore(skip2.clone(), &device), 3, 3);
            let body = body + Self::restore(skip2, &device);
            let body = Self::host(body).await?;
            let middle =
                self.fused_up1_b3(Self::restore(body, &device), Self::restore(skip1, &device));
            // This consumes the GPU middle field before the next decoder stage.
            Self::restore(Self::host(middle).await?, &device)
        } else {
            let f2 = self.block("body.0", f2.clone(), 3, 3) + f2;
            if self.mode == Mode::Mini {
                self.fused_up1_b3(f2, f1)
            } else {
                self.block("up2.1", self.up("up2.0", f2), 3, 5) + f1
            }
        };
        let decoded = self.block("up1.1", self.up("up1.0", f1), 5, 5);
        let head = self.conv("head", input, 1, 1, 1).cast(FloatDType::F16);
        // Cast BOTH operands before addition; never cast a rounded Half sum.
        let finalsum = decoded.cast(FloatDType::F32) + head.cast(FloatDType::F32);
        Ok(self.conv("tail", finalsum, 1, 1, 1))
    }
}
