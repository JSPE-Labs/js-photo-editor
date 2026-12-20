fn main() {
    println!("cargo:rerun-if-changed=../frontend");
    println!("cargo:rerun-if-changed=tauri.conf.json");
    println!("cargo:rerun-if-changed=icons/js-photo-editor-final.ico");
    println!("cargo:rerun-if-changed=icons/js-photo-editor-final.png");
    println!("cargo:rerun-if-changed=icons/js-photo-editor-final.icns");
    tauri_build::build()
}
