//! Small opt-in environment collector, separate from the application stock self-test.
use std::{fs,path::Path};
use tauri::http::{Request,Response};

pub fn asset(route:&str)->bool{route.starts_with("/desktop-gpu-probe")||route.starts_with("/__desktop-gpu-probe")}
pub fn collect(request:&Request<Vec<u8>>,directory:&Path)->Response<Vec<u8>>{
    if request.method()!="POST"{return super::response(405,"text/plain",vec![]);}
    if request.body().len()>64*1024{return super::response(413,"text/plain",vec![]);}
    let value:serde_json::Value=match serde_json::from_slice(request.body()){
        Ok(value)=>value,Err(_)=>return super::response(400,"text/plain",b"Invalid diagnostics".to_vec()),
    };
    match fs::write(directory.join("desktop-gpu-probe.json"),serde_json::to_vec_pretty(&value).unwrap()){
        Ok(_)=>super::response(200,"text/plain",b"saved".to_vec()),
        Err(_)=>super::response(500,"text/plain",b"Unable to save diagnostics".to_vec()),
    }
}
