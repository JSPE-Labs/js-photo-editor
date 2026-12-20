use crate::{
    model::Model,
    parity::{self, Blob},
};
use anyhow::{Result, ensure};
use burn::tensor::{Device, Tensor, TensorData};
use serde_json::{Value, json};
use std::{fs, path::Path, time::Instant};

fn reflected(index: isize, size: usize) -> usize {
    let period = 2 * (size - 1) as isize;
    let n = index.rem_euclid(period);
    if n < size as isize {
        n as usize
    } else {
        (period - n) as usize
    }
}
pub fn bypass(manifest: &Path, output: &Path) -> Result<Value> {
    let meta: Value = serde_json::from_slice(&fs::read(manifest)?)?;
    ensure!(meta["strength"] == 0, "Bypass requires strength0");
    let original: Blob = serde_json::from_value(meta["original"].clone())?;
    let data = parity::read(manifest.parent().unwrap(), &original)?;
    let sha = parity::write(output, "normalized-bayer.f32", &data)?;
    ensure!(sha == original.sha256, "OFF exact hash mismatch");
    let report = json!({"scope":"OFF native input bypass, no device/model allocation","bypass":true,"modelCalls":0,"source":meta["source"],"sha256":sha,"originalSha256":original.sha256,"verdict":"GREEN"});
    fs::write(
        output.join("report.json"),
        serde_json::to_vec_pretty(&report)?,
    )?;
    Ok(report)
}
pub fn run(
    weights: &Path,
    manifest: &Path,
    output: &Path,
    device: &Device,
    adapter: Value,
) -> Result<Value> {
    let all = Instant::now();
    fs::create_dir_all(output)?;
    let meta: Value = serde_json::from_slice(&fs::read(manifest)?)?;
    ensure!(
        meta["version"] == 1
            && meta["format"] == "native-nr-normalized-input-v1"
            && meta["wbApplied"] == false
            && meta["sigmaScale"] == 3.1,
        "Unknown normalized input contract"
    );
    ensure!(
        meta["modelHash"] == "b31bc8e21022389b0b209a9d1e6649485ed4dacc552b7ea04612df5f7515fcf2",
        "Model mismatch"
    );
    let strength = meta["strength"].as_f64().unwrap_or(-1.);
    ensure!(strength > 0. && strength <= 200., "Strength range");
    let profile_iso = meta["profile"]["iso"].as_f64().unwrap_or(0.);
    ensure!(
        profile_iso.is_finite() && profile_iso > 0.,
        "Noise profile ISO must be positive"
    );
    let a = meta["profile"]["a"].as_f64().unwrap_or(f64::NAN);
    let b = meta["profile"]["b"].as_f64().unwrap_or(f64::NAN);
    ensure!(
        a.is_finite() && b.is_finite() && a >= 0. && b >= 0. && (a + b) > 0.,
        "Invalid finite noise coefficients"
    );
    let input: Blob = serde_json::from_value(meta["input"].clone())?;
    let original: Blob = serde_json::from_value(meta["original"].clone())?;
    let [batch, channels, h, w]: [usize; 4] = input
        .shape
        .clone()
        .try_into()
        .map_err(|_| anyhow::anyhow!("Input rank"))?;
    let [height, width]: [usize; 2] = original
        .shape
        .clone()
        .try_into()
        .map_err(|_| anyhow::anyhow!("Original rank"))?;
    ensure!(
        batch == 1
            && channels == 8
            && h % 4 == 0
            && w % 4 == 0
            && height * width <= 250_000_000
            && height >= 4
            && width >= 4,
        "Input shape/budget"
    );
    let packed_h = height.div_ceil(2);
    let packed_w = width.div_ceil(2);
    ensure!(
        h == packed_h.div_ceil(4) * 4 && w == packed_w.div_ceil(4) * 4,
        "Global padded shape"
    );
    let top = (h - packed_h) / 2;
    let left = (w - packed_w) / 2;
    ensure!(
        meta["padding"]["top"] == top && meta["padding"]["left"] == left,
        "Global padding mismatch"
    );
    let pattern: Vec<String> = serde_json::from_value(meta["pattern"].clone())?;
    ensure!(pattern.len() == 4, "CFA length");
    let labels = ["R", "G1", "B", "G2"];
    let mut phase = [0usize; 4];
    for (c, label) in labels.iter().enumerate() {
        ensure!(
            pattern.iter().filter(|v| v.as_str() == *label).count() == 1,
            "CFA duplicate"
        );
        phase[c] = pattern.iter().position(|v| v == label).unwrap();
    }
    ensure!(
        phase[0] ^ 3 == phase[2] && phase[1] / 2 == phase[0] / 2,
        "CFA phase"
    );
    let folder = manifest.parent().unwrap();
    let data = parity::read(folder, &input)?;
    let original_data = parity::read(folder, &original)?;
    let n = h * w;
    for y in 0..h {
        for x in 0..w {
            let py = reflected(y as isize - top as isize, packed_h);
            let px = reflected(x as isize - left as isize, packed_w);
            for c in 0..4 {
                let sy = reflected((py * 2 + phase[c] / 2) as isize, height);
                let sx = reflected((px * 2 + phase[c] % 2) as isize, width);
                let signal = original_data[sy * width + sx].clamp(0., 1.);
                ensure!(
                    data[c * n + y * w + x] == signal,
                    "Packed signal/source mismatch"
                );
                let sigma = (3.1 * (strength / 100.) * (a * signal as f64 + b).sqrt()) as f32;
                ensure!(data[(c + 4) * n + y * w + x] == sigma, "Sigma3.1 mismatch");
            }
        }
    }
    let read_validate_ms = all.elapsed().as_secs_f64() * 1000.;
    let binding = adapter["maxStorageBufferBindingSize"].as_u64().unwrap();
    let maximum_neighbour_bytes = 512u64 * 512 * 800 * 4;
    ensure!(
        maximum_neighbour_bytes <= binding && input.bytes as u64 <= binding,
        "Native binding limit"
    );
    let load = Instant::now();
    let model = Model::load(weights, device, binding)?;
    device.sync()?;
    let load_ms = load.elapsed().as_secs_f64() * 1000.;
    let upload = Instant::now();
    let tensor = Tensor::<4>::from_data(TensorData::new(data, [1, 8, h, w]), device);
    device.sync()?;
    let upload_ms = upload.elapsed().as_secs_f64() * 1000.;
    let total = h.div_ceil(256) * w.div_ceil(256);
    let mut count = 0;
    let mut packed_out = vec![0f32; 4 * n];
    let mut compute_ms = 0.;
    let mut readback_ms = 0.;
    let mut max_reserved = 0;
    let inference = Instant::now();
    for y in (0..h).step_by(256) {
        for x in (0..w).step_by(256) {
            let hh = (h - y).min(256);
            let ww = (w - x).min(256);
            let start = Instant::now();
            let tile = model.core(tensor.clone(), [y, x, hh, ww])?;
            device.sync()?;
            compute_ms += start.elapsed().as_secs_f64() * 1000.;
            let read = Instant::now();
            let values = tile
                .into_data()
                .to_vec::<f32>()
                .map_err(|e| anyhow::anyhow!("{e:?}"))?;
            ensure!(
                values.iter().all(|v| v.is_finite()),
                "Nonfinite model output"
            );
            readback_ms += read.elapsed().as_secs_f64() * 1000.;
            for c in 0..4 {
                for row in 0..hh {
                    packed_out[(c * h + y + row) * w + x..(c * h + y + row) * w + x + ww]
                        .copy_from_slice(&values[(c * hh + row) * ww..(c * hh + row + 1) * ww]);
                }
            }
            count += 1;
            if let Some(usage) = device.memory_pool_usage() {
                max_reserved = max_reserved.max(usage.bytes_reserved);
            }
            let progress = json!({"completedTiles":count,"totalTiles":total,"elapsedMs":inference.elapsed().as_secs_f64()*1000.,"modelComputeAndQueueMs":compute_ms,"readbackMs":readback_ms,"maxSampledAllocatorReserved":max_reserved});
            fs::write(
                output.join("progress.json"),
                serde_json::to_vec_pretty(&progress)?,
            )?;
            eprintln!("tile {count}/{total}");
        }
    }
    let mut bayer = vec![0f32; height * width];
    let mut delta = vec![0f32; height * width];
    let mut min = f32::INFINITY;
    let mut max = f32::NEG_INFINITY;
    let mut recomposition_max = 0f32;
    let mut outside = 0usize;
    for y in 0..height {
        for x in 0..width {
            let i = y * width + x;
            let c = phase
                .iter()
                .position(|&p| p == (y % 2) * 2 + x % 2)
                .unwrap();
            let value = packed_out[(c * h + y / 2 + top) * w + x / 2 + left];
            bayer[i] = value;
            delta[i] = value - original_data[i];
            min = min.min(value);
            max = max.max(value);
            let error = (original_data[i] + delta[i] - value).abs();
            recomposition_max = recomposition_max.max(error);
            if error > 2e-6 + 2e-5 * value.abs() {
                outside += 1;
            }
        }
    }
    let output_hash = parity::write(output, "normalized-bayer.f32", &bayer)?;
    let delta_hash = parity::write(output, "delta.f32", &delta)?;
    let report = json!({"scope":"One RAW-derived normalized input, native Rust/Burn tiled inference, no Python child/UI/decoder inside CLI","adapter":adapter,"source":meta["source"],"inputSha256":input.sha256,"originalSha256":original.sha256,"outputSha256":output_hash,"deltaSha256":delta_hash,"modelHash":meta["modelHash"],"strength":strength,"sigmaScale":3.1,"wbApplied":false,"active":meta["active"],"pattern":pattern,"black":meta["black"],"white":meta["white"],"profile":meta["profile"],"tiles":count,"shape":[height,width],"range":{"min":min,"max":max},"recomposition":{"values":bayer.len(),"outside":outside,"maxAbs":recomposition_max},"timings":{"readValidateMs":read_validate_ms,"loadUploadWeightsMs":load_ms,"inputUploadMs":upload_ms,"modelComputeAndQueueMs":compute_ms,"outputReadbackMs":readback_ms,"totalCliMs":all.elapsed().as_secs_f64()*1000.},"memory":{"maxSampledAllocatorReserved":max_reserved,"notDriverPeak":true,"maximumNeighbourBufferBytes":maximum_neighbour_bytes},"session":"new model/device session; tuning cache may contain prior gate entries","verdict":if outside==0{"GREEN"}else{"RED"}});
    fs::write(
        output.join("report.json"),
        serde_json::to_vec_pretty(&report)?,
    )?;
    ensure!(outside == 0, "Delta recomposition failed");
    Ok(report)
}
