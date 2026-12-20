use crate::{
    model::Model,
    parity::{self, Blob},
};
use anyhow::{Result, ensure};
use burn::tensor::Device;
use serde_json::{Value, json};
use std::{fs, path::Path, time::Instant};

// One identical core twice. This is a scoped discriminator, not a photo benchmark.
pub fn run(
    weights: &Path,
    input: &Path,
    reference: &Path,
    out: &Path,
    device: &Device,
    adapter: Value,
    stages: bool,
) -> Result<Value> {
    fs::create_dir_all(out)?;
    let meta: Value = serde_json::from_slice(&fs::read(input)?)?;
    let blob: Blob = serde_json::from_value(meta["input"].clone())?;
    ensure!(
        blob.shape == vec![1, 8, 2012, 3012],
        "Probe requires fixed normalized RAW input"
    );
    let load = Instant::now();
    let model = Model::load(
        weights,
        device,
        adapter["maxStorageBufferBindingSize"].as_u64().unwrap(),
    )?;
    let tensor = parity::tensor::<4>(input.parent().unwrap(), &blob, device)?;
    device.sync()?;
    let load_upload_ms = load.elapsed().as_secs_f64() * 1000.;
    let baseline = fs::read(reference)?;
    ensure!(baseline.len() == 6024 * 4024 * 4, "Baseline Bayer length");
    let phase = [(0, 0), (0, 1), (1, 1), (1, 0)];
    let mut expected = Vec::with_capacity(4 * 256 * 256);
    let origin = if stages { 256 } else { 0 };
    for (oy, ox) in phase {
        for y in origin..origin + 256 {
            for x in origin..origin + 256 {
                let i = ((2 * y + oy) * 6024 + 2 * x + ox) * 4;
                expected.push(f32::from_le_bytes(baseline[i..i + 4].try_into().unwrap()));
            }
        }
    }
    let mut rows = vec![];
    for round in 1..=2 {
        device.sync()?;
        if stages && round == 2 {
            model.trace_start();
        }
        let started = Instant::now();
        let tile = model.core(tensor.clone(), [origin, origin, 256, 256])?;
        device.sync()?;
        let compute_ms = started.elapsed().as_secs_f64() * 1000.;
        if stages && round == 2 {
            fs::write(
                out.join("stages.json"),
                serde_json::to_vec_pretty(
                    &json!({"scope":"Synchronized operator wall time includes host, GPU, materialization and synchronization; not pure GPU", "core":[origin,origin,256,256],"totalMs":compute_ms,"operators":model.trace_finish()}),
                )?,
            )?;
        }
        let readback = Instant::now();
        let values = tile
            .into_data()
            .to_vec::<f32>()
            .map_err(|e| anyhow::anyhow!("{e:?}"))?;
        let readback_ms = readback.elapsed().as_secs_f64() * 1000.;
        let (max_abs, relative) = parity::errors(&values, &expected)?;
        let sha = parity::write(out, &format!("round-{round}.f32"), &values)?;
        let row = json!({"round":round,"role":if round==1{"first-in-process"}else{"same-process-repeat"},"modelComputeQueueTuneCompileMs":compute_ms,"readbackMs":readback_ms,"maxAbs":max_abs,"relativeRMSE":relative,"sha256":sha,"verdict":if max_abs<=5e-4&&relative<=1e-4{"GREEN"}else{"RED"}});
        fs::write(
            out.join(format!("round-{round}.json")),
            serde_json::to_vec_pretty(&row)?,
        )?;
        rows.push(row);
    }
    let green = rows.iter().filter(|r| r["verdict"] == "GREEN").count();
    let result = json!({"scope":"Identical fixed RAW core256/halo128 twice; times include host/queue/compilation/tuning, not pure GPU","stages":stages,"adapter":adapter,"inputSha256":blob.sha256,"referenceSha256":parity::hash(&baseline),"core":[origin,origin,256,256],"population":2,"GREEN":green,"RED":2-green,"uninspected":0,"loadAndInputUploadMs":load_upload_ms,"persistentFeature":cfg!(feature="persisted"),"checks":rows});
    fs::write(out.join("report.json"), serde_json::to_vec_pretty(&result)?)?;
    Ok(result)
}
