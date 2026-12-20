use anyhow::{Context, Result, ensure};
use burn::tensor::{
    Device, Tensor, TensorData, activation, module,
    ops::{ConvOptions, ConvTransposeOptions, DeformConvOptions},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, fs, path::Path, time::Instant};

#[derive(Deserialize, Clone)]
pub struct Blob {
    pub file: String,
    pub shape: Vec<usize>,
    pub sha256: String,
    pub bytes: usize,
}
#[derive(Deserialize)]
struct Case {
    name: String,
    op: String,
    inputs: BTreeMap<String, Blob>,
    expected: Blob,
    options: Value,
    #[serde(rename = "maxAbsTolerance")]
    tolerance: f64,
}
#[derive(Deserialize)]
struct Suite {
    population: usize,
    oracle: String,
    cases: Vec<Case>,
}

pub fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
pub fn read(folder: &Path, blob: &Blob) -> Result<Vec<f32>> {
    ensure!(
        Path::new(&blob.file)
            .components()
            .all(|c| matches!(c, std::path::Component::Normal(_))),
        "Non-local tensor path"
    );
    let bytes = fs::read(folder.join(&blob.file))?;
    ensure!(
        bytes.len() == blob.bytes
            && bytes.len() % 4 == 0
            && blob.shape.iter().product::<usize>() * 4 == bytes.len(),
        "Tensor length mismatch"
    );
    ensure!(
        hash(&bytes) == blob.sha256,
        "Tensor hash mismatch: {}",
        blob.file
    );
    let values: Vec<f32> = bytes
        .chunks_exact(4)
        .map(|x| f32::from_le_bytes(x.try_into().unwrap()))
        .collect();
    ensure!(values.iter().all(|v| v.is_finite()), "Nonfinite tensor");
    Ok(values)
}
pub fn tensor<const D: usize>(folder: &Path, blob: &Blob, device: &Device) -> Result<Tensor<D>> {
    let shape: [usize; D] = blob
        .shape
        .clone()
        .try_into()
        .map_err(|_| anyhow::anyhow!("Rank mismatch"))?;
    Ok(Tensor::from_data(
        TensorData::new(read(folder, blob)?, shape),
        device,
    ))
}
pub fn errors(actual: &[f32], expected: &[f32]) -> Result<(f64, f64)> {
    ensure!(actual.len() == expected.len(), "Output length mismatch");
    ensure!(actual.iter().all(|v| v.is_finite()), "Nonfinite output");
    let mut maximum = 0f64;
    let mut square = 0f64;
    let mut energy = 0f64;
    for (&a, &b) in actual.iter().zip(expected) {
        let d = a as f64 - b as f64;
        maximum = maximum.max(d.abs());
        square += d * d;
        energy += (b as f64).powi(2);
    }
    Ok((
        maximum,
        if energy == 0.0 {
            square.sqrt()
        } else {
            (square / energy).sqrt()
        },
    ))
}
pub fn write(folder: &Path, name: &str, values: &[f32]) -> Result<String> {
    fs::create_dir_all(folder)?;
    let bytes: Vec<u8> = values.iter().flat_map(|v| v.to_le_bytes()).collect();
    fs::write(folder.join(name), &bytes)?;
    Ok(hash(&bytes))
}
fn pair(options: &Value, key: &str, default: [usize; 2]) -> [usize; 2] {
    options[key]
        .as_array()
        .map(|x| {
            [
                x[0].as_u64().unwrap() as usize,
                x[1].as_u64().unwrap() as usize,
            ]
        })
        .unwrap_or(default)
}
fn execute(case: &Case, folder: &Path, device: &Device) -> Result<Tensor<4>> {
    let x = tensor::<4>(folder, &case.inputs["x"], device)?;
    let stride = pair(&case.options, "stride", [1, 1]);
    let padding = pair(&case.options, "padding", [0, 0]);
    let groups = case.options["groups"].as_u64().unwrap_or(1) as usize;
    let bias = case
        .inputs
        .get("bias")
        .map(|b| tensor::<1>(folder, b, device))
        .transpose()?;
    Ok(match case.op.as_str() {
        "conv" => module::conv2d(
            x,
            tensor(folder, &case.inputs["weight"], device)?,
            bias,
            ConvOptions::new(stride, padding, [1, 1], groups),
        ),
        "transpose" => module::conv_transpose2d(
            x,
            tensor(folder, &case.inputs["weight"], device)?,
            bias,
            ConvTransposeOptions::new(stride, padding, [0, 0], [1, 1], groups),
        ),
        "deform" => module::deform_conv2d(
            x,
            tensor(folder, &case.inputs["offset"], device)?,
            tensor(folder, &case.inputs["weight"], device)?,
            None,
            None,
            DeformConvOptions::new(
                stride,
                padding,
                [1, 1],
                groups,
                case.options["offset_groups"].as_u64().unwrap() as usize,
            ),
        ),
        "linear" => {
            let [b, c, h, w] = x.dims();
            let weight = tensor::<2>(folder, &case.inputs["weight"], device)?;
            let out = weight.dims()[0];
            x.permute([0, 2, 3, 1])
                .reshape([b, h * w, c])
                .matmul(weight.transpose().reshape([1, c, out]))
                .reshape([b, h, w, out])
                .permute([0, 3, 1, 2])
        }
        "relu" => activation::relu(x),
        "sigmoid" => activation::sigmoid(x),
        "tanh" => x.tanh(),
        "leaky_relu" => activation::leaky_relu(x, 0.01),
        other => anyhow::bail!("Unsupported op {other}"),
    })
}
pub fn run(manifest: &Path, output: &Path, device: &Device, adapter: Value) -> Result<Value> {
    let suite: Suite = serde_json::from_slice(&fs::read(manifest)?)?;
    ensure!(suite.population == suite.cases.len(), "Population mismatch");
    let folder = manifest.parent().context("Fixture parent")?;
    let mut rows = vec![];
    for case in &suite.cases {
        let started = Instant::now();
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| -> Result<Value> {
            let tensor = execute(case, folder, device)?;
            let shape = tensor.dims();
            let actual = tensor
                .into_data()
                .to_vec::<f32>()
                .map_err(|e| anyhow::anyhow!("{e:?}"))?;
            let expected = read(folder, &case.expected)?;
            ensure!(
                shape.to_vec() == case.expected.shape,
                "Output shape mismatch"
            );
            let (max, relative) = errors(&actual, &expected)?;
            let sha = write(output, &format!("{}.f32", case.name), &actual)?;
            Ok(
                json!({"name":case.name,"op":case.op,"verdict":if max<=case.tolerance{"GREEN"}else{"RED"},"maxAbs":max,"relativeRMSE":relative,"tolerance":case.tolerance,"values":actual.len(),"sha256":sha,"elapsedMs":started.elapsed().as_secs_f64()*1000.0}),
            )
        }));
        match result {
            Ok(Ok(row)) => rows.push(row),
            other => {
                rows.push(json!({"name":case.name,"verdict":"RED","error":match other{Ok(Err(e))=>format!("{e:#}"),_=>"Backend panic; see stderr".into()}}));
                break;
            }
        }
    }
    let green = rows.iter().filter(|r| r["verdict"] == "GREEN").count();
    let red = rows.len() - green;
    let report = json!({"scope":"Actual native WGPU FP32 operators vs frozen PyTorch fixtures","adapter":adapter,"oracle":suite.oracle,"population":suite.population,"GREEN":green,"RED":red,"uninspected":suite.population-rows.len(),"checks":rows,"memoryPoolUsage":format!("{:?}",device.memory_pool_usage())});
    fs::create_dir_all(output)?;
    fs::write(
        output.join("report.json"),
        serde_json::to_vec_pretty(&report)?,
    )?;
    Ok(report)
}
