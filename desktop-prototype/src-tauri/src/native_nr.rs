//! A bounded file transport for separately pinned LOCAL adapters and the legacy Rust NR CLI.
mod local;
#[cfg(windows)] mod process;
#[cfg(windows)] use process::ChildLease;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{collections::HashMap, fs::{self, OpenOptions}, io::{Read, Seek, SeekFrom, Write}, path::{Path, PathBuf}, process::Command, sync::{Arc, Mutex, OnceLock, atomic::{AtomicBool, AtomicU64, Ordering}}, time::{Duration, Instant, SystemTime, UNIX_EPOCH}};
use tauri::http::{Request, Response};
#[cfg(any(not(windows),test))] use std::process::Stdio;
fn pin() -> &'static Value {static PIN:OnceLock<Value>=OnceLock::new();PIN.get_or_init(||serde_json::from_str(include_str!("../../native-nr-pin.json")).expect("Invalid built-in native NR pin"))}
fn cli_sha() -> &'static str {pin()["cliSha256"].as_str().expect("Missing built-in CLI SHA")}
const CHUNK: usize = 8 * 1024 * 1024;
const CHILD_SECONDS: u64 = 1200;
const UPLOAD_IDLE_LIMIT: Duration = Duration::from_secs(5 * 60);
struct Job {
    local: Option<local::Selection>,
    dir: PathBuf,
    cache_dir: PathBuf,
    meta: Value,
    status: Arc<Mutex<Value>>,
    cancel: Arc<AtomicBool>,
    last_upload: Instant,
}

impl Job {
    // No worker exists yet to publish a terminal state for an abandoned upload.
    fn cancel_upload(&self) {
        let mut status = self.status.lock().unwrap();
        if status["state"] == "uploading" {
            self.cancel.store(true, Ordering::Relaxed);
            status["state"] = json!("cancelled");
        }
    }

    fn cancel(&self) {
        self.cancel_upload();
        if self.status.lock().unwrap()["state"] == "running" {
            self.cancel.store(true, Ordering::Relaxed);
        }
    }
}
static JOBS: OnceLock<Mutex<HashMap<String, Job>>> = OnceLock::new();
static NEXT: AtomicU64 = AtomicU64::new(1);
fn jobs() -> &'static Mutex<HashMap<String, Job>> { JOBS.get_or_init(Default::default) }
fn now() -> u128 { SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() }
fn digest(p: &Path) -> Result<String, String> {
    let mut f=fs::File::open(p).map_err(|e|e.to_string())?; let mut h=Sha256::new(); let mut b=[0u8;65536];
    loop { let n=f.read(&mut b).map_err(|e|e.to_string())?; if n==0 {break} h.update(&b[..n]); }
    Ok(format!("{:x}",h.finalize()))
}
fn config() -> Result<(PathBuf,PathBuf),String> {
    let cli=std::env::current_exe().map_err(|e|e.to_string())?.parent().unwrap().join("native-nr/jspe-native-nr.exe");
    let weights=PathBuf::from(std::env::var_os("JSPE_NR_WEIGHTS").ok_or("Native AINR 가중치가 설치되지 않았습니다. WebGPU AINR 실행기를 사용하세요.")?);
    if !cli.is_file() || !weights.is_file() {return Err("로컬 Rust CLI 또는 가중치가 없습니다.".into())}
    Ok((cli,weights))
}
fn hidden(command: &mut Command) {
    #[cfg(windows)] { use std::os::windows::process::CommandExt; command.creation_flags(0x08000000); }
}
fn query(args: &[&str]) -> Value {
    let mut c=Command::new("nvidia-smi"); c.args(args);hidden(&mut c);
    match c.output() {Ok(o)=>json!({"exit":o.status.code(),"csv":String::from_utf8_lossy(&o.stdout),"stderr":String::from_utf8_lossy(&o.stderr)}),Err(e)=>json!({"verdict":"NOT-SUPPORTED","error":e.to_string()})}
}
#[cfg(windows)]
fn cpu(child: &ChildLease) -> Option<u64> {
    use std::os::windows::io::AsRawHandle;
    use windows::Win32::{Foundation::{FILETIME,HANDLE},System::Threading::GetProcessTimes};
    let (mut a,mut b,mut k,mut u)=(FILETIME::default(),FILETIME::default(),FILETIME::default(),FILETIME::default());
    unsafe {GetProcessTimes(HANDLE(child.as_raw_handle()),&mut a,&mut b,&mut k,&mut u).ok()?;}
    Some(((k.dwHighDateTime as u64)<<32 | k.dwLowDateTime as u64)+((u.dwHighDateTime as u64)<<32 | u.dwLowDateTime as u64))
}
#[cfg(not(windows))]
fn cpu(_: &ChildLease) -> Option<u64> {None}
fn write_json(p: &Path,v:&Value) -> Result<(),String> { fs::write(p,serde_json::to_vec_pretty(v).unwrap()).map_err(|e|e.to_string()) }
fn persist_request(p:&Path,meta:&Value,submitted:&Value,body:&[u8])->Result<(),String> {
    // Preserve wire provenance only when server-side filename normalization changed nothing.
    if meta==submitted {fs::write(p,body).map_err(|e|e.to_string())}else{write_json(p,meta)}
}
#[cfg(not(windows))]
struct ChildLease(std::process::Child);
#[cfg(not(windows))]
impl std::ops::Deref for ChildLease {type Target=std::process::Child;fn deref(&self)->&Self::Target{&self.0}}
#[cfg(not(windows))]
impl std::ops::DerefMut for ChildLease {fn deref_mut(&mut self)->&mut Self::Target{&mut self.0}}
#[cfg(not(windows))]
impl Drop for ChildLease {fn drop(&mut self){if !matches!(self.0.try_wait(),Ok(Some(_))){let _=self.0.kill();let _=self.0.wait();}}}
#[cfg(not(windows))]
impl ChildLease{fn spawn(mut c:Command,out:fs::File,err:fs::File)->Result<Self,String>{c.stdin(Stdio::null()).stdout(Stdio::from(out)).stderr(Stdio::from(err));Ok(Self(c.spawn().map_err(|e|e.to_string())?))}fn spawn_silent(mut c:Command)->Result<Self,String>{c.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());Ok(Self(c.spawn().map_err(|e|e.to_string())?))}fn spawn_retained(c:Command,out:fs::File,err:fs::File,controls:Vec<fs::File>)->Result<Self,String>{if !controls.is_empty(){return Err("LOCAL control lease unsupported on this platform".into())}Self::spawn(c,out,err)}fn confirm_control_borrowers(&mut self)->Result<(),String>{Err("LOCAL control lease unsupported on this platform".into())}}
fn run(id:String,dir:PathBuf,cache_dir:PathBuf,meta:Value,local:Option<local::Selection>,status:Arc<Mutex<Value>>,cancel:Arc<AtomicBool>) {
    let execute=|| -> Result<Value,String> {
        let legacy=if local.is_none(){let (cli,weights)=config()?;if digest(&cli)?!=cli_sha() || digest(&weights)?!=pin()["weightsManifestSha256"].as_str().unwrap(){return Err("CLI/weight manifest hash mismatch".into())}Some((cli,weights))}else{None};
        for key in ["input","original"] {let p=dir.join(meta[key]["file"].as_str().unwrap());if fs::metadata(&p).map_err(|e|e.to_string())?.len()!=meta[key]["bytes"].as_u64().unwrap() || digest(&p)?!=meta[key]["sha256"].as_str().unwrap() {return Err(format!("{key} byte/hash mismatch"))}}
        if cancel.load(Ordering::Relaxed) {return Err("Cancelled".into())}
        let out=dir.join("output");if local.is_none(){fs::create_dir_all(&out).map_err(|e|e.to_string())?;}
        fs::create_dir_all(&cache_dir).map_err(|e|e.to_string())?;let cache_dir=std::path::absolute(cache_dir).map_err(|e|e.to_string())?;
        let mut c=if let Some(selected)=&local{selected.command(&dir,&out)?}else{let (cli,weights)=legacy.as_ref().unwrap();let mut c=Command::new(cli);c.arg("infer").arg(weights).arg(dir.join("input.json")).arg(&out);c};c.current_dir(&dir).env("JSPE_NR_CACHE_DIR",&cache_dir).env("XDG_CACHE_HOME",dir.join("cache"));hidden(&mut c);
        let controls=local.as_ref().map(local::Selection::controls).transpose()?.unwrap_or_default();
        let mut child=ChildLease::spawn_retained(c,fs::File::create(dir.join("stdout.json")).map_err(|e|e.to_string())?,fs::File::create(dir.join("stderr.log")).map_err(|e|e.to_string())?,controls)?;let pid=child.id();let started=Instant::now();
        write_json(&dir.join("start.json"),&json!({"taskId":"desktop-ainr-e2e-20261023","runId":id,"pid":pid,"atUnixMs":now(),"cliSha256":local.as_ref().map(|s|s.adapter_sha.as_str()).unwrap_or(cli_sha()),"execution":meta.get("execution"),"imageVersion":if local.is_none(){pin()["imageVersion"].clone()}else{Value::Null},"variant":if local.is_none(){pin()["variant"].clone()}else{json!("local-adapter")},"cacheDir":cache_dir,"source":meta["source"],"fingerprint":meta["fingerprint"],"input":meta["input"],"original":meta["original"],"childLimitSeconds":CHILD_SECONDS}))?;
        let mut trace=fs::File::create(dir.join("gpu-trace.jsonl")).map_err(|e|e.to_string())?;
        let outcome=loop {
            if cancel.load(Ordering::Relaxed) || started.elapsed().as_secs()>CHILD_SECONDS {let _=child.kill();let _=child.wait();break Err(if cancel.load(Ordering::Relaxed){"Cancelled".into()}else{"Native NR child timeout".into()})}
            match child.try_wait() {Ok(Some(exit))=>break if exit.success(){Ok(exit.code())}else{Err(format!("Native NR exit {exit}"))},Err(e)=>{let _=child.kill();let _=child.wait();break Err(e.to_string())},Ok(None)=>{}}
            let gpu=query(&["--query-gpu=timestamp,utilization.gpu,utilization.memory,memory.used,memory.total,power.draw,clocks.sm,clocks.mem,pstate","--format=csv,noheader,nounits"]);
            let processes=query(&["--query-compute-apps=pid,process_name,used_gpu_memory","--format=csv,noheader,nounits"]);
            let sample=json!({"atUnixMs":now(),"nrPid":pid,"cpu100ns":cpu(&child),"gpuGlobal":gpu,"computeProcesses":processes});let _=writeln!(trace,"{}",sample);
            let progress=fs::read(out.join("progress.json")).ok().and_then(|b|serde_json::from_slice::<Value>(&b).ok());*status.lock().unwrap()=json!({"id":id,"state":"running","pid":pid,"progress":progress});
            std::thread::sleep(Duration::from_secs(1));
        };
        write_json(&dir.join("end.json"),&json!({"taskId":"desktop-ainr-e2e-20261023","runId":id,"pid":pid,"atUnixMs":now(),"elapsedMs":started.elapsed().as_millis(),"exit":outcome.as_ref().ok(),"error":outcome.as_ref().err()}))?;
        if let Some(selected)=&local{
            let terminal=selected.terminal(&meta,&out);
            if terminal.is_ok(){let confirmed=child.confirm_control_borrowers();if outcome.is_ok(){confirmed?;}}
            if outcome.is_ok(){terminal?;}
        }
        outcome?;
        let report:Value=serde_json::from_slice(&fs::read(out.join("report.json")).map_err(|e|e.to_string())?).map_err(|e|e.to_string())?;
        if report["verdict"]!="GREEN" || report["inputSha256"]!=meta["input"]["sha256"] || report["originalSha256"]!=meta["original"]["sha256"] || digest(&out.join("delta.f32"))?!=report["deltaSha256"].as_str().unwrap_or("") {return Err("Native report identity/hash mismatch".into())}
        if fs::metadata(out.join("delta.f32")).map_err(|e|e.to_string())?.len()!=meta["original"]["bytes"].as_u64().unwrap(){return Err("Native delta length mismatch".into())}
        if let Some(selected)=&local{selected.check_report(&meta,&report,&out)?;}
        Ok(json!({"id":id,"state":"succeeded","pid":pid,"request":meta,"report":report,"fingerprint":meta["fingerprint"],"deltaBytes":meta["original"]["bytes"]}))
    };
    *status.lock().unwrap()=match execute(){Ok(v)=>v,Err(e)=>json!({"id":id,"state":if cancel.load(Ordering::Relaxed){"cancelled"}else{"failed"},"error":e})};
    let _=write_json(&dir.join("status.json"),&status.lock().unwrap());
}
fn handle(req:&Request<Vec<u8>>,root:&Path) -> Result<(u16,&'static str,Vec<u8>),String> {
    let route=req.uri().path().trim_start_matches("/native-nr/");let json_body=|v:Value| Ok((200,"application/json",serde_json::to_vec(&v).unwrap()));
    #[cfg(windows)]
    if route=="capability"&&req.method()=="GET"&&process::control_quarantined(){let message=process::CONTROL_QUARANTINE_MESSAGE;return json_body(json!({"version":1,"available":false,"legacyAvailable":false,"message":message,"localExecution":{"contract":"jspe-ainr-local-v1","hostProtocol":"jspe-ainr-local-host-v1","available":false,"actualBackend":null,"message":message}}))}
    if route=="capability" && req.method()=="GET" {let mut value=match config(){Ok(_)=>json!({"version":1,"available":true,"backend":"rust-burn-wgpu","chunkBytes":CHUNK,"childLimitSeconds":CHILD_SECONDS}),Err(e)=>json!({"version":1,"available":false,"message":e})};value["imageVersion"]=pin()["imageVersion"].clone();value["expectedCliSha256"]=json!(cli_sha());value["cachePolicy"]=pin()["cachePolicy"].clone();value["legacyAvailable"]=value["available"].clone();value["localExecution"]=local::capability(root);value["available"]=json!(value["legacyAvailable"]==true||value["localExecution"]["available"]==true);return json_body(value)}
    if route=="jobs" && req.method()=="POST" {
        if req.body().len()>65536 {return Err("Descriptor exceeds64KiB".into())}
        let mut meta:Value=serde_json::from_slice(req.body()).map_err(|e|e.to_string())?;let submitted=meta.clone();
        if meta["version"]!=1 || meta["format"]!="native-nr-normalized-input-v1" || meta["wbApplied"]!=false || meta["sigmaScale"]!=3.1 {return Err("Unsupported source/input contract".into())}
        // Presence, including null/invalid execution, can never dispatch the legacy engine.
        let local=if meta.get("execution").is_some(){Some(local::select(&meta,root)?)}else{None};
        for key in ["input","original"] {
            let limit=if key=="input" {64_000_000*8*4} else {250_000_000*4};
            let size=meta[key]["bytes"].as_u64().ok_or("Missing bytes")?;if size==0 || size>limit || size%4!=0 {return Err("Invalid tensor bytes".into())}
            let hash=meta[key]["sha256"].as_str().ok_or("Missing hash")?;if hash.len()!=64 || !hash.bytes().all(|b|b.is_ascii_hexdigit()) {return Err("Invalid hash".into())}
            meta[key]["file"]=json!(format!("{key}.f32"));
        }
        // Admission, chunk writes and /run share this lock. A slow write cannot
        // expire underneath us and a cancelled upload cannot start a worker.
        let mut map = jobs().lock().unwrap();
        for job in map.values() {
            if job.last_upload.elapsed() >= UPLOAD_IDLE_LIMIT {
                job.cancel_upload();
            }
            let status = job.status.lock().unwrap();
            if status["state"] == "uploading" || status["state"] == "running" {
                return Err("Native NR job already active".into());
            }
        }
        let id=format!("nr-{}-{}-{}",std::process::id(),now(),NEXT.fetch_add(1,Ordering::Relaxed));let dir=root.join("native-nr-jobs").join(&id);fs::create_dir_all(&dir).map_err(|e|e.to_string())?;persist_request(&dir.join("input.json"),&meta,&submitted,req.body())?;
        let cache_dir=root.join("native-nr-cache").join(local.as_ref().map(|s|s.cache_key()).unwrap_or_else(||cli_sha().to_string()));let mut created=local.as_ref().map(|s|s.receipt()).unwrap_or_else(||json!({}));created["id"]=json!(id);
        map.insert(id.clone(), Job {
            local, dir, cache_dir, meta,
            status: Arc::new(Mutex::new(json!({"id":id,"state":"uploading"}))),
            cancel: Arc::new(AtomicBool::new(false)),
            last_upload: Instant::now(),
        });
        return json_body(created);
    }
    let parts:Vec<_>=route.split('/').collect();if parts.len()<2 || parts[0]!="jobs" {return Err("Unknown native NR route".into())}
    let mut map=jobs().lock().unwrap();let j=map.get_mut(parts[1]).ok_or("Unknown native NR job")?;
    if req.method()=="DELETE" && parts.len()==2 {j.cancel();return json_body(json!({"cancelled":true}))}
    if req.method()=="GET" && parts.len()==2 {return json_body(j.status.lock().unwrap().clone())}
    if parts.len()!=3 {return Err("Unknown native NR operation".into())}
    if ["input","original"].contains(&parts[2]) && req.method()=="PUT" {
        if j.status.lock().unwrap()["state"]!="uploading" || j.cancel.load(Ordering::Relaxed) || req.body().len()>CHUNK {return Err("Upload is inactive or chunk too large".into())}
        let offset=req.headers().get("x-nr-offset").and_then(|s|s.to_str().ok()).and_then(|s|s.parse::<u64>().ok()).ok_or("Missing offset")?;
        let p=j.dir.join(format!("{}.f32",parts[2]));let mut f=OpenOptions::new().create(true).append(true).open(p).map_err(|e|e.to_string())?;if f.metadata().unwrap().len()!=offset || offset+req.body().len() as u64>j.meta[parts[2]]["bytes"].as_u64().unwrap(){return Err("Upload offset/budget mismatch".into())}
        f.write_all(req.body()).map_err(|e|e.to_string())?;
        if !req.body().is_empty() {
            j.last_upload = Instant::now();
        }
        return json_body(json!({"bytes":offset+req.body().len() as u64}));
    }
    if parts[2]=="run" && req.method()=="POST" {
        if j.status.lock().unwrap()["state"]!="uploading" || j.cancel.load(Ordering::Relaxed) {return Err("Job cannot start".into())}
        *j.status.lock().unwrap()=json!({"id":parts[1],"state":"running"});let (id,dir,cache_dir,meta,local,status,cancel)=(parts[1].to_string(),j.dir.clone(),j.cache_dir.clone(),j.meta.clone(),j.local.clone(),j.status.clone(),j.cancel.clone());std::thread::spawn(move||run(id,dir,cache_dir,meta,local,status,cancel));return json_body(json!({"started":true}));
    }
    if parts[2]=="delta" && req.method()=="GET" {
        if j.status.lock().unwrap()["state"]!="succeeded" {return Err("Delta is not committed".into())}
        let offset=req.headers().get("x-nr-offset").and_then(|s|s.to_str().ok()).and_then(|s|s.parse::<u64>().ok()).ok_or("Missing offset")?;let mut f=fs::File::open(j.dir.join("output/delta.f32")).map_err(|e|e.to_string())?;let size=f.metadata().unwrap().len();if offset>=size {return Err("Delta offset outside output".into())}f.seek(SeekFrom::Start(offset)).map_err(|e|e.to_string())?;let mut bytes=vec![0;(size-offset).min(CHUNK as u64) as usize];f.read_exact(&mut bytes).map_err(|e|e.to_string())?;return Ok((200,"application/octet-stream",bytes));
    }
    Err("Unsupported native NR operation".into())
}
pub fn serve(req:&Request<Vec<u8>>,root:&Path)->Response<Vec<u8>> {
    let (status,mime,body)=handle(req,root).unwrap_or_else(|message|(400,"application/json",serde_json::to_vec(&json!({"message":message})).unwrap()));super::response(status,mime,body)
}
pub fn cancel_uploads() {
    for job in jobs().lock().unwrap().values() {
        job.cancel_upload();
    }
}
pub fn cancel_all() {
    for job in jobs().lock().unwrap().values() {
        job.cancel();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    // Transport tests share the process-wide single-job admission slot.
    static TRANSPORT: Mutex<()> = Mutex::new(());

    #[test]
    fn orphan_upload_releases_slot_without_disturbing_running_or_committed_jobs() {
        let _guard = TRANSPORT.lock().unwrap();
        let root = std::env::temp_dir().join(format!("jspe-orphan-{}-{}", std::process::id(), now()));
        let tensor = json!({"bytes":8,"sha256":"0".repeat(64)});
        let meta = json!({"version":1,"format":"native-nr-normalized-input-v1","wbApplied":false,
            "sigmaScale":3.1,"input":tensor,"original":tensor});
        let call = |method: &str, path: &str, body| {
            let request = Request::builder().method(method).uri(format!("/native-nr/jobs{path}"))
                .header("x-nr-offset", "0").body(body).unwrap();
            handle(&request, &root)
        };
        let create = || -> Result<String, String> {
            let reply = call("POST", "", serde_json::to_vec(&meta).unwrap())?;
            let json: Value = serde_json::from_slice(&reply.2).unwrap();
            Ok(json["id"].as_str().unwrap().to_owned())
        };
        let age = |id: &str| {
            jobs().lock().unwrap().get_mut(id).unwrap().last_upload -= UPLOAD_IDLE_LIMIT;
        };
        let state = |id: &str| {
            let reply = call("GET", &format!("/{id}"), vec![]).unwrap();
            serde_json::from_slice::<Value>(&reply.2).unwrap()["state"].clone()
        };

        let orphan = create().unwrap();
        assert!(create().is_err());
        age(&orphan);
        let partial = create().unwrap();
        assert_eq!(state(&orphan), "cancelled");
        assert!(call("POST", &format!("/{orphan}/run"), vec![]).is_err());
        age(&partial);
        call("PUT", &format!("/{partial}/input"), vec![1; 4]).unwrap();
        assert!(create().is_err(), "a successful chunk renews the upload");
        age(&partial);
        assert!(call("PUT", &format!("/{partial}/input"), vec![2; 4]).is_err());
        let running = create().unwrap();
        assert_eq!(state(&partial), "cancelled");

        // Simulate worker states without starting a child process or a GPU job.
        let (status, cancel, output) = {
            let map = jobs().lock().unwrap();
            let job = &map[&running];
            (job.status.clone(), job.cancel.clone(), job.dir.join("output"))
        };
        status.lock().unwrap()["state"] = json!("running");
        age(&running);
        cancel_uploads();
        assert!(create().is_err());
        assert_eq!(state(&running), "running");
        assert!(!cancel.load(Ordering::Relaxed));

        fs::create_dir(&output).unwrap();
        fs::write(output.join("delta.f32"), [7; 8]).unwrap();
        status.lock().unwrap()["state"] = json!("succeeded");
        let reloaded = create().unwrap();
        cancel_uploads();
        assert_eq!(state(&reloaded), "cancelled");
        let closing = create().unwrap();
        cancel_all();
        assert_eq!(state(&closing), "cancelled");
        assert_eq!(state(&running), "succeeded");
        assert_eq!(call("GET", &format!("/{running}/delta"), vec![]).unwrap().2, [7; 8]);
        assert!(!cancel.load(Ordering::Relaxed));
        jobs().lock().unwrap().retain(|_, job| !job.dir.starts_with(&root));
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    #[ignore="One explicitly authorized pinned DSC08621 normal run, own NI3 root/lease and fresh local resource admission required"]
    fn actual_real_normal_local_route() {
        let home=PathBuf::from(std::env::var_os("JSPE_REAL_HOST_HOME").expect("Explicit private home"));assert_eq!(home,PathBuf::from("<model-build>/workspaces/desktop-f050-real-host-normal-20261031"));
        let root=home.join("case-normal");assert!(!root.exists(),"One attempt only; existing evidence is immutable");fs::create_dir_all(&root).unwrap();let fixture=home.join("input/request.json");let body=fs::read(&fixture).unwrap();let meta:Value=serde_json::from_slice(&body).unwrap();
        assert_eq!(digest(&fixture).unwrap(),"6839b23a024115908450da0b16a82354adca5467ab05acc4ac1b9da8434cf902");assert_eq!(meta["execution"]["mode"],"normal");assert_eq!(meta["execution"]["asShotWb"],json!([2892,1024,1936,1024]));
        assert_eq!(meta["source"]["assetId"],"81d483a9-fedc-4742-8ac2-a727fef6e685");assert_eq!(meta["source"]["sha256"],"0574a2ed154279cc549676cb5201398746198670243afd905abf3a0a79003548");
        let call=|method:&str,route:&str,offset:Option<u64>,body:Vec<u8>|{let mut req=Request::builder().method(method).uri(format!("/native-nr/{route}"));if let Some(n)=offset{req=req.header("x-nr-offset",n.to_string())}let response=super::serve(&req.body(body).unwrap(),&root);assert_eq!(response.status().as_u16(),200,"{}",String::from_utf8_lossy(response.body()));response.into_body()};
        let capability:Value=serde_json::from_slice(&call("GET","capability",None,vec![])).unwrap();write_json(&root.join("capability.json"),&capability).unwrap();let selected=&capability["localExecution"]["modes"]["normal"];assert_eq!(selected["available"],true);assert_eq!(selected["actualBackend"],Value::Null);assert_eq!(capability["localExecution"]["bundleSha256"],meta["execution"]["bundleSha256"]);
        for key in ["input","original"]{let source=home.join("input").join(meta[key]["file"].as_str().unwrap());assert_eq!(fs::metadata(&source).unwrap().len(),meta[key]["bytes"].as_u64().unwrap());assert_eq!(digest(&source).unwrap(),meta[key]["sha256"].as_str().unwrap());}
        let created:Value=serde_json::from_slice(&call("POST","jobs",None,body.clone())).unwrap();assert_eq!(created["executionContract"],"jspe-ainr-local-v1");assert_eq!(created["executionIdentity"],selected["executionIdentity"]);let id=created["id"].as_str().unwrap().to_string();let dir=root.join("native-nr-jobs").join(&id);assert_eq!(fs::read(dir.join("input.json")).unwrap(),body);
        struct Cancel{root:PathBuf,id:String,finished:bool}impl Drop for Cancel{fn drop(&mut self){if !self.finished{let req=Request::builder().method("DELETE").uri(format!("/native-nr/jobs/{}",self.id)).body(vec![]).unwrap();let _=super::serve(&req,&self.root);let started=Instant::now();while started.elapsed()<Duration::from_secs(10){let map=jobs().lock().unwrap();let active=map.get(&self.id).is_some_and(|j|j.status.lock().unwrap()["state"]=="running");drop(map);if !active{break}std::thread::sleep(Duration::from_millis(50));}}}}
        let mut cancel=Cancel{root:root.clone(),id:id.clone(),finished:false};let mut chunks=Vec::new();
        for key in ["input","original"]{let mut file=fs::File::open(home.join("input").join(meta[key]["file"].as_str().unwrap())).unwrap();let mut offset=0u64;let mut count=0;loop{let mut buffer=vec![0u8;65536];let n=file.read(&mut buffer).unwrap();if n==0{break}buffer.truncate(n);call("PUT",&format!("jobs/{id}/{key}"),Some(offset),buffer);offset+=n as u64;count+=1;}assert_eq!(offset,meta[key]["bytes"].as_u64().unwrap());assert_eq!(digest(&dir.join(format!("{key}.f32"))).unwrap(),meta[key]["sha256"].as_str().unwrap());chunks.push(json!({"name":key,"bytes":offset,"chunks":count,"chunkLimit":65536}));}
        write_json(&root.join("upload.json"),&json!({"chunks":chunks,"requestSha256":digest(&dir.join("input.json")).unwrap(),"source":meta["source"],"rawWB":meta["execution"]["asShotWb"]})).unwrap();
        call("POST",&format!("jobs/{id}/run"),None,vec![]);let started=Instant::now();let status=loop{let value:Value=serde_json::from_slice(&call("GET",&format!("jobs/{id}"),None,vec![])).unwrap();if ["succeeded","failed","cancelled"].contains(&value["state"].as_str().unwrap()){break value}assert!(started.elapsed()<Duration::from_secs(1250));std::thread::sleep(Duration::from_millis(250));};write_json(&root.join("terminal-status.json"),&status).unwrap();
        assert_eq!(status["state"],"succeeded","{}",status);let report=&status["report"];assert_eq!(status["request"],meta);assert_eq!(report["source"],meta["source"]);assert_eq!(report["basis"]["active"],meta["active"]);assert_eq!(report["basis"]["asShotWb"],meta["execution"]["asShotWb"]);assert_eq!(report["executionIdentity"],selected["executionIdentity"]);assert_eq!(report["actualBackend"],selected["expectedBackend"]);assert_eq!(report["executionIdentity"]["engineSha256"],"bfdbc177b91f1bd6a8897b1a77e253a3c2baa602a7b4d9da604d5b01c55d819e");assert_eq!(report["modelCalls"],1);assert_eq!(report["inputLineage"]["requestSha256"],"6839b23a024115908450da0b16a82354adca5467ab05acc4ac1b9da8434cf902");assert_eq!(report["inputLineage"]["derivedInputSha256"],"d78bd6c703c5d25eb8888d31ec74f624a4c4aa8257dbee6d0f1292fd8cc69d80");
        let total=status["deltaBytes"].as_u64().unwrap();let path=root.join("host-downloaded-delta.f32");let mut download=fs::File::create(&path).unwrap();let mut offset=0u64;let mut count=0;while offset<total{let part=call("GET",&format!("jobs/{id}/delta"),Some(offset),vec![]);assert!(!part.is_empty()&&part.len()<=CHUNK&&offset+part.len()as u64<=total);download.write_all(&part).unwrap();offset+=part.len()as u64;count+=1;}drop(download);assert_eq!(digest(&path).unwrap(),report["deltaSha256"].as_str().unwrap());cancel.finished=true;
        write_json(&root.join("host-normal-result.json"),&json!({"verdict":"GREEN","population":1,"GREEN":1,"RED":0,"uninspected":0,"jobId":id,"capability":capability,"normalizedRequest":status["request"],"report":report,"upload":chunks,"download":{"bytes":offset,"chunks":count,"sha256":digest(&path).unwrap()},"wallMsIncludingHOSTValidation":started.elapsed().as_millis(),"scope":"Actual Windows Rust production HOST serve handler routes -> streamed chunk upload -> pinned773 local C# wrapper -> bfdbc normal1 -> checked report/delta, exact original DSC08621 request. No WebView/GUI/Work receipt claim."})).unwrap();println!("Actual real HOST evidence {}",root.display());
    }
    #[test]
    fn canonical_request_bytes_survive_with_filename_normalization_intact() {
        let dir=PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../.cache/request-byte-tests").join(format!("{}-{}",now(),NEXT.fetch_add(1,Ordering::Relaxed)));fs::create_dir_all(&dir).unwrap();let path=dir.join("input.json");
        let body=br#"{ "z": 1, "input": {"file":"input.f32"}, "original":{"file":"original.f32"}, "opaque":[2,0,3] }"#;let submitted:Value=serde_json::from_slice(body).unwrap();persist_request(&path,&submitted,&submitted,body).unwrap();assert_eq!(fs::read(&path).unwrap(),body,"Canonical public request bytes changed before wrapper lineage hashing");
        let unsafe_body=br#"{"input":{"file":"../old-input"},"original":{"file":"old-original"},"opaque":{"keep":true}}"#;let before:Value=serde_json::from_slice(unsafe_body).unwrap();let mut normalized=before.clone();normalized["input"]["file"]=json!("input.f32");normalized["original"]["file"]=json!("original.f32");persist_request(&path,&normalized,&before,unsafe_body).unwrap();let saved:Value=serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();assert_eq!(saved,normalized);assert_eq!(saved["opaque"],before["opaque"]);assert!(!String::from_utf8(fs::read(&path).unwrap()).unwrap().contains("../"));
    }
    #[cfg(windows)]
    #[test]
    #[ignore = "Only the owned parent-death fixture launcher invokes this helper"]
    fn parent_death_fixture() {
        let dir=PathBuf::from(std::env::var_os("JSPE_OWN_PARENT_PROBE").expect("Explicit own probe directory required"));fs::create_dir_all(&dir).unwrap();
        let program=PathBuf::from(std::env::var_os("SystemRoot").unwrap()).join("System32/WindowsPowerShell/v1.0/powershell.exe");let mut command=Command::new(program);command.args(["-NoProfile","-NonInteractive","-Command","Start-Sleep -Seconds 60"]).stdout(Stdio::null()).stderr(Stdio::null());hidden(&mut command);
        let child=ChildLease::spawn_silent(command).unwrap();write_json(&dir.join("child.json"),&json!({"pid":child.id(),"parent":std::process::id()})).unwrap();std::thread::sleep(Duration::from_secs(60));drop(child);
    }
    #[cfg(windows)]
    #[test]
    fn parent_death_reaps_own_descendant() {
        use windows::Win32::{Foundation::CloseHandle,System::Threading::{OpenProcess,GetExitCodeProcess,TerminateProcess,PROCESS_QUERY_LIMITED_INFORMATION,PROCESS_TERMINATE}};
        let dir=PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../.cache/local-nr-native-tests").join(format!("parent-probe-{}",now()));fs::create_dir_all(&dir).unwrap();let mut command=Command::new(std::env::current_exe().unwrap());command.args(["--exact","native_nr::tests::parent_death_fixture","--ignored","--test-threads=1"]).env("JSPE_OWN_PARENT_PROBE",&dir).stdout(Stdio::null()).stderr(Stdio::null());hidden(&mut command);let mut parent=ChildLease::spawn_silent(command).unwrap();
        let until=Instant::now();while !dir.join("child.json").exists(){assert!(until.elapsed()<Duration::from_secs(10));std::thread::sleep(Duration::from_millis(10));}
        let value:Value=serde_json::from_slice(&fs::read(dir.join("child.json")).unwrap()).unwrap();let pid=value["pid"].as_u64().unwrap()as u32;
        unsafe {let handle=OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|PROCESS_TERMINATE,false,pid).unwrap();let mut code=0;GetExitCodeProcess(handle,&mut code).unwrap();assert_eq!(code,259);TerminateProcess(windows::Win32::Foundation::HANDLE(std::os::windows::io::AsRawHandle::as_raw_handle(&parent)),1).unwrap();std::thread::sleep(Duration::from_millis(500));GetExitCodeProcess(handle,&mut code).unwrap();let after=code;
            if code==259 {TerminateProcess(handle,1).unwrap();let until=Instant::now();while code==259&&until.elapsed()<Duration::from_secs(2){std::thread::sleep(Duration::from_millis(10));GetExitCodeProcess(handle,&mut code).unwrap();}}
            CloseHandle(handle).unwrap();parent.wait().unwrap();let output=dir.join("result.json");write_json(&output,&json!({"childPid":pid,"fixtureParentPid":value["parent"],"afterParentDeath":after,"afterOwnCleanup":code,"verdict":if after==259{"RED"}else{"GREEN"},"scope":"Own hidden fixture descendant, no engine/user process"})).unwrap();println!("Parent death evidence {}",output.display());assert_ne!(after,259,"Owned descendant survived HOST parent termination");}
    }
    #[cfg(windows)]
    #[test]
    fn owned_hidden_child_is_terminated_and_reaped_on_drop() {
        use windows::Win32::{Foundation::CloseHandle,System::Threading::{OpenProcess,GetExitCodeProcess,PROCESS_QUERY_LIMITED_INFORMATION}};
        let program=PathBuf::from(std::env::var_os("SystemRoot").unwrap()).join("System32/WindowsPowerShell/v1.0/powershell.exe");
        let mut command=Command::new(program);command.args(["-NoProfile","-NonInteractive","-Command","Start-Sleep -Seconds 60"]).stdout(Stdio::null()).stderr(Stdio::null());hidden(&mut command);
        let child=ChildLease::spawn_silent(command).unwrap();let pid=child.id();
        unsafe {let handle=OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION,false,pid).unwrap();let mut code=0;GetExitCodeProcess(handle,&mut code).unwrap();assert_eq!(code,259);drop(child);GetExitCodeProcess(handle,&mut code).unwrap();assert_ne!(code,259);CloseHandle(handle).unwrap();let dir=PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../.cache/local-nr-native-tests");fs::create_dir_all(&dir).unwrap();let output=dir.join(format!("child-reap-{pid}.json"));write_json(&output,&json!({"pid":pid,"beforeExitCode":259,"afterExitCode":code,"hidden":true,"reapedBy":"ChildLease::drop kill/wait","scope":"Own synthetic sleep child only; no engine"})).unwrap();println!("Child reap evidence {}",output.display());}
    }
    #[test]
    fn execution_presence_cannot_allocate_a_legacy_job() {
        let root=PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../.cache/local-nr-rejection-tests").join(now().to_string());
        let descriptor=json!({"version":1,"format":"native-nr-normalized-input-v1","wbApplied":false,"sigmaScale":3.1,"source":{"metadata":{"model":"ILCE-6600","iso":12800}},"input":{"bytes":4,"sha256":"0".repeat(64)},"original":{"bytes":4,"sha256":"0".repeat(64)}});
        for execution in [Value::Null,json!({"contract":"wrong","mode":"normal"})] {
            let mut meta=descriptor.clone();meta["strength"]=json!(100);meta["execution"]=execution;
            let req=Request::builder().method("POST").uri("/native-nr/jobs").body(serde_json::to_vec(&meta).unwrap()).unwrap();
            assert!(handle(&req,&root).is_err());assert!(!root.exists());
        }
    }
    #[test]
    fn file_transport_cancel_preserves_uncommitted_state() {
        let _guard = TRANSPORT.lock().unwrap();
        let root=PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../.cache/native-nr-transport-tests").join(now().to_string());
        let request=|method:&str,path:&str,offset:Option<u64>,body:Vec<u8>|{let mut b=Request::builder().method(method).uri(format!("/native-nr/{path}"));if let Some(n)=offset{b=b.header("x-nr-offset",n.to_string())}b.body(body).unwrap()};
        let mut checks=Vec::new();
        let bad=handle(&request("POST","jobs",None,b"{}".to_vec()),&root);assert!(bad.is_err());checks.push("unsupported descriptor rejected");
        let meta=json!({"version":1,"format":"native-nr-normalized-input-v1","wbApplied":false,"sigmaScale":3.1,"source":{"metadata":{"model":"EOS R5","iso":720}},"input":{"bytes":4,"sha256":"0".repeat(64)},"original":{"bytes":4,"sha256":"0".repeat(64)}});
        let created=handle(&request("POST","jobs",None,serde_json::to_vec(&meta).unwrap()),&root).unwrap();let value:Value=serde_json::from_slice(&created.2).unwrap();let id=value["id"].as_str().unwrap();checks.push("isolated job allocated");
        assert!(handle(&request("PUT",&format!("jobs/{id}/input"),Some(4),vec![0;4]),&root).is_err());checks.push("wrong offset rejected");
        assert!(handle(&request("PUT",&format!("jobs/{id}/input"),Some(0),vec![0;4]),&root).is_ok());checks.push("binary chunk accepted");
        assert!(handle(&request("PUT",&format!("jobs/{id}/input"),Some(0),vec![0;4]),&root).is_err());checks.push("duplicate chunk rejected");
        assert!(handle(&request("GET",&format!("jobs/{id}/delta"),Some(0),vec![]),&root).is_err());checks.push("uncommitted delta unreadable");
        assert!(handle(&request("DELETE",&format!("jobs/{id}"),None,vec![]),&root).is_ok());let status=handle(&request("GET",&format!("jobs/{id}"),None,vec![]),&root).unwrap();let status:Value=serde_json::from_slice(&status.2).unwrap();assert_eq!(status["state"],"cancelled");assert!(status.get("pid").is_none());checks.push("cancel before child creates no PID");
        assert!(handle(&request("POST",&format!("jobs/{id}/run"),None,vec![]),&root).is_err());checks.push("cancelled job cannot run");
        fs::create_dir_all(&root).unwrap();write_json(&root.join("result.json"),&json!({"population":checks.len(),"GREEN":checks.len(),"RED":0,"uninspected":0,"checks":checks,"scope":"Synthetic file transport, no GPU or original E2E"})).unwrap();
    }
}
