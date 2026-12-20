//! Opt-in owned-profile host checks. No model execution or arbitrary file API.
use super::*;
pub fn enabled()->bool{std::env::var_os("JSPE_WEB_HOST_CHECK").is_some()}
pub fn asset(route:&str)->bool{route.starts_with("/__desktop-web-host-check")||route.starts_with("/desktop-web-host-check")}
fn phase()->Option<String>{let value=std::env::var("JSPE_WEB_HOST_CHECK_PHASE").unwrap_or_else(|_|"seed".into());if ["seed","reopen"].contains(&value.as_str()){Some(value)}else{None}}
fn result_path(dir:&PathBuf,phase:&str)->PathBuf{dir.join(format!("web-host-check-{phase}.json"))}
pub fn serve(request:&Request<Vec<u8>>,dir:&PathBuf,on:bool)->Option<Response<Vec<u8>>>{
 let route=request.uri().path();if !asset(route){return None;}
 if !on{return Some(response(404,"text/plain",vec![]));}
 let Some(phase)=phase()else{return Some(response(400,"text/plain",b"Invalid diagnostic phase".to_vec()));};
 let get=request.method()=="GET";let post=request.method()=="POST";
 if route=="/__desktop-web-host-check"&&get{return Some(response(200,"text/html; charset=utf-8",FRONTEND.get_file("desktop-web-host-check.html").expect("Missing owned check page").contents().to_vec()));}
 if route=="/__desktop-web-host-check/config.json"&&get{return Some(response(200,"application/json",serde_json::to_vec(&json!({"phase":phase})).unwrap()));}
 if route=="/__desktop-web-host-check/model.jspe-mixed"&&get{return Some(match fs::read(dir.join("selected-model.jspe-mixed")){Ok(bytes)=>response(200,"application/octet-stream",bytes),Err(_)=>response(404,"text/plain",b"Owned diagnostic model file unavailable".to_vec())});}
 if route=="/__desktop-web-host-check/result"&&post{
  if request.body().len()>524288{return Some(response(413,"text/plain",vec![]));}
  let value=serde_json::from_slice::<Value>(request.body());
  return Some(match value{
   Ok(value)if value["schemaVersion"]==1&&value["kind"]=="desktop-web-host-consumer-check"&&value["phase"]==phase=>{
    use std::io::Write;
    match fs::OpenOptions::new().write(true).create_new(true).open(result_path(dir,&phase)){
     Ok(mut file)=>match file.write_all(&serde_json::to_vec_pretty(&value).unwrap()).and_then(|_|file.sync_all()){Ok(())=>response(200,"text/plain",b"saved".to_vec()),Err(_)=>response(500,"text/plain",b"Unable to save owned check".to_vec())},
     Err(e)if e.kind()==std::io::ErrorKind::AlreadyExists=>response(409,"text/plain",b"Owned result already exists".to_vec()),Err(_)=>response(500,"text/plain",vec![])
    }
   },_=>response(400,"text/plain",b"Invalid owned check result".to_vec())
  });
 }
 if route=="/__desktop-web-host-check/exit"&&post{return Some(response(if result_path(dir,&phase).is_file(){200}else{409},"text/plain",vec![]));}
 if route.starts_with("/__desktop-web-host-check"){return Some(response(404,"text/plain",vec![]));}
 None
}
#[cfg(test)]mod tests{
 use super::*;
 #[test]fn web_host_check_routes_are_opt_in(){for route in["/__desktop-web-host-check","/__desktop-web-host-check/model.jspe-mixed","/desktop-web-host-check.mjs","/desktop-web-host-check-worker.mjs"]{let q=Request::builder().uri(route).body(vec![]).unwrap();assert_eq!(serve(&q,&PathBuf::new(),false).unwrap().status(),404);}}
 #[test]fn web_host_check_embeds_real_modules(){let q=Request::builder().uri("/__desktop-web-host-check").body(vec![]).unwrap();let r=serve(&q,&PathBuf::new(),true).unwrap();assert_eq!(r.status(),200);assert_eq!(r.headers()["Cross-Origin-Embedder-Policy"],"require-corp");let text=std::str::from_utf8(r.body()).unwrap();assert!(text.contains("/catalog-store.js")&&text.contains("/desktop-web-host-check.mjs"));}
}
