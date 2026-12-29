use serde_json::{json, Value};
use std::{
    collections::HashSet,
    fs::{self, File, OpenOptions},
    io::{self, Read},
    path::{Component, Path, PathBuf},
    sync::Mutex,
    time::UNIX_EPOCH,
};

const MAX_FILES: usize = 10000;
const MAX_COMPONENTS: usize = 16;
const MAX_BYTES: u64 = 256 * 1024 * 1024;
const RAW: &[&str] = &[
    "arw", "cr2", "cr3", "nef", "raf", "orf", "rw2", "dng", "nrw", "pef", "srw", "raw", "3fr",
    "fff", "iiq", "rwl", "kdc", "mos",
];
const IMAGE: &[&str] = &[
    "jpg", "jpeg", "png", "webp", "heic", "heif", "bmp", "gif", "avif", "tif", "tiff",
];

fn photo(path: &Path) -> Option<bool> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    if RAW.contains(&ext.as_str()) {
        Some(true)
    } else {
        IMAGE.contains(&ext.as_str()).then_some(false)
    }
}

fn invalid() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidInput, "허용되지 않은 경로입니다.")
}

fn root(path: &Path) -> io::Result<PathBuf> {
    if !path.is_absolute() || path.components().any(|c| c == Component::ParentDir) || !path.is_dir()
    {
        return Err(invalid());
    }
    path.canonicalize()
}

fn parts(relative: &str) -> io::Result<Vec<&str>> {
    let names: Vec<_> = relative.split(['/', '\\']).collect();
    if names.len() > MAX_COMPONENTS
        || names.iter().any(|name| {
            let stem = name
                .split('.')
                .next()
                .unwrap()
                .trim_end()
                .to_ascii_uppercase();
            name.is_empty()
                || name.ends_with(['.', ' '])
                || name.contains([':', '<', '>', '"', '|', '?', '*'])
                || name.chars().any(char::is_control)
                || matches!(stem.as_str(), "CON" | "AUX" | "PRN" | "NUL")
                || (stem.len() == 4
                    && (stem.starts_with("COM") || stem.starts_with("LPT"))
                    && stem.ends_with(char::is_numeric))
        })
    {
        return Err(invalid());
    }
    Ok(names)
}

fn linked(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return true;
        } // Includes junctions.
    }
    meta.file_type().is_symlink()
}

fn source(base: &Path, relative: &str) -> io::Result<PathBuf> {
    let mut path = base.to_owned();
    for name in parts(relative)? {
        path.push(name);
        if linked(&path.symlink_metadata()?) {
            return Err(invalid());
        }
    }
    if photo(&path).is_none() || !path.is_file() || !path.canonicalize()?.starts_with(base) {
        return Err(invalid());
    }
    Ok(path)
}

fn modified(meta: &fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_millis() as u64)
}

// Convert UTC days since 1970 to the Gregorian calendar (civil_from_days).
fn day(ms: u64) -> String {
    let z = ms / 86_400_000 + 719468;
    let era = z / 146097;
    let doe = z % 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + u64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}")
}

fn camera_dirs(base: &Path) -> Vec<PathBuf> {
    ["DCIM", "PRIVATE/M4ROOT"]
        .iter()
        .filter_map(|dir| {
            let mut p = base.to_owned();
            for name in dir.split('/') {
                p.push(name);
                let meta = p.symlink_metadata().ok()?;
                if linked(&meta) || !meta.is_dir() {
                    return None;
                }
            }
            Some(p)
        })
        .collect()
}

fn scan(base: &Path) -> io::Result<Vec<Value>> {
    let mut paths = camera_dirs(base);
    if paths.is_empty() {
        paths.push(base.to_owned());
    }
    let mut stack: Vec<_> = paths.into_iter().rev().map(|p| (p, 0)).collect();
    let mut found = Vec::new();
    let mut budget = 50000;
    while let Some((dir, depth)) = stack.pop() {
        let entries = match fs::read_dir(dir) {
            Ok(v) => v,
            Err(_) if depth > 0 => continue,
            Err(e) => return Err(e),
        };
        for entry in entries.flatten() {
            if budget == 0 || found.len() >= MAX_FILES {
                return Ok(found);
            }
            budget -= 1;
            let path = entry.path();
            let Ok(meta) = path.symlink_metadata() else {
                continue;
            };
            if linked(&meta) {
                continue;
            }
            if meta.is_dir() && depth < 10 {
                stack.push((path, depth + 1));
                continue;
            }
            let Some(raw) = photo(&path) else { continue };
            if !meta.is_file() {
                continue;
            }
            let rel = path.strip_prefix(base).map_err(|_| invalid())?;
            let Some(name) = rel.to_str() else { continue };
            if parts(name).is_err() {
                continue;
            }
            found.push(json!({"relativePath":name.replace('\\',"/"), "filename":entry.file_name().to_string_lossy(),
                "folder":rel.parent().unwrap().to_string_lossy().replace('\\',"/"), "size":meta.len(),
                "modifiedMs":modified(&meta), "isRaw":raw}));
        }
    }
    Ok(found)
}

fn check_size(bytes: u64) -> io::Result<()> {
    if bytes > MAX_BYTES {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "256 MiB 제한을 초과했습니다.",
        ));
    }
    Ok(())
}

fn copy_one(
    base: &Path,
    relative: &str,
    dest: &Path,
    sub: &str,
    date: bool,
    skip: bool,
) -> io::Result<Option<PathBuf>> {
    let path = source(base, relative)?;
    let input = File::open(&path)?;
    let meta = input.metadata()?;
    check_size(meta.len())?;
    let mut folder = dest.to_owned();
    let stamp = day(modified(&meta));
    let mut names = if sub.is_empty() { vec![] } else { parts(sub)? };
    if date {
        names.push(&stamp);
    }
    // Catalog reads use a path relative to dest, including the date and filename.
    if names.len() + 1 > MAX_COMPONENTS {
        return Err(invalid());
    }
    for name in names {
        folder.push(name);
        match fs::create_dir(&folder) {
            Err(e) if e.kind() != io::ErrorKind::AlreadyExists => return Err(e),
            _ => {}
        }
        let info = folder.symlink_metadata()?;
        if linked(&info) || !info.is_dir() || !folder.canonicalize()?.starts_with(dest) {
            return Err(invalid());
        }
    }
    let mut target = folder.join(path.file_name().unwrap());
    for n in 1..=10000 {
        match OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)
        {
            Ok(mut out) => {
                let result = io::copy(&mut input.take(meta.len() + 1), &mut out).and_then(|bytes| {
                    if bytes != meta.len() {
                        return Err(io::Error::other("복사 중 크기가 변경되었습니다."));
                    }
                    out.sync_all()
                });
                drop(out);
                if let Err(e) = result {
                    let _ = fs::remove_file(&target);
                    return Err(e);
                }
                return Ok(Some(target));
            }
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {
                let old = target.symlink_metadata()?;
                if linked(&old) || !old.is_file() {
                    return Err(invalid());
                }
                if skip && old.len() == meta.len() {
                    return Ok(None);
                }
                target = folder.join(format!(
                    "{} ({n}).{}",
                    path.file_stem().unwrap().to_string_lossy(),
                    path.extension().unwrap().to_string_lossy()
                ));
            }
            Err(e) => return Err(e),
        }
    }
    Err(invalid())
}

// Only a picked folder may receive writes. Device enumeration and --open-folder
// startup roots grant read-only access.
#[derive(Default)]
pub struct Access {
    picked: Mutex<HashSet<PathBuf>>,
    cards: Mutex<HashSet<PathBuf>>,
    startup_read_only: Mutex<HashSet<PathBuf>>,
}

impl Access {
    pub fn register_startup_read_only(&self, path: &Path) -> io::Result<PathBuf> {
        let canonical = root(path)?;
        self.startup_read_only
            .lock()
            .unwrap()
            .insert(canonical.clone());
        Ok(canonical)
    }

    pub(crate) fn allowed(&self, path: &str, write: bool) -> Result<PathBuf, String> {
        let p = root(Path::new(path)).map_err(|e| e.to_string())?;
        if self.picked.lock().unwrap().contains(&p)
            || (!write
                && (self.cards.lock().unwrap().contains(&p)
                    || self.startup_read_only.lock().unwrap().contains(&p)))
        {
            Ok(p)
        } else {
            Err("폴더를 다시 선택하세요.".into())
        }
    }
}

#[cfg(windows)]
fn drives() -> Vec<Value> {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetDriveTypeW(root: *const u16) -> u32;
        fn GetVolumeInformationW(
            root: *const u16,
            label: *mut u16,
            size: u32,
            serial: *mut u32,
            max: *mut u32,
            flags: *mut u32,
            fs: *mut u16,
            len: u32,
        ) -> i32;
    }
    use std::ptr::null_mut;
    let mut cards = Vec::new();
    for letter in b'A'..=b'Z' {
        let name = format!("{}:\\", letter as char);
        let wide: Vec<_> = name.encode_utf16().chain([0]).collect();
        let removable = unsafe { GetDriveTypeW(wide.as_ptr()) == 2 };
        if !removable {
            continue;
        }
        let mut label = [0u16; 261];
        if unsafe {
            GetVolumeInformationW(
                wide.as_ptr(),
                label.as_mut_ptr(),
                261,
                null_mut(),
                null_mut(),
                null_mut(),
                null_mut(),
                0,
            )
        } == 0
        {
            continue;
        }
        let label =
            String::from_utf16_lossy(&label[..label.iter().position(|c| *c == 0).unwrap_or(261)]);
        cards.push(json!({"root":name,"label":label,"hasDcim":!camera_dirs(Path::new(&name)).is_empty(),"removable":removable}));
    }
    cards
}

#[cfg(windows)]
fn pick() -> Option<String> {
    use std::ptr::{null, null_mut};
    #[repr(C)]
    struct BrowseInfo {
        owner: usize,
        root: *const u8,
        display: *mut u16,
        title: *const u16,
        flags: u32,
        callback: usize,
        param: isize,
        image: i32,
    }
    #[link(name = "shell32")]
    extern "system" {
        fn SHBrowseForFolderW(info: *mut BrowseInfo) -> *mut u8;
        fn SHGetPathFromIDListW(id: *const u8, path: *mut u16) -> i32;
    }
    #[link(name = "ole32")]
    extern "system" {
        fn CoInitializeEx(reserved: *mut u8, flags: u32) -> i32;
        fn CoUninitialize();
        fn CoTaskMemFree(ptr: *mut u8);
    }
    let mut path = [0u16; 260];
    let mut display = [0u16; 260];
    let title: Vec<_> = "JS Photo Editor · 폴더 선택\0".encode_utf16().collect();
    let mut info = BrowseInfo {
        owner: 0,
        root: null(),
        display: display.as_mut_ptr(),
        title: title.as_ptr(),
        flags: 0x51,
        callback: 0,
        param: 0,
        image: 0,
    };
    unsafe {
        if CoInitializeEx(null_mut(), 2) < 0 {
            return None;
        }
        let id = SHBrowseForFolderW(&mut info);
        let ok = !id.is_null() && SHGetPathFromIDListW(id, path.as_mut_ptr()) != 0;
        CoTaskMemFree(id);
        CoUninitialize();
        ok.then(|| {
            String::from_utf16_lossy(&path[..path.iter().position(|c| *c == 0).unwrap_or(260)])
        })
    }
}

#[tauri::command]
pub async fn desktop_pick_folder(
    access: tauri::State<'_, Access>,
) -> Result<Option<String>, String> {
    #[cfg(windows)]
    let result = std::thread::spawn(pick)
        .join()
        .map_err(|_| "폴더 선택 실패")?;
    #[cfg(not(windows))]
    let result: Option<String> = None;
    if let Some(ref name) = result {
        access
            .picked
            .lock()
            .unwrap()
            .insert(root(Path::new(name)).map_err(|e| e.to_string())?);
    }
    Ok(result)
}

#[tauri::command]
pub async fn desktop_list_sd_cards(access: tauri::State<'_, Access>) -> Result<Vec<Value>, String> {
    #[cfg(windows)]
    let cards = drives();
    #[cfg(not(windows))]
    let cards: Vec<Value> = vec![];
    *access.cards.lock().unwrap() = cards
        .iter()
        .filter_map(|c| root(Path::new(c["root"].as_str()?)).ok())
        .collect();
    Ok(cards)
}

#[tauri::command]
pub async fn desktop_scan_sd_card(
    root: String,
    access: tauri::State<'_, Access>,
) -> Result<Vec<Value>, String> {
    scan(&access.allowed(&root, false)?).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn desktop_read_sd_file(
    root: String,
    relative_path: String,
    access: tauri::State<'_, Access>,
) -> Result<tauri::ipc::Response, String> {
    let path = source(&access.allowed(&root, false)?, &relative_path).map_err(|e| e.to_string())?;
    let mut bytes = Vec::new();
    File::open(path)
        .and_then(|file| file.take(MAX_BYTES + 1).read_to_end(&mut bytes))
        .map_err(|e| e.to_string())?;
    check_size(bytes.len() as u64).map_err(|e| e.to_string())?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
pub async fn desktop_import_sd_files(
    source_root: String,
    files: Vec<String>,
    destination_dir: String,
    subfolder: Option<String>,
    organize_by_date: bool,
    skip_duplicates: bool,
    access: tauri::State<'_, Access>,
) -> Result<Value, String> {
    let base = access.allowed(&source_root, false)?;
    let dest = access.allowed(&destination_dir, true)?;
    if files.len() > MAX_FILES || dest.starts_with(&base) {
        return Err("원본 밖의 대상 폴더를 선택하세요.".into());
    }
    let mut paths = Vec::new();
    let mut skipped = 0;
    let mut failed = 0;
    for relative in files {
        match copy_one(
            &base,
            &relative,
            &dest,
            subfolder.as_deref().unwrap_or(""),
            organize_by_date,
            skip_duplicates,
        ) {
            Ok(Some(p)) => paths.push(p),
            Ok(None) => skipped += 1,
            Err(_) => failed += 1,
        }
    }
    Ok(json!({"copied":paths.len(),"skipped":skipped,"failed":failed,"importedPaths":paths}))
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Fixture(PathBuf);
    impl Drop for Fixture {
        fn drop(&mut self) {
            fs::remove_dir_all(&self.0).unwrap();
        }
    }
    fn fixture() -> Fixture {
        let path = std::env::temp_dir().join(format!(
            "jspe-sd-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        fs::create_dir(&path).unwrap();
        fs::create_dir_all(path.join("card/DCIM/100")).unwrap();
        fs::create_dir(path.join("out")).unwrap();
        fs::write(path.join("card/DCIM/100/A.ARW"), b"photo").unwrap();
        fs::write(path.join("card/DCIM/100/notes.txt"), b"ignore").unwrap();
        fs::write(path.join("card/other.jpg"), b"ignore").unwrap();
        Fixture(path.canonicalize().unwrap())
    }
    #[test]
    fn dcim_scan() {
        let f = fixture();
        let rows = scan(&f.0.join("card")).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["relativePath"], "DCIM/100/A.ARW");
        assert_eq!(rows[0]["size"], 5);
        assert_eq!(rows[0]["isRaw"], true);
    }
    #[test]
    fn dated_copy() {
        let f = fixture();
        let card = f.0.join("card");
        let original = card.join("DCIM/100/A.ARW");
        let out = f.0.join("out");
        let stamp = day(modified(&original.metadata().unwrap()));
        assert_eq!(day(1709164800000), "2024-02-29");
        let target = copy_one(&card, "DCIM/100/A.ARW", &out, "trip", true, true)
            .unwrap()
            .unwrap();
        assert_eq!(target, out.join("trip").join(stamp).join("A.ARW"));
        assert_eq!(fs::read(target).unwrap(), fs::read(original).unwrap());
    }
    #[test]
    fn copy_depth_includes_date_and_filename_before_creating_folders() {
        let f = fixture();
        let card = f.0.join("card");
        let out = f.0.join("out");
        let copy = |depth, date| {
            let sub = vec!["a"; depth].join("/");
            copy_one(&card, "DCIM/100/A.ARW", &out, &sub, date, true)
        };
        for (depth, date) in [(15, true), (16, false), (16, true)] {
            assert!(copy(depth, date).is_err());
            assert!(copy(depth, date).is_err(), "retry must not skip a duplicate");
            assert_eq!(fs::read_dir(&out).unwrap().count(), 0);
        }
        for (depth, date) in [(14, true), (15, false)] {
            let target = copy(depth, date).unwrap().unwrap();
            let relative = target.strip_prefix(&out).unwrap().to_str().unwrap();
            assert_eq!(parts(relative).unwrap().len(), 16);
            assert_eq!(fs::read(source(&out, relative).unwrap()).unwrap(), b"photo");
        }
    }
    #[test]
    fn oversized_import_never_creates_a_duplicate() {
        let f = fixture();
        let card = f.0.join("card");
        let out = f.0.join("out");
        let limit = 256 * 1024 * 1024;
        assert!(check_size(limit).is_ok());
        File::create(card.join("large.ARW"))
            .unwrap()
            .set_len(limit + 1)
            .unwrap();
        for _ in 0..2 {
            assert!(copy_one(&card, "large.ARW", &out, "trip", true, true).is_err());
            assert_eq!(fs::read_dir(&out).unwrap().count(), 0);
        }
    }
    #[test]
    fn duplicate_skip_and_rename() {
        let f = fixture();
        let out = f.0.join("out");
        let run =
            |skip| copy_one(&f.0.join("card"), "DCIM/100/A.ARW", &out, "", false, skip).unwrap();
        let p = run(true).unwrap();
        assert!(run(true).is_none());
        fs::write(&p, b"preserve").unwrap();
        let renamed = run(true).unwrap();
        assert_ne!(renamed, p);
        assert_ne!(run(false).unwrap(), renamed);
        assert_eq!(fs::read(p).unwrap(), b"preserve");
    }
    #[test]
    fn traversal() {
        let f = fixture();
        let card = f.0.join("card");
        for bad in [
            "../card/other.jpg",
            "..\\other.jpg",
            "C:\\other.jpg",
            "/other.jpg",
            "DCIM/../other.jpg",
            "aux.jpg",
            "evil:stream.jpg",
        ] {
            assert!(source(&card, bad).is_err());
            assert!(copy_one(&card, "DCIM/100/A.ARW", &f.0.join("out"), bad, false, true).is_err());
        }
        let traversal = format!(r"{}\..\card", card.display());
        assert!(root(Path::new(&traversal)).is_err());
        assert_eq!(fs::read_dir(f.0.join("out")).unwrap().count(), 0);
    }
    #[test]
    fn startup_folder_is_read_only() {
        let f = fixture();
        let card = f.0.join("card");
        let access = Access::default();
        let canonical = access.register_startup_read_only(&card).unwrap();
        let card_str = canonical.to_str().unwrap();
        assert_eq!(access.allowed(card_str, false).unwrap(), canonical);
        assert!(access.allowed(card_str, true).is_err());
    }
}
