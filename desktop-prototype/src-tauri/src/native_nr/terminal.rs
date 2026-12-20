//! The pinned adapter's native process wait is a borrower completion acknowledgment.
//! Job accounting alone is not a kernel termination barrier.
use std::{fs::File,io::Read,path::Path};use serde_json::Value;
fn read(path:&Path,max:u64)->Result<Vec<u8>,String>{let mut data=Vec::new();File::open(path).map_err(|e|e.to_string())?.take(max+1).read_to_end(&mut data).map_err(|e|e.to_string())?;if data.len()as u64>max{return Err("LOCAL terminal evidence size limit".into())}Ok(data)}
fn json(path:&Path)->Result<Value,String>{serde_json::from_slice(&read(path,131072)?).map_err(|e|e.to_string())}
pub(super) fn native(out:&Path,execution:&Value,identity:&Value)->Result<(),String>{
    let start=json(&out.join("process-start.json"))?;let end=json(&out.join("process-end.json"))?;
    let pid=start["pid"].as_u64().filter(|n|*n>0&&*n<=u32::MAX as u64).ok_or("LOCAL terminal PID missing")?;
    let id=execution["requestId"].as_str().filter(|s|!s.is_empty()&&s.len()<=80&&s.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'-'||b==b'_')).ok_or("LOCAL terminal request ID missing")?;
    if start["mode"]!=execution["mode"]||start["engineSha256"]!=identity["engineSha256"]||!start["arguments"].as_str().is_some_and(|s|s.contains(&format!("\\{id}.engine-input.json\""))){return Err("LOCAL terminal execution binding differs".into())}
    let bytes=read(&out.join("wait-evidence.jsonl"),8*1024*1024)?;let text=std::str::from_utf8(&bytes).map_err(|e|e.to_string())?;let mut lines=text.lines().filter(|s|!s.trim().is_empty()).rev();
    let sample:Value=serde_json::from_str(lines.next().ok_or("LOCAL terminal sample missing")?).map_err(|e|e.to_string())?;
    let waited:Value=serde_json::from_str(lines.next().ok_or("LOCAL terminal wait missing")?).map_err(|e|e.to_string())?;
    let generation=waited["handleGeneration"].as_str().filter(|s|s.len()==32&&s.bytes().all(|b|b.is_ascii_hexdigit())).ok_or("LOCAL terminal handle generation missing")?;
    let iteration=waited["iteration"].as_u64().filter(|n|*n>0).ok_or("LOCAL terminal iteration missing")?;
    let code=waited["exitCode"].as_u64().filter(|n|*n<=u32::MAX as u64).ok_or("LOCAL terminal exit missing")?as u32;
    let recorded=end["exitCode"].as_i64().and_then(|n|i32::try_from(n).ok()).ok_or("LOCAL terminal end missing")?as u32;
    if waited["phase"]!="wait-observed"||waited["pid"].as_u64()!=Some(pid)||waited["waitState"]!=0||waited["exitReadAttempted"]!=true||waited["exitReadSucceeded"]!=true||code!=recorded||sample["phase"]!="sample-outcome"||sample["pid"].as_u64()!=Some(pid)||sample["iteration"].as_u64()!=Some(iteration)||sample["handleGeneration"]!=generation||sample["sampleSucceeded"]!=true{return Err("LOCAL native kernel completion is unconfirmed".into())}
    let ticks=|v:&Value,key:&str|v[key].as_u64().filter(|n|*n>0).ok_or_else(||format!("LOCAL terminal tick missing: {key}"));
    let times=[ticks(&waited,"waitStartTicks")?,ticks(&waited,"waitReturnedTicks")?,ticks(&waited,"exitReturnedTicks")?,ticks(&sample,"sampleStartTicks")?,ticks(&sample,"sampleReturnedTicks")?];
    if waited["monotonicFrequency"].as_u64().filter(|n|*n>0).is_none()||times.windows(2).any(|v|v[1]<v[0]){return Err("LOCAL terminal ordering differs".into())}
    // Full result/lineage validation remains separate from this borrower terminal acknowledgment.
    Ok(())
}
