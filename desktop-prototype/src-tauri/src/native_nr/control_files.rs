//! Small LOCAL control files are hashed through the same read handles retained by ChildLease.
use std::{fs::{File,OpenOptions},io::Read,path::Path};
use sha2::{Digest,Sha256};

#[cfg(windows)]
fn local_path(path:&Path)->Result<(),String>{
    use std::os::windows::fs::MetadataExt;
    let text=path.to_string_lossy();
    if !path.is_absolute()||text.starts_with("\\\\")||text.starts_with("//")||text.contains("://"){return Err("LOCAL control path must be an absolute local path".into())}
    for part in path.ancestors(){
        let meta=std::fs::symlink_metadata(part).map_err(|e|format!("LOCAL control metadata: {e}"))?;
        if meta.file_attributes()&0x400!=0{return Err("LOCAL control reparse path is unsupported".into())}
    }
    Ok(())
}

#[cfg(windows)]
pub(super) fn pin(path:&Path,expected:&str)->Result<File,String>{
    use std::os::windows::fs::OpenOptionsExt;
    local_path(path)?;
    // Deny write/delete sharing for the entire adapter/manifest borrower lifetime.
    let mut file=OpenOptions::new().read(true).share_mode(1).open(path).map_err(|e|format!("LOCAL control read lease: {e}"))?;
    let meta=file.metadata().map_err(|e|e.to_string())?;
    if !meta.is_file()||meta.len()>2*1024*1024{return Err("LOCAL control file size/type differs".into())}
    local_path(path)?;
    let mut hash=Sha256::new();let mut bytes=[0u8;65536];
    loop{let n=file.read(&mut bytes).map_err(|e|e.to_string())?;if n==0{break}hash.update(&bytes[..n]);}
    if format!("{:x}",hash.finalize())!=expected{return Err("LOCAL control lease hash differs".into())}
    Ok(file)
}

#[cfg(not(windows))]
pub(super) fn pin(_: &Path,_:&str)->Result<File,String>{Err("LOCAL control leases are supported only on qualified Windows paths".into())}
