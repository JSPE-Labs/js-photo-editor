//! Private NR process launch: file-based I/O, parent environment plus explicit overrides.
//! The executable is assigned to its own kill-on-close Job by CreateProcessW itself.
use std::{cmp::Ordering,ffi::OsStr,fs::File,io,path::Path,process::{Command,ExitStatus},time::{Duration,Instant},os::windows::{ffi::OsStrExt,io::{AsRawHandle,FromRawHandle,OwnedHandle,RawHandle},process::ExitStatusExt}};
use windows::{core::{PCWSTR,PWSTR},Win32::{Foundation::{DuplicateHandle,DUPLICATE_SAME_ACCESS,HANDLE,WAIT_OBJECT_0,WAIT_TIMEOUT},Globalization::CompareStringOrdinal,System::{Environment::{GetEnvironmentStringsW,FreeEnvironmentStringsW},JobObjects::*,Threading::*}}};
fn err(e:impl std::fmt::Display)->String{e.to_string()}
unsafe fn own(handle:HANDLE)->OwnedHandle{unsafe{OwnedHandle::from_raw_handle(handle.0)}}
fn handle(value:&OwnedHandle)->HANDLE{HANDLE(value.as_raw_handle())}
fn wide(value:&OsStr)->Result<Vec<u16>,String>{let mut v:Vec<_>=value.encode_wide().collect();if v.contains(&0){return Err("NUL in NR process argument/environment".into())}v.push(0);Ok(v)}
fn quote(value:&OsStr)->Result<Vec<u16>,String>{
    let v=wide(value)?;let mut out=vec![34];let mut slashes=0;
    for &c in &v[..v.len()-1]{if c==92{slashes+=1;continue}if c==34{out.extend(std::iter::repeat_n(92,slashes*2+1));out.push(34);}else{out.extend(std::iter::repeat_n(92,slashes));out.push(c);}slashes=0;}
    out.extend(std::iter::repeat_n(92,slashes*2));out.push(34);Ok(out)
}
fn compare(a:&[u16],b:&[u16])->Ordering{match unsafe{CompareStringOrdinal(a,b,true)}.0{1=>Ordering::Less,2=>Ordering::Equal,3=>Ordering::Greater,_=>a.cmp(b)}}
struct Environment(PWSTR);impl Drop for Environment{fn drop(&mut self){unsafe{let _=FreeEnvironmentStringsW(PCWSTR(self.0.0));}}}
fn environment(command:&Command)->Result<Vec<u16>,String>{
    // Preserve Windows drive-directory pseudo variables as well as Unicode environment values.
    let raw=Environment(unsafe{GetEnvironmentStringsW()});if raw.0.is_null(){return Err(io::Error::last_os_error().to_string())}
    let mut rows:Vec<(Vec<u16>,Vec<u16>)>=Vec::new();let mut position=0usize;
    unsafe{while *raw.0.0.add(position)!=0{
        let start=position;while *raw.0.0.add(position)!=0{position+=1;if position>1_048_576{return Err("NR parent environment exceeds2MiB".into())}}
        let entry=std::slice::from_raw_parts(raw.0.0.add(start),position-start);let offset=usize::from(entry.first()==Some(&61));let split=(offset..entry.len()).find(|&i|entry[i]==61).ok_or("Invalid parent environment entry")?;rows.push((entry[..split].to_vec(),entry[split+1..].to_vec()));position+=1;
    }}
    for(key,value)in command.get_envs(){let k=wide(key)?;let k=&k[..k.len()-1];if k.is_empty()||k.contains(&61){return Err("Invalid NR environment key".into())}rows.retain(|(a,_)|compare(a,k)!=Ordering::Equal);if let Some(value)=value{let v=wide(value)?;rows.push((k.to_vec(),v[..v.len()-1].to_vec()));}}
    rows.sort_by(|(a,_),(b,_)|compare(a,b));let mut out=Vec::new();for(k,v)in rows{out.extend(k);out.push(61);out.extend(v);out.push(0);}out.push(0);if out.len()==1{out.push(0)}Ok(out)
}
struct Attributes{pointer:LPPROC_THREAD_ATTRIBUTE_LIST,_storage:Vec<usize>}
impl Attributes{fn new()->Result<Self,String>{let mut bytes=0;unsafe{let _=InitializeProcThreadAttributeList(None,2,None,&mut bytes);}if bytes==0||bytes>65536{return Err("Invalid NR attribute-list size".into())}let mut storage=vec![0usize;bytes.div_ceil(std::mem::size_of::<usize>())];let pointer=LPPROC_THREAD_ATTRIBUTE_LIST(storage.as_mut_ptr().cast());unsafe{InitializeProcThreadAttributeList(Some(pointer),2,None,&mut bytes).map_err(err)?;}Ok(Self{pointer,_storage:storage})}}
impl Drop for Attributes{fn drop(&mut self){unsafe{DeleteProcThreadAttributeList(self.pointer);}}}
fn duplicate(file:&File)->Result<OwnedHandle,String>{let mut h=HANDLE::default();unsafe{DuplicateHandle(GetCurrentProcess(),HANDLE(file.as_raw_handle()),GetCurrentProcess(),&mut h,0,true,DUPLICATE_SAME_ACCESS).map_err(err)?;Ok(own(h))}}
pub(super) const CONTROL_QUARANTINE_MESSAGE:&str="로컬 실행 정리가 확인되지 않아 새 실행을 중지했습니다. 앱을 다시 시작하세요.";
static CONTROL_LEASE_QUARANTINED:std::sync::atomic::AtomicBool=std::sync::atomic::AtomicBool::new(false);
pub(super) fn control_quarantined()->bool{CONTROL_LEASE_QUARANTINED.load(std::sync::atomic::Ordering::Acquire)}
pub(super) struct ChildLease{process:OwnedHandle,job:OwnedHandle,pid:u32,retained_controls:Vec<File>,controls_confirmed:bool}
impl ChildLease{
    pub fn spawn(command:Command,stdout:File,stderr:File)->Result<Self,String>{Self::spawn_retained(command,stdout,stderr,Vec::new())}
    pub fn spawn_retained(command:Command,stdout:File,stderr:File,retained_controls:Vec<File>)->Result<Self,String>{
        if control_quarantined(){return Err(CONTROL_QUARANTINE_MESSAGE.into())}
        let program=Path::new(command.get_program());if !program.is_absolute()||!program.extension().is_some_and(|x|x.eq_ignore_ascii_case("exe")){return Err("NR launcher requires an absolute .exe path".into())}
        let executable=wide(command.get_program())?;let mut line=quote(command.get_program())?;for arg in command.get_args(){line.push(32);line.extend(quote(arg)?);}line.push(0);if line.len()>32767{return Err("NR command line exceeds Windows limit".into())}
        let env=environment(&command)?;let cwd=command.get_current_dir().map(|p|wide(p.as_os_str())).transpose()?;
        let input=File::open("NUL").map_err(err)?;let input=duplicate(&input)?;let output=duplicate(&stdout)?;let error=duplicate(&stderr)?;
        let job=unsafe{own(CreateJobObjectW(None,PCWSTR::null()).map_err(err)?)};let mut limits=JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();limits.BasicLimitInformation.LimitFlags=JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        unsafe{SetInformationJobObject(handle(&job),JobObjectExtendedLimitInformation,(&limits as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),std::mem::size_of_val(&limits)as u32).map_err(err)?;}
        let jobs=[handle(&job)];let inherited=[handle(&input),handle(&output),handle(&error)];let attrs=Attributes::new()?;
        unsafe{UpdateProcThreadAttribute(attrs.pointer,0,PROC_THREAD_ATTRIBUTE_JOB_LIST as usize,Some(jobs.as_ptr().cast()),std::mem::size_of_val(&jobs),None,None).map_err(err)?;UpdateProcThreadAttribute(attrs.pointer,0,PROC_THREAD_ATTRIBUTE_HANDLE_LIST as usize,Some(inherited.as_ptr().cast()),std::mem::size_of_val(&inherited),None,None).map_err(err)?;}
        let mut startup=STARTUPINFOEXW::default();startup.StartupInfo.cb=std::mem::size_of::<STARTUPINFOEXW>()as u32;startup.StartupInfo.dwFlags=STARTF_USESTDHANDLES;startup.StartupInfo.hStdInput=inherited[0];startup.StartupInfo.hStdOutput=inherited[1];startup.StartupInfo.hStdError=inherited[2];startup.lpAttributeList=attrs.pointer;let mut info=PROCESS_INFORMATION::default();
        unsafe{CreateProcessW(PCWSTR(executable.as_ptr()),Some(PWSTR(line.as_mut_ptr())),None,None,true,CREATE_NO_WINDOW|CREATE_UNICODE_ENVIRONMENT|EXTENDED_STARTUPINFO_PRESENT,Some(env.as_ptr().cast()),cwd.as_ref().map(|x|PCWSTR(x.as_ptr())).unwrap_or(PCWSTR::null()),&startup.StartupInfo,&mut info).map_err(err)?;let process=own(info.hProcess);let thread=own(info.hThread);drop(thread);Ok(Self{process,job,pid:info.dwProcessId,retained_controls,controls_confirmed:false})}
    }
    #[cfg(test)]
    pub fn test_job_member(&self,pid:u32)->Result<(bool,u32),String>{
        let process=unsafe{own(OpenProcess(PROCESS_ACCESS_RIGHTS(0x00101400),false,pid).map_err(err)?)};let mut member=windows::core::BOOL::default();unsafe{IsProcessInJob(handle(&process),Some(handle(&self.job)),&mut member).map_err(err)?;}Ok((member.as_bool(),self.active().map_err(err)?))
    }
    #[cfg(test)]
    pub fn spawn_silent(command:Command)->Result<Self,String>{Self::spawn(command,File::options().write(true).open("NUL").map_err(err)?,File::options().write(true).open("NUL").map_err(err)?)}
    // Caller must establish the mode-specific borrower terminal before this root-kernel check.
    pub fn confirm_control_borrowers(&mut self)->Result<(),String>{
        if unsafe{WaitForSingleObject(handle(&self.process),0)}!=WAIT_OBJECT_0{return Err("LOCAL control owner is not terminated".into())}
        self.exit().map_err(err)?;self.controls_confirmed=true;Ok(())
    }
    pub fn id(&self)->u32{self.pid}
    pub fn try_wait(&mut self)->io::Result<Option<ExitStatus>>{match unsafe{WaitForSingleObject(handle(&self.process),0)}{WAIT_OBJECT_0=>{let status=self.exit()?;self.finish_tree()?;Ok(Some(status))},WAIT_TIMEOUT=>Ok(None),_=>Err(io::Error::last_os_error())}}
    fn exit(&self)->io::Result<ExitStatus>{let mut code=0;unsafe{GetExitCodeProcess(handle(&self.process),&mut code).map_err(io::Error::other)?;}Ok(ExitStatus::from_raw(code))}
    pub fn wait(&mut self)->io::Result<ExitStatus>{if unsafe{WaitForSingleObject(handle(&self.process),u32::MAX)}!=WAIT_OBJECT_0{return Err(io::Error::last_os_error())}let status=self.exit()?;self.finish_tree()?;Ok(status)}
    fn active(&self)->io::Result<u32>{let mut info=JOBOBJECT_BASIC_ACCOUNTING_INFORMATION::default();unsafe{QueryInformationJobObject(Some(handle(&self.job)),JobObjectBasicAccountingInformation,(&mut info as *mut JOBOBJECT_BASIC_ACCOUNTING_INFORMATION).cast(),std::mem::size_of_val(&info)as u32,None).map_err(io::Error::other)?;}Ok(info.ActiveProcesses)}
    fn finish_tree(&self)->io::Result<()>{if self.active()?==0{return Ok(())}unsafe{TerminateJobObject(handle(&self.job),1).map_err(io::Error::other)?;}let started=Instant::now();while self.active()?!=0{if started.elapsed()>Duration::from_secs(5){return Err(io::Error::new(io::ErrorKind::TimedOut,"NR descendant cleanup not confirmed"))}std::thread::sleep(Duration::from_millis(10));}Ok(())}
    pub fn kill(&mut self)->io::Result<()>{unsafe{TerminateJobObject(handle(&self.job),1).map_err(io::Error::other)}}
}
impl AsRawHandle for ChildLease{fn as_raw_handle(&self)->RawHandle{self.process.as_raw_handle()}}
impl Drop for ChildLease{fn drop(&mut self){
    if !matches!(self.try_wait(),Ok(Some(_))){let _=self.kill();let _=self.wait();}
    if self.retained_controls.is_empty(){return}
    if !self.controls_confirmed{
        // Unknown teardown must not release a borrower's controls. No polling thread/retry budget.
        CONTROL_LEASE_QUARANTINED.store(true,std::sync::atomic::Ordering::Release);
        std::mem::forget(std::mem::take(&mut self.retained_controls));
    }
}}

#[cfg(test)]
mod tests{
    use super::*;use std::{ffi::OsString,fs,os::windows::ffi::OsStringExt,time::{Duration,Instant}};
    use crate::native_nr::{digest,now,write_json};
    fn directory()->std::path::PathBuf{let root=std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../.cache/local-nr-native-tests").join(format!("한글 공백-{}",now()));fs::create_dir_all(&root).unwrap();root.canonicalize().unwrap()}
    #[test]
    fn file_launch_preserves_unicode_argv_env_cwd_and_stdio(){
        let dir=directory();let source=std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../diagnostics/owned-child-probe.rs");let program=dir.join("probe.exe");
        let compiler=std::env::var_os("RUSTC").unwrap_or_else(||"rustc.exe".into());let output=Command::new(compiler).args(["--edition=2021","-C","codegen-units=1"]).arg(&source).arg("-o").arg(&program).output().unwrap();assert!(output.status.success(),"{}",String::from_utf8_lossy(&output.stderr));
        let args:Vec<OsString>=vec!["".into(),"plain".into(),"한글 공백".into(),"quote\"inside".into(),r"C:\path with spaces\".into(),r#"slashes\\before\"quote"#.into()];let marker=OsString::from("값 \"q\" \\");let mut command=Command::new(&program);command.args(&args).current_dir(&dir).env("jspe_child_probe_marker",&marker).env_remove("PATH");
        let stdout=dir.join("stdout.txt");let stderr=dir.join("stderr.txt");let mut child=ChildLease::spawn(command,File::create(&stdout).unwrap(),File::create(&stderr).unwrap()).unwrap();let until=Instant::now();let status=loop{if let Some(status)=child.try_wait().unwrap(){break status}assert!(until.elapsed()<Duration::from_secs(10));std::thread::sleep(Duration::from_millis(10));};assert!(status.success());drop(child);
        let text=fs::read_to_string(&stdout).unwrap();let expected=|s:&OsStr|s.encode_wide().map(|v|format!("{v:04x}")).collect::<Vec<_>>().join(",");let observed:Vec<_>=text.lines().filter_map(|s|s.strip_prefix("ARG:")).collect();assert_eq!(observed,args.iter().map(|s|expected(s)).collect::<Vec<_>>());assert!(text.lines().any(|s|s==format!("ENV:{}",expected(&marker))));assert!(text.lines().any(|s|s=="PATH:false"));assert!(text.lines().any(|s|s=="STDIN:0"));let cwd=text.lines().find_map(|s|s.strip_prefix("CWD:")).unwrap();let units=cwd.split(',').map(|s|u16::from_str_radix(s,16).unwrap()).collect::<Vec<_>>();assert_eq!(std::path::PathBuf::from(OsString::from_wide(&units)).canonicalize().unwrap(),dir);assert!(fs::read_to_string(&stderr).unwrap().contains("STDERR:owned-probe"));
        write_json(&dir.join("launch-result.json"),&serde_json::json!({"argvCases":args.len(),"unicodeEnvPreserved":true,"pathRemoved":true,"cwdPreserved":true,"stdinEOF":true,"stdoutStderrFiles":true,"probeSourceSHA256":digest(&source).unwrap(),"scope":"Actual Win32 process and Rust probe, no engine/model"})).unwrap();println!("Launch evidence {}",dir.display());
    }
    #[test]
    fn repeated_creation_failure_and_nul_reject_keep_warmed_handles_flat(){
        // The counter covers the entire process, including unrelated tests'
        // files, jobs and worker threads. Measure in a dedicated test process.
        const PROBE: &str = "JSPE_OWN_HANDLE_PROBE";
        if std::env::var_os(PROBE).is_none() {
            let output = Command::new(std::env::current_exe().unwrap())
                .args(["--exact", "native_nr::process::tests::repeated_creation_failure_and_nul_reject_keep_warmed_handles_flat",
                       "--test-threads=1", "--nocapture"])
                .env(PROBE, "1")
                .output().unwrap();
            let stdout = String::from_utf8_lossy(&output.stdout);
            assert!(output.status.success() && stdout.contains("Failure cleanup evidence"),
                    "{stdout}{}", String::from_utf8_lossy(&output.stderr));
            return;
        }
        use windows::Win32::System::Threading::GetProcessHandleCount;
        let dir=directory();let count=||{let mut value=0;unsafe{GetProcessHandleCount(GetCurrentProcess(),&mut value).unwrap();}value};let initial=count();assert!(ChildLease::spawn_silent(Command::new(dir.join("does-not-exist.exe"))).is_err());let before=count();let mut samples=vec![before];
        for _ in 0..8{let c=Command::new(dir.join("does-not-exist.exe"));assert!(ChildLease::spawn_silent(c).is_err());samples.push(count());}println!("Creation failure handle samples {:?}",samples);
        let program=std::path::PathBuf::from(std::env::var_os("SystemRoot").unwrap()).join("System32/WindowsPowerShell/v1.0/powershell.exe");let mut command=Command::new(program);command.arg(OsString::from_wide(&[65,0,66]));assert!(ChildLease::spawn_silent(command).is_err());let after=count();assert!(after<=before+2,"Handle count grew {before}->{after}");write_json(&dir.join("failure-result.json"),&serde_json::json!({"creationFailures":8,"nulReject":true,"initialHandles":initial,"firstCallHandles":before,"handlesBefore":before,"handlesAfter":after,"samples":samples,"scope":"No successful child creation; all temporary private handles closed"})).unwrap();println!("Failure cleanup evidence {}",dir.display());
    }
}
