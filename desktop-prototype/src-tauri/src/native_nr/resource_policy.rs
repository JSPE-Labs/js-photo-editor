use serde_json::Value;
use std::{fs::File,io::Read,path::Path};
const FIXED:&str=include_str!("../../../../docs/conformance/ainr-resource-policy-private-v1.json");
pub(super) fn check(identity:&Value,report:&Value,out:&Path)->Result<(),String>{
    let fixed:Value=serde_json::from_str(FIXED).map_err(|e|e.to_string())?;
    if identity["selection"]!=fixed["selection"] {
        if identity["bundleSha256"]==fixed["bundleSha256"] {return Err("Resource bundle selection mismatch".into())}
        return Ok(())
    }
    let mode=identity["mode"].as_str().ok_or("Resource mode missing")?;
    if fixed["identities"][mode].is_null() || identity!=&fixed["identities"][mode]["executionIdentity"] {return Err("Resource identity mismatch".into())}
    let mut bytes=Vec::new();File::open(out.join("engine-report.json")).map_err(|e|e.to_string())?.take(8388609).read_to_end(&mut bytes).map_err(|e|e.to_string())?;
    if bytes.len()>8388608 {return Err("Resource native report exceeds8MiB".into())}
    let raw:Value=serde_json::from_slice(&bytes).map_err(|e|e.to_string())?;
    let limit=identity["allocatorPolicy"]["limitBytes"].as_str().ok_or("Resource limit missing")?.parse::<u64>().map_err(|e|e.to_string())?;
    validate(limit,&raw)?;
    let telemetry=&report["allocatorTelemetry"];validate(limit,telemetry)?;
    for key in ["deviceTotalBytes","requestedAllocatorBytes","allocatorFraction"] {if telemetry[key]!=raw[key] {return Err("Resource native/wrapper telemetry differs".into())}}
    Ok(())
}
fn positive(value:&Value)->Result<u64,String>{
    value.as_u64().filter(|n|*n>0&&*n<=9007199254740991).ok_or("Positive exact integer bytes required".into())
}
pub(super) fn validate(limit:u64,value:&Value)->Result<(),String>{
    let total=positive(&value["deviceTotalBytes"])?;let requested=positive(&value["requestedAllocatorBytes"])?;
    let fraction=value["allocatorFraction"].as_f64().ok_or("Allocator fraction required")?;
    if requested!=limit||requested>total||!fraction.is_finite()||fraction<=0.0||fraction>1.0||(fraction-requested as f64/total as f64).abs()>1e-8 {return Err("Allocator byte/fraction mismatch".into())}Ok(())
}
