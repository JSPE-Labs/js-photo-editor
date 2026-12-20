//! LOCAL adapter dispatch stays separate from the historical Burn pin.
use super::*;
#[path="resource_policy.rs"] mod resource_policy;
#[path="control_files.rs"] mod control_files;
#[path="terminal.rs"] mod terminal;
const CONTRACT:&str="jspe-ainr-local-v1";
const HOST_PROTOCOL:&str="jspe-ainr-local-host-v1";
fn local_pin()->&'static Value {static PIN:OnceLock<Value>=OnceLock::new();PIN.get_or_init(||serde_json::from_str(include_str!("../../../native-ainr-local-pin.json")).expect("Invalid LOCAL NR pin"))}
#[derive(Clone)]
pub(super) struct Selection {pub adapter:PathBuf,pub bundle:PathBuf,pub adapter_sha:String,pub bundle_sha:String,pub mode:Value}
impl Selection {
    fn verify(&self)->Result<(),String> {
        if digest(&self.adapter)?!=self.adapter_sha || digest(&self.bundle)?!=self.bundle_sha {return Err("LOCAL adapter/bundle hash changed".into())}Ok(())
    }
    pub fn terminal(&self,meta:&Value,out:&Path)->Result<(),String>{terminal::native(out,&meta["execution"],&self.mode["executionIdentity"])}
    pub fn controls(&self)->Result<Vec<fs::File>,String> {
        Ok(vec![control_files::pin(&self.adapter,&self.adapter_sha)?,control_files::pin(&self.bundle,&self.bundle_sha)?])
    }
    pub fn cache_key(&self)->String {format!("local-{}-{}-{}",self.adapter_sha,self.bundle_sha,self.mode["executionIdentity"]["mode"].as_str().unwrap_or("invalid"))}
    pub fn command(&self,dir:&Path,out:&Path)->Result<Command,String> {
        self.verify()?;if out.exists(){return Err("LOCAL output must be a new directory".into())}
        let mut command=Command::new(&self.adapter);command.arg("infer").arg(&self.bundle).arg(dir.join("input.json")).arg(out);Ok(command)
    }
    pub fn receipt(&self)->Value {json!({"executionContract":CONTRACT,"hostProtocol":HOST_PROTOCOL,"executionIdentity":self.mode["executionIdentity"],"expectedBackend":self.mode["expectedBackend"]})}
    pub fn check_report(&self,meta:&Value,report:&Value,out:&Path)->Result<(),String> {
        let result=out.join("normalized-bayer.f32");
        if report["contract"]!=CONTRACT || report["requestId"]!=meta["execution"]["requestId"] || report["fingerprint"]!=meta["fingerprint"] || report["source"]!=meta["source"] || report["shape"]!=meta["original"]["shape"] || report["strength"]!=meta["strength"] || report["wbApplied"]!=false || report["bypass"]!=false || report["modelCalls"].as_u64().unwrap_or(0)<1 || report["executionIdentity"]!=self.mode["executionIdentity"] || report["actualBackend"]!=self.mode["expectedBackend"] || fs::metadata(&result).map_err(|e|e.to_string())?.len()!=meta["original"]["bytes"].as_u64().unwrap_or(0) || digest(&result)?!=report["outputSha256"].as_str().unwrap_or("") {return Err("LOCAL report execution identity/output mismatch".into())}
        // Presence includes the CPU's explicit null policy; older receipts stay unchanged.
        if self.mode["executionIdentity"].get("allocatorPolicy").is_some() || report.get("inputLineage").is_some() {check_lineage(meta,report,out)?;}resource_policy::check(&self.mode["executionIdentity"],report,out)?;Ok(())
    }
}
const COORDINATE_TRANSFORM:&str="none: active-cropped plane; left/top retained as sensor provenance";
fn derived_fields()->Value {json!(["profile.source_sha256","metadata.camera_whitebalance","display.wb"])}
fn read_descriptor(path:&Path)->Result<Value,String> {
    // Requests already have a 64KiB transport limit. Derivation adds a small WB envelope.
    let mut file=fs::File::open(path).map_err(|e|e.to_string())?;let mut bytes=Vec::new();Read::by_ref(&mut file).take(131073).read_to_end(&mut bytes).map_err(|e|e.to_string())?;
    if bytes.len()>131072{return Err("LOCAL lineage descriptor exceeds128KiB".into())}serde_json::from_slice(&bytes).map_err(|e|e.to_string())
}
fn check_lineage(meta:&Value,report:&Value,out:&Path)->Result<(),String> {
    let id=meta["execution"]["requestId"].as_str().ok_or("Missing LOCAL lineage request ID")?;
    if id.is_empty()||id.len()>80||!id.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'-'||b==b'_'){return Err("Invalid LOCAL lineage request ID".into())}
    let dir=out.parent().ok_or("Missing LOCAL job directory")?;let request=dir.join("input.json");let derived=dir.join(format!("{id}.engine-input.json"));let lineage=&report["inputLineage"];
    if lineage["coordinateTransform"]!=COORDINATE_TRANSFORM || lineage["derivedFields"]!=derived_fields() || digest(&request)?!=lineage["requestSha256"].as_str().unwrap_or("") || digest(&derived)?!=lineage["derivedInputSha256"].as_str().unwrap_or("") || digest(&out.join("engine-report.json"))?!=report["nativeReportSha256"].as_str().unwrap_or("") || read_descriptor(&request)?!=*meta {return Err("LOCAL report/file lineage mismatch".into())}
    let mut expected=meta.clone();let profile=expected.get_mut("profile").and_then(Value::as_object_mut).ok_or("Missing LOCAL lineage profile")?;
    let profile_sha=profile.get("sourceSha256").filter(|v|v.as_str().is_some_and(|s|s.len()==64&&s.bytes().all(|b|b.is_ascii_hexdigit()))).ok_or("Invalid LOCAL lineage profile hash")?.clone();
    if profile.contains_key("source_sha256"){return Err("Public LOCAL profile contains native alias".into())}profile.insert("source_sha256".into(),profile_sha);
    if !valid_as_shot_wb(&meta["execution"]["asShotWb"]){return Err("Invalid LOCAL lineage raw WB".into())}
    for (key,value) in [("metadata",json!({"camera_whitebalance":meta["execution"]["asShotWb"]})),("display",json!({"wb":meta["execution"]["asShotWb"]}))] {
        if meta.get(key).is_some_and(|old|old!=&value){return Err("Native LOCAL derivation would overwrite public fields".into())}expected[key]=value;
    }
    if read_descriptor(&derived)?!=expected{return Err("LOCAL derived input changed public coordinates/planes/WB/provenance".into())}Ok(())
}
fn config_at(root:&Path,bundle_override:Option<PathBuf>)->Result<Selection,String> {
    #[cfg(windows)] if super::process::control_quarantined(){return Err(super::process::CONTROL_QUARANTINE_MESSAGE.into())}
    let adapter_sha=local_pin()["adapterSha256"].as_str().filter(|s|s.len()==64&&s.bytes().all(|b|b.is_ascii_hexdigit())).ok_or("최종 LOCAL adapter 배포 pin이 아직 없습니다.")?.to_string();
    let bundle=bundle_override.unwrap_or_else(||root.join("bundle-manifest.json"));
    let text=bundle.to_string_lossy();if !bundle.is_absolute()||text.starts_with("\\\\")||text.starts_with("//")||text.contains("://"){return Err("명시적인 LOCAL bundle 절대 경로가 필요합니다.".into())}
    let value=Selection{adapter:root.join("jspe-ainr-local.exe"),bundle,adapter_sha,bundle_sha:local_pin()["bundleSha256"].as_str().ok_or("Missing bundle pin")?.to_string(),mode:Value::Null};
    if !value.adapter.is_file(){return Err("로컬 AINR 실행기가 설치되지 않았습니다. 실행기 설치를 확인하세요.".into())}
    if !value.bundle.is_file(){return Err("로컬 AINR 모델이 설치되지 않았습니다. 모델 설치를 확인하세요.".into())}
    if digest(&value.adapter)?!=value.adapter_sha{return Err("로컬 AINR 실행기 파일이 선택된 버전과 다릅니다. 설치 파일을 확인하세요.".into())}
    if digest(&value.bundle)?!=value.bundle_sha{return Err("로컬 AINR 모델 파일이 선택된 버전과 다릅니다. 모델 설치를 확인하세요.".into())}
    // The adapter still owns fresh local-drive/reparse/closure checks and runtime admission.
    Ok(value)
}
fn config()->Result<Selection,String> {
    let exe=std::env::current_exe().map_err(|e|e.to_string())?;
    let root=exe.parent().ok_or("Missing executable directory")?.join("native-nr/local");
    config_at(&root,std::env::var_os("JSPE_AINR_LOCAL_BUNDLE").map(PathBuf::from))
}
fn probe(selected:&Selection,root:&Path)->Result<Value,String> {
    let dir=root.join("native-nr-capabilities").join(format!("cap-{}-{}-{}",std::process::id(),now(),NEXT.fetch_add(1,Ordering::Relaxed)));fs::create_dir_all(&dir).map_err(|e|e.to_string())?;
    let stdout=dir.join("stdout.json");let stderr=dir.join("stderr.log");
    let execute=||->Result<Value,String>{
        let mut command=Command::new(&selected.adapter);command.arg("capability").arg(&selected.bundle).current_dir(&dir);hidden(&mut command);
        let controls=selected.controls()?;
        let mut child=ChildLease::spawn_retained(command,fs::File::create(&stdout).map_err(|e|e.to_string())?,fs::File::create(&stderr).map_err(|e|e.to_string())?,controls)?;let started=Instant::now();
        loop {
            if started.elapsed()>Duration::from_secs(30)||fs::metadata(&stdout).map_err(|e|e.to_string())?.len()>65536||fs::metadata(&stderr).map_err(|e|e.to_string())?.len()>65536{return Err("LOCAL capability time/size limit".into())}
            if let Some(exit)=child.try_wait().map_err(|e|e.to_string())? {child.confirm_control_borrowers()?;if !exit.success(){let bytes=fs::read(&stderr).map_err(|e|e.to_string())?;if bytes.len()>65536{return Err("LOCAL capability stderr exceeds64KiB".into())}let detail=String::from_utf8_lossy(&bytes);return Err(format!("LOCAL capability exit {}: {}",exit,detail.chars().take(4096).collect::<String>().trim()))}break}std::thread::sleep(Duration::from_millis(25));
        }
        let bytes=fs::read(&stdout).map_err(|e|e.to_string())?;if bytes.len()>65536||fs::metadata(&stderr).map_err(|e|e.to_string())?.len()>65536{return Err("LOCAL capability final output exceeds64KiB".into())}
        let mut value:Value=serde_json::from_slice(&bytes).map_err(|e|e.to_string())?;
        if value["contract"]!=CONTRACT||value["bundleSha256"]!=selected.bundle_sha||!value["modes"].is_object(){return Err("LOCAL capability contract/bundle mismatch".into())}
        selected.verify()?;value["hostProtocol"]=json!(HOST_PROTOCOL);Ok(value)
    };
    let result=execute();let _=fs::remove_file(stdout);let _=fs::remove_file(stderr);let _=fs::remove_dir(dir);result
}
pub(super) fn capability(root:&Path)->Value {match config().and_then(|selected|probe(&selected,root)){Ok(value)=>value,Err(message)=>json!({"contract":CONTRACT,"hostProtocol":HOST_PROTOCOL,"available":false,"actualBackend":null,"message":message})}}
// Camera order is R/G1/B/G2. Missing G2=0 is preserved for the native policy.
fn valid_as_shot_wb(value:&Value)->bool {
    value.as_array().is_some_and(|values|values.len()==4&&values.iter().enumerate().all(|(index,value)|value.as_f64().is_some_and(|gain|gain.is_finite()&&(if index<3 {gain>0.0}else{gain>=0.0}))))
}
pub(super) fn select(meta:&Value,root:&Path)->Result<Selection,String> {
    let ex=&meta["execution"];let mode=ex["mode"].as_str().ok_or("Missing LOCAL mode")?;let id=ex["requestId"].as_str().ok_or("Missing LOCAL request ID")?;
    if ex["contract"]!=CONTRACT||!["normal","mini","nano","nano-cpu"].contains(&mode)||id.is_empty()||id.len()>80||!id.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'-'||b==b'_')||meta["strength"].as_f64().filter(|n|n.is_finite()&&*n>0.0&&*n<=200.0).is_none()||!valid_as_shot_wb(&ex["asShotWb"]){return Err("Invalid LOCAL execution request; strength0 uses the existing disable-card path".into())}
    if local_pin().get("supportedModes").is_some_and(|modes|!modes.as_array().is_some_and(|modes|modes.iter().any(|value|value.as_str()==Some(mode)))){return Err("선택된 로컬 실행기는 이 모드를 지원하지 않습니다.".into())}
    let mut selected=config()?;if ex["bundleSha256"]!=selected.bundle_sha{return Err("LOCAL request/bundle selection mismatch".into())}
    let cap=probe(&selected,root)?;let row=&cap["modes"][mode];if cap["available"]!=true||row["available"]!=true||row["present"]!=true||row["expectedBackend"].as_str().filter(|s|!s.is_empty()).is_none()||row["executionIdentity"]["mode"]!=mode||row["executionIdentity"]["bundleSha256"]!=selected.bundle_sha||row["executionIdentity"]["registrySha256"]!=local_pin()["registrySha256"]{return Err("Selected LOCAL mode is unavailable".into())}selected.mode=row.clone();Ok(selected)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn decimal_report_timings_keep_full_f64_value() {
        for text in ["3754.0946000000004","36867.053400000004"] {let parsed:Value=serde_json::from_str(text).unwrap();assert_eq!(parsed.as_f64().unwrap().to_bits(),text.parse::<f64>().unwrap().to_bits());let encoded=serde_json::to_vec(&parsed).unwrap();let again:Value=serde_json::from_slice(&encoded).unwrap();assert_eq!(again,parsed);}
    }
    #[test]
    #[ignore="CPU replay of the fixed actual HOST report only; never launches wrapper/model"]
    fn actual_report_transport_roundtrip_cpu() {
        let stage=PathBuf::from(std::env::var_os("JSPE_REAL_CPU_STAGE").expect("Explicit stage"));let root=stage.join("actual-host");let q=read_descriptor(&root.join("job/input.json")).unwrap();let p=read_descriptor(&root.join("job/output/report.json")).unwrap();let cap=read_descriptor(&root.join("capability.json")).unwrap();let adapter=stage.join("bin/jspe-ainr-local.exe");let bundle=stage.join("provenance/image133/sourceFiles/desktop-prototype/ainr-local/20261029/bundle-manifest.json");let selected=Selection{adapter_sha:digest(&adapter).unwrap(),bundle_sha:digest(&bundle).unwrap(),adapter,bundle,mode:cap["localExecution"]["modes"]["normal"].clone()};selected.check_report(&q,&p,&root.join("job/output")).unwrap();let result=json!({"state":"succeeded","request":q,"report":p,"scope":"CPU replay only, not a new HOST/model execution"});write_json(&stage.join("evidence/replayed-status.json"),&result).unwrap();
    }
    #[test]
    #[ignore="Explicit IMAGE0.13.3 frozen receipt CPU fixture; verifies old wrapper receipt compatibility, never executes a model"]
    fn pinned_773_receipt_and_request_cpu() {
        let stage=PathBuf::from(std::env::var_os("JSPE_REAL_CPU_STAGE").expect("Explicit stage"));let proof=stage.join("provenance/image133");let dir=stage.join("cpu-receipt-case");assert!(!dir.exists());fs::create_dir_all(&dir).unwrap();let out=dir.join("output");fs::create_dir(&out).unwrap();let bytes=fs::read(proof.join("evidenceFiles/input/request.json")).unwrap();let meta:Value=serde_json::from_slice(&bytes).unwrap();super::persist_request(&dir.join("input.json"),&meta,&meta,&bytes).unwrap();assert_eq!(digest(&dir.join("input.json")).unwrap(),"6839b23a024115908450da0b16a82354adca5467ab05acc4ac1b9da8434cf902");
        fs::copy(proof.join("evidenceFiles/input/real-source-normal-20261030.engine-input.json"),dir.join("real-source-normal-20261030.engine-input.json")).unwrap();fs::copy(proof.join("payloadFiles/normalized-bayer.f32"),out.join("normalized-bayer.f32")).unwrap();fs::copy(proof.join("evidenceFiles/normal/engine-report.json"),out.join("engine-report.json")).unwrap();let cap=read_descriptor(&proof.join("evidenceFiles/evidence/capability.json")).unwrap();let report=read_descriptor(&proof.join("evidenceFiles/normal/report.json")).unwrap();let adapter=stage.join("bin/jspe-ainr-local.exe");let bundle=proof.join("sourceFiles/desktop-prototype/ainr-local/20261029/bundle-manifest.json");assert_eq!(digest(&adapter).unwrap(),"773d5edf0e113e7597e81432b5b7ab14219d98b60d4b6423e301d9512bf6e7b6");assert_eq!(digest(&bundle).unwrap(),"92e8d24ba3485e256ec74a9922cd97b915a0a8ac2bff81d88831808ade1475b7");let selected=Selection{adapter_sha:digest(&adapter).unwrap(),bundle_sha:digest(&bundle).unwrap(),adapter,bundle,mode:cap["modes"]["normal"].clone()};selected.check_report(&meta,&report,&out).unwrap();write_json(&stage.join("evidence/pinned-receipt-cpu.json"),&json!({"population":1,"GREEN":1,"RED":0,"uninspected":0,"requestSha256":digest(&dir.join("input.json")).unwrap(),"derivedInputSha256":digest(&dir.join("real-source-normal-20261030.engine-input.json")).unwrap(),"scope":"Frozen prior IMAGE773 actual wrapper receipt accepted by new HOST guard; CPU validation only, not a new HOST or model execution result"})).unwrap();
    }
    fn fixture()->(Selection,PathBuf) {
        let dir=PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../.cache/local-nr-native-tests").join(format!("{}-{}",now(),NEXT.fetch_add(1,Ordering::Relaxed)));
        fs::create_dir_all(&dir).unwrap();let adapter=dir.join("fixture-adapter.bin");let bundle=dir.join("bundle.json");fs::write(&adapter,b"Synthetic command construction only, never executed").unwrap();fs::write(&bundle,b"{}").unwrap();
        let mode=json!({"expectedBackend":"synthetic-local-backend","executionIdentity":{"selection":"fixture","mode":"normal"}});
        let selected=Selection{adapter_sha:digest(&adapter).unwrap(),bundle_sha:digest(&bundle).unwrap(),adapter,bundle,mode};(selected,dir)
    }
    #[test]
    fn local_command_refuses_changed_hash_or_existing_output() {
        let (selected,dir)=fixture();let out=dir.join("output");let command=selected.command(&dir,&out).unwrap();
        assert_eq!(command.get_program(),selected.adapter.as_os_str());assert_eq!(command.get_args().collect::<Vec<_>>(),vec![std::ffi::OsStr::new("infer"),selected.bundle.as_os_str(),dir.join("input.json").as_os_str(),out.as_os_str()]);assert!(!out.exists());
        fs::write(&selected.adapter,b"changed").unwrap();assert!(selected.command(&dir,&out).is_err());fs::write(&selected.adapter,b"Synthetic command construction only, never executed").unwrap();
        fs::write(&selected.bundle,b"changed").unwrap();assert!(selected.command(&dir,&out).is_err());fs::write(&selected.bundle,b"{}").unwrap();
        fs::create_dir(&out).unwrap();assert!(selected.command(&dir,&out).is_err());
        let mut another=selected.clone();another.mode["executionIdentity"]["mode"]=json!("nano-cpu");assert_ne!(selected.cache_key(),another.cache_key());
    }
    #[test]
    fn local_report_binds_source_backend_and_output_hash() {
        let (selected,dir)=fixture();let out=dir.join("output");fs::create_dir(&out).unwrap();let result=out.join("normalized-bayer.f32");fs::write(&result,1.0f32.to_le_bytes()).unwrap();
        let meta=json!({"execution":{"requestId":"native-fixture"},"fingerprint":"fixture","source":{"sha256":"a".repeat(64),"assetId":"native-fixture"},"original":{"shape":[1,1],"bytes":4},"strength":100});
        let report=json!({"contract":CONTRACT,"requestId":"native-fixture","fingerprint":"fixture","source":meta["source"],"shape":[1,1],"strength":100,"wbApplied":false,"bypass":false,"modelCalls":1,"executionIdentity":selected.mode["executionIdentity"],"actualBackend":selected.mode["expectedBackend"],"outputSha256":digest(&result).unwrap()});
        assert!(selected.check_report(&meta,&report,&out).is_ok());
        for (key,value) in [("actualBackend",json!("rust-burn-wgpu")),("source",json!({"sha256":"b".repeat(64),"assetId":"native-fixture"})),("executionIdentity",json!({"selection":"fixture","mode":"mini"})),("strength",json!(101))] {let mut changed=report.clone();changed[key]=value;assert!(selected.check_report(&meta,&changed,&out).is_err());}
        fs::write(&result,2.0f32.to_le_bytes()).unwrap();assert!(selected.check_report(&meta,&report,&out).is_err());
    }
    #[test]
    #[ignore = "Explicit accepted IMAGEv2 artifact under this task .cache required; no model inference"]
    fn accepted_csharp_capability_uses_owned_file_process_protocol(){
        let task=std::path::absolute(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..")).unwrap();let input=task.join(".cache/f050-provenance/image-v2-e2ce");let fixture=task.join(".cache").join(format!("cap-fixture-{}",now()));fs::create_dir_all(&fixture).unwrap();let adapter=fixture.join("jspe-ainr-local.exe");let bundle=fixture.join("bundle-manifest.json");fs::copy(input.join("binaryFiles/jspe-ainr-local.exe"),&adapter).unwrap();fs::copy(input.join("sourceFiles/desktop-prototype/ainr-local/20261029/bundle-manifest.json"),&bundle).unwrap();
        assert_eq!(digest(&adapter).unwrap(),"7b0ba6ba9766f23fdf456c732a2141b30cf692dc2aa159780205d8329fc7c662");assert_eq!(digest(&bundle).unwrap(),"92e8d24ba3485e256ec74a9922cd97b915a0a8ac2bff81d88831808ade1475b7");
        let selected=Selection{adapter_sha:digest(&adapter).unwrap(),bundle_sha:digest(&bundle).unwrap(),adapter,bundle,mode:Value::Null};let root=task.join(".cache/local-nr-native-tests").join(format!("actual-csharp-cap-{}",now()));let value=probe(&selected,&root).unwrap();
        assert_eq!(value["contract"],CONTRACT);assert_eq!(value["hostProtocol"],HOST_PROTOCOL);assert_eq!(value["bundleSha256"],selected.bundle_sha);assert_eq!(value["hardwareValidated"],false);assert_eq!(value["available"],true);for mode in["normal","mini","nano","nano-cpu"]{assert!(value["modes"][mode]["actualBackend"].is_null());assert_eq!(value["modes"][mode]["executionStarted"],false);assert_eq!(value["modes"][mode]["present"],false);assert_eq!(value["modes"][mode]["available"],false);}
        fs::create_dir_all(&root).unwrap();write_json(&root.join("result.json"),&json!({"verdict":"GREEN","scope":"Actual accepted C# capability in atomic NR-only Job with file stdio; incomplete private bundle reports unavailable, no production pin or model qualification","capability":value})).unwrap();println!("C# capability evidence {}",root.display());
    }
    #[test]
    fn successor_report_rejects_unbound_lineage() {
        let (mut selected,dir)=fixture();selected.mode["executionIdentity"]["allocatorPolicy"]=json!({"backend":"libtorch-native-caching","configuration":"max_split_size_mb:128","fraction":"0.1"});let out=dir.join("output");fs::create_dir(&out).unwrap();let result=out.join("normalized-bayer.f32");fs::write(&result,1.0f32.to_le_bytes()).unwrap();
        let meta=json!({"execution":{"requestId":"fixture-lineage","asShotWb":[2,1,3,0]},"fingerprint":"CPU-synthetic-only","source":{"sha256":"a".repeat(64),"assetId":"synthetic-cpu"},"active":{"width":1,"height":1,"rawWidth":1,"rawHeight":1,"left":0,"top":0},"profile":{"sourceSha256":"b".repeat(64)},"input":{"sha256":"c".repeat(64)},"original":{"shape":[1,1],"bytes":4},"strength":100,"opaque":{"preserve":"cpu-fixture"}});write_json(&dir.join("input.json"),&meta).unwrap();
        let report=json!({"contract":CONTRACT,"requestId":"fixture-lineage","fingerprint":meta["fingerprint"],"source":meta["source"],"shape":[1,1],"strength":100,"wbApplied":false,"bypass":false,"modelCalls":1,"executionIdentity":selected.mode["executionIdentity"],"actualBackend":selected.mode["expectedBackend"],"outputSha256":digest(&result).unwrap(),"inputLineage":{"requestSha256":"0".repeat(64),"derivedInputSha256":"1".repeat(64)},"nativeReportSha256":"2".repeat(64),"fixtureOnly":true});
        assert!(selected.check_report(&meta,&report,&out).is_err(),"Successor lineage not bound to actual request files");
    }
    // These positive-format reports are CPU guard fixtures, never inference evidence.
    fn lineage_fixture(meta:&Value)->(Selection,PathBuf,Value) {
        let (mut selected,dir)=fixture();selected.mode["executionIdentity"]["allocatorPolicy"]=Value::Null;
        let out=dir.join("output");fs::create_dir(&out).unwrap();fs::write(out.join("normalized-bayer.f32"),vec![0;meta["original"]["bytes"].as_u64().unwrap() as usize]).unwrap();
        write_json(&dir.join("input.json"),meta).unwrap();let mut derived=meta.clone();derived["profile"]["source_sha256"]=meta["profile"]["sourceSha256"].clone();derived["metadata"]=json!({"camera_whitebalance":meta["execution"]["asShotWb"]});derived["display"]=json!({"wb":meta["execution"]["asShotWb"]});
        let path=dir.join(format!("{}.engine-input.json",meta["execution"]["requestId"].as_str().unwrap()));write_json(&path,&derived).unwrap();fs::write(out.join("engine-report.json"),b"{\"syntheticCPUFixture\":true}").unwrap();
        let report=json!({"contract":CONTRACT,"requestId":meta["execution"]["requestId"],"fingerprint":meta["fingerprint"],"source":meta["source"],"shape":meta["original"]["shape"],"strength":meta["strength"],"wbApplied":false,"bypass":false,"modelCalls":1,"executionIdentity":selected.mode["executionIdentity"],"actualBackend":selected.mode["expectedBackend"],"outputSha256":digest(&out.join("normalized-bayer.f32")).unwrap(),"inputLineage":{"requestSha256":digest(&dir.join("input.json")).unwrap(),"derivedInputSha256":digest(&path).unwrap(),"coordinateTransform":COORDINATE_TRANSFORM,"derivedFields":derived_fields()},"nativeReportSha256":digest(&out.join("engine-report.json")).unwrap(),"syntheticCPUFixture":true});(selected,out,report)
    }
    #[test]
    fn successor_files_bind_lineage_and_preserve_public_request() {
        let meta=json!({"execution":{"requestId":"cpu-lineage","asShotWb":[2696,1024,1960,0]},"fingerprint":"synthetic-only","source":{"sha256":"a".repeat(64),"assetId":"synthetic-cpu"},"active":{"width":2,"height":2,"rawWidth":8,"rawHeight":8,"left":1,"top":3},"profile":{"sourceSha256":"b".repeat(64)},"input":{"sha256":"c".repeat(64)},"original":{"shape":[2,2],"bytes":16},"strength":100,"opaque":{"preserve":["source",false,23]}});
        let (selected,out,report)=lineage_fixture(&meta);let dir=out.parent().unwrap();let request=dir.join("input.json");let derived=dir.join("cpu-lineage.engine-input.json");let native=out.join("engine-report.json");let mut rows=Vec::new();
        let mut check=|name:&str,accepted:bool,expected:bool|{assert_eq!(accepted,expected,"{name}");rows.push(json!({"name":name,"verdict":"GREEN"}));};
        check("explicit null allocator policy binds lineage",selected.check_report(&meta,&report,&out).is_ok(),true);
        for (name,key,value) in [("request hash","requestSha256",json!("0".repeat(64))),("derived hash","derivedInputSha256",json!("1".repeat(64))),("recrop declaration","coordinateTransform",json!("crop")),("undeclared native field","derivedFields",json!(["profile.source_sha256"]))] {let mut p=report.clone();p["inputLineage"][key]=value;check(name,selected.check_report(&meta,&p,&out).is_ok(),false);}
        let mut p=report.clone();p.as_object_mut().unwrap().remove("inputLineage");check("missing lineage",selected.check_report(&meta,&p,&out).is_ok(),false);
        let mut p=report.clone();p["nativeReportSha256"]=json!("2".repeat(64));check("native report hash",selected.check_report(&meta,&p,&out).is_ok(),false);
        let mut p=report.clone();p["executionIdentity"].as_object_mut().unwrap().remove("allocatorPolicy");check("missing explicit null policy",selected.check_report(&meta,&p,&out).is_ok(),false);
        let original=fs::read(&request).unwrap();let mut changed=original.clone();changed.push(b' ');fs::write(&request,changed).unwrap();check("request exact bytes",selected.check_report(&meta,&report,&out).is_ok(),false);fs::write(&request,&original).unwrap();
        let mut changed=meta.clone();changed["opaque"]["preserve"]=json!("changed");write_json(&request,&changed).unwrap();let mut p=report.clone();p["inputLineage"]["requestSha256"]=json!(digest(&request).unwrap());check("request JSON matches owned job",selected.check_report(&meta,&p,&out).is_ok(),false);fs::write(&request,&original).unwrap();
        let original_derived=fs::read(&derived).unwrap();let public_derived:Value=serde_json::from_slice(&original_derived).unwrap();
        for (name,pointer,value) in [("active recrop","/active/left",json!(0)),("plane shape","/original/shape",json!([1,4])),("packed plane","/input/sha256",json!("e".repeat(64))),("source identity","/source/sha256",json!("f".repeat(64))),("fingerprint","/fingerprint",json!("changed")),("raw WB G2","/execution/asShotWb/3",json!(1)),("native metadata WB","/metadata/camera_whitebalance/3",json!(1)),("native display WB","/display/wb/0",json!(2)),("native profile alias","/profile/source_sha256",json!("d".repeat(64))),("opaque provenance","/opaque/preserve",json!(null))] {let mut changed=public_derived.clone();*changed.pointer_mut(pointer).unwrap()=value;write_json(&derived,&changed).unwrap();let mut p=report.clone();p["inputLineage"]["derivedInputSha256"]=json!(digest(&derived).unwrap());check(name,selected.check_report(&meta,&p,&out).is_ok(),false);}
        fs::write(&derived,&original_derived).unwrap();let original_native=fs::read(&native).unwrap();fs::write(&native,b"changed").unwrap();check("actual native report bytes",selected.check_report(&meta,&report,&out).is_ok(),false);fs::write(&native,original_native).unwrap();
        let mut traversal=meta.clone();traversal["execution"]["requestId"]=json!("../input");let mut p=report.clone();p["requestId"]=traversal["execution"]["requestId"].clone();check("request path boundary",selected.check_report(&traversal,&p,&out).is_ok(),false);
        check("original fixture still accepted",selected.check_report(&meta,&report,&out).is_ok(),true);assert_eq!(read_descriptor(&request).unwrap(),meta);
        let result=json!({"population":rows.len(),"GREEN":rows.len(),"RED":0,"uninspected":0,"checks":rows,"scope":"Synthetic CPU report/file guard tests only; no adapter inference or original RAW"});write_json(&dir.join("lineage-result.json"),&result).unwrap();println!("Lineage CPU evidence {}",dir.join("lineage-result.json").display());
    }
    #[test]
    #[ignore="Explicit frozen e268 CPU validation/derivation fixtures required; no model execution"]
    fn successor_actual_derived_files_cpu_join() {
        let root=PathBuf::from(std::env::var_os("JSPE_SUCCESSOR_CPU_FIXTURES").expect("Explicit CPU fixture root"));let cap=read_descriptor(&root.join("evidence/actual-successor-capability.json")).unwrap();let mut rows=Vec::new();
        for name in ["origin0","odd-origin"] {let input=root.join("fixtures").join(name);
            for mode in ["normal","mini","nano","nano-cpu"] {let meta=read_descriptor(&input.join(format!("{mode}-request.json"))).unwrap();let actual_derived=fs::read(input.join(format!("{mode}-derived-native.json"))).unwrap();let (mut selected,out,mut report)=lineage_fixture(&meta);selected.mode=cap["modes"][mode].clone();report["executionIdentity"]=selected.mode["executionIdentity"].clone();report["actualBackend"]=selected.mode["expectedBackend"].clone();let derived=out.parent().unwrap().join(format!("{}.engine-input.json",meta["execution"]["requestId"].as_str().unwrap()));fs::write(&derived,&actual_derived).unwrap();report["inputLineage"]["derivedInputSha256"]=json!(digest(&derived).unwrap());assert!(selected.check_report(&meta,&report,&out).is_ok(),"{name}/{mode}");rows.push(json!({"name":name,"mode":mode,"verdict":"GREEN","active":meta["active"],"rawWB":meta["execution"]["asShotWb"],"allocatorPolicy":selected.mode["executionIdentity"]["allocatorPolicy"]}));}
        }
        write_json(&root.join("evidence/actual-derive-host-join.json"),&json!({"population":rows.len(),"GREEN":rows.len(),"RED":0,"uninspected":0,"checks":rows,"scope":"Actual e268 canonical request/derived bytes and capabilities, Rust check_report with synthetic positive-format reports only; no inference"})).unwrap();
    }
    #[test]
    fn camera_wb_accepts_zero_g2_without_rewriting_source() {
        let cases=[(json!([2,1,1.5,0]),true),(json!([2,1,1.5,1]),true),(json!([0,1,1.5,0]),false),(json!([2,0,1.5,0]),false),(json!([2,1,0,0]),false),(json!([2,1,1.5,-1]),false),(json!([2,1,1.5]),false),(json!([2,1,1.5,"NaN"]),false),(json!([2,1,1.5,null]),false),(json!({"R":2,"G1":1,"B":1.5,"G2":0}),false)];
        let mut checks=Vec::new();for (value,accepted) in cases {let original=value.clone();assert_eq!(valid_as_shot_wb(&value),accepted);assert_eq!(value,original);checks.push(json!({"input":value,"accepted":accepted,"unchanged":true}));}
        let dir=PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../.cache/local-nr-native-tests");fs::create_dir_all(&dir).unwrap();let output=dir.join(format!("wb-result-{}-{}.json",now(),NEXT.fetch_add(1,Ordering::Relaxed)));write_json(&output,&json!({"population":checks.len(),"GREEN":checks.len(),"RED":0,"uninspected":0,"checks":checks,"scope":"Actual compiled Rust WB predicate; no engine or original RAW"})).unwrap();println!("WB fixture evidence {}",output.display());
    }
}
