#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod ai_delivery;
mod window_controls;
mod window_state;
mod native_tools;
mod native_nr;
mod host_diagnostics;
mod display_info;
mod gpu_probe;
mod web_host_check;
mod sd_card;

use include_dir::{include_dir, Dir};
use serde_json::{json, Value};
use std::{
    fs, io,
    path::{Path, PathBuf},
};
use tauri::{
    http::{Request, Response},
    Manager, WebviewUrl, WebviewWindowBuilder,
};

static FRONTEND: Dir<'_> = include_dir!("$CARGO_MANIFEST_DIR/../frontend");

fn response(status: u16, mime: &str, body: Vec<u8>) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header("Content-Type", mime)
        .header("Cross-Origin-Opener-Policy", "same-origin")
        .header("Cross-Origin-Embedder-Policy", "require-corp")
        .header("Cross-Origin-Resource-Policy", "same-origin")
        .header("Cache-Control", "no-store")
        .body(body)
        .unwrap()
}

fn serve(request: Request<Vec<u8>>, data_dir: &PathBuf, self_test: bool, gpu_probe_enabled: bool) -> Response<Vec<u8>> {
    if request.uri().path().starts_with("/native-nr/"){return native_nr::serve(&request,data_dir);}
    let uri = request.uri();
    if uri.query().is_some() {
        return response(404, "text/plain", b"Unknown route".to_vec());
    }
    let route = uri.path();
    if let Some(reply)=web_host_check::serve(&request,data_dir,web_host_check::enabled()){return reply;}
    if gpu_probe::asset(route)&&!gpu_probe_enabled{return response(404,"text/plain",b"Unknown route".to_vec());}
    if route=="/__desktop-gpu-probe/result"{return gpu_probe::collect(&request,data_dir);}
    if route == "/__desktop-test-result" && self_test && request.method() == "POST" {
        if request.body().len() > 1024 * 1024 {
            return response(413, "text/plain", vec![]);
        }
        let parsed: Result<Value, _> = serde_json::from_slice(request.body());
        return match parsed {
            Ok(value) => match fs::write(
                data_dir.join("desktop-check.json"),
                serde_json::to_vec_pretty(&value).unwrap(),
            ) {
                Ok(_) => response(200, "text/plain", b"saved".to_vec()),
                Err(_) => response(500, "text/plain", b"Unable to save diagnostics".to_vec()),
            },
            Err(_) => response(400, "text/plain", b"Invalid diagnostics".to_vec()),
        };
    }
    let head = request.method() == tauri::http::Method::HEAD;
    if !head && request.method() != "GET" {
        return response(405, "text/plain", vec![]);
    }
    static INPUTS: std::sync::LazyLock<Value> = std::sync::LazyLock::new(|| {
        serde_json::from_slice(FRONTEND.get_file("local-inputs.json").unwrap().contents()).unwrap()
    });
    let inputs = &*INPUTS;
    if route.starts_with("/ai-models/") || route.starts_with("/vendor/onnxruntime-web/asyncify-wasm-parts/") {
        return ai_delivery::serve(route, head, &inputs["aiParts"]);
    }
    if let Some(entry) = inputs["routes"].get(route) {
        let path = entry["path"].as_str().unwrap_or("");
        let meta = match fs::metadata(path) {
            Ok(meta) if meta.is_file() => meta,
            _ => return response(404, "text/plain", Vec::new()),
        };
        let size = meta.len();
        let mtime_ns = meta.modified().ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_nanos());
        let body = if head {
            Vec::new()
        } else {
            match fs::read(path) {
                Ok(bytes) => bytes,
                Err(_) => return response(404, "text/plain", b"Local original unavailable".to_vec()),
            }
        };
        let mut reply = response(200, entry["mime"].as_str().unwrap(), body);
        let headers = reply.headers_mut();
        if head {
            headers.insert("Content-Length", size.into());
        }
        headers.insert("X-JSPE-File-Size", size.into());
        if let Some(ns) = mtime_ns {
            headers.insert("X-JSPE-File-Mtime", ns.to_string().parse().unwrap());
        }
        headers.insert("Access-Control-Expose-Headers", tauri::http::HeaderValue::from_static(
            "X-JSPE-File-Size, X-JSPE-File-Mtime, Content-Length",
        ));
        return reply;
    }
    if head {
        return response(405, "text/plain", Vec::new());
    }
    if route == "/updates" {
        return response(204, "text/event-stream", vec![]);
    }
    if route == "/web-nr/default-model.json" || route == "/web-nr/selected-modes.jspe-mixed" {
        let model_path = std::env::var_os("JSPE_WEB_NR_MODEL")
            .map(std::path::PathBuf::from)
            .filter(|p| p.is_file())
            .or_else(|| {
                let exe = std::env::current_exe().ok()?;
                exe.parent()?
                    .ancestors()
                    .take(2)
                    .map(|dir| dir.join("models").join("selected-modes.jspe-mixed"))
                    .find(|path| path.is_file())
            });
        if route == "/web-nr/default-model.json" {
            let body = match &model_path {
                Some(_) => json!({"available":true,"url":"/web-nr/selected-modes.jspe-mixed","name":"selected-modes.jspe-mixed"}),
                None => json!({"available":false}),
            };
            return response(200, "application/json", serde_json::to_vec(&body).unwrap());
        }
        return match model_path.and_then(|p| fs::read(p).ok()) {
            Some(bytes) => response(200, "application/octet-stream", bytes),
            None => response(404, "text/plain", b"Web NR model unavailable".to_vec()),
        };
    }
    if route == "/originals/manifest.json" {
        let catalog: Vec<Value> =
            serde_json::from_slice(FRONTEND.get_file("photo-catalog.json").unwrap().contents())
                .unwrap();
        let list: Vec<Value> = catalog
            .iter()
            .map(|photo| {
                let url = format!("/originals/{}.jpg", photo["id"].as_str().unwrap());
                let available = inputs["routes"][&url]["path"]
                    .as_str()
                    .map(|p| std::path::Path::new(p).is_file())
                    .unwrap_or(false);
                json!({"id":photo["id"],"url":if available {Some(url)} else {None}})
            })
            .collect();
        return response(200, "application/json", serde_json::to_vec(&list).unwrap());
    }
    let path = if route=="/__desktop-gpu-probe" {
        "desktop-gpu-probe.html"
    } else if route == "/" {
        "index.html"
    } else {
        route.trim_start_matches('/')
    };
    // Private paths are never served as generic assets.
    if path.contains("..") || path == "local-inputs.json" {
        return response(404, "text/plain", vec![]);
    }
    let Some(file) = FRONTEND.get_file(path) else {
        return response(404, "text/plain", vec![]);
    };
    let mut bytes = file.contents().to_vec();
    if path == "photo-catalog.js" {
        let defaults:Vec<Value>=inputs["raw"].as_array().unwrap().iter().filter(|p|std::path::Path::new(p["source"].as_str().unwrap()).is_file()).map(|p|{
            let id=p["id"].as_str().unwrap();let jpeg=std::path::Path::new(p["jpeg"].as_str().unwrap()).is_file();
            let thumbnail=if jpeg {format!("/raw-samples/{id}.jpg")} else {"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='300' height='200'%3E%3Ctext x='100' y='100'%3ERAW%3C/text%3E%3C/svg%3E".into()};
            json!({"id":p["id"],"number":p["number"],"filename":p["filename"],"folder":p["folder"],"width":p["width"],"height":p["height"],"originalWidth":p["width"],"originalHeight":p["height"],"url":thumbnail,"thumbnail":thumbnail,"rawUrl":format!("/raw-samples/{id}.arw"),"defaultRaw":true,"jpegThumbnail":jpeg})
        }).collect();
        bytes.extend_from_slice(
            format!(
                "\nwindow.PhotoSamples.unshift(...{});",
                serde_json::to_string(&defaults).unwrap()
            )
            .as_bytes(),
        );
    }
    let mime = if path.ends_with(".js") || path.ends_with(".mjs") {
        "text/javascript"
    } else if path.ends_with(".css") {
        "text/css"
    } else if path.ends_with(".wasm") {
        "application/wasm"
    } else if path.ends_with(".jpg") {
        "image/jpeg"
    } else if path.ends_with(".png") {
        "image/png"
    } else if path.ends_with(".webp") {
        "image/webp"
    } else if path.ends_with(".ico") {
        "image/x-icon"
    } else if path.ends_with(".svg") {
        "image/svg+xml"
    } else if path.ends_with(".woff2") {
        "font/woff2"
    } else if path.ends_with(".woff") {
        "font/woff"
    } else if path.ends_with(".ttf") {
        "font/ttf"
    } else if path.ends_with(".json") {
        "application/json"
    } else if path.ends_with(".txt") || path.ends_with(".md") || path.ends_with("/LICENSE") {
        "text/plain; charset=utf-8"
    } else if path.ends_with(".html") {
        "text/html; charset=utf-8"
    } else {
        "application/octet-stream"
    };
    response(200, mime, bytes)
}

fn writable_data_dir(dir: PathBuf) -> io::Result<PathBuf> {
    fs::create_dir_all(&dir)?;
    // An existing directory may have different write permissions than its parent.
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let probe = dir.join(format!(".jspe-write-test-{}-{stamp}", std::process::id()));
    drop(fs::File::create_new(&probe)?);
    fs::remove_file(probe)?;
    Ok(dir)
}

fn select_data_dir(
    explicit: Option<PathBuf>,
    exe_dir: Option<&Path>,
    local_app_data: Option<PathBuf>,
) -> io::Result<PathBuf> {
    if let Some(dir) = explicit {
        return writable_data_dir(dir);
    }
    let portable = exe_dir
        .ok_or_else(|| io::Error::other("Unable to locate executable directory"))
        .and_then(|dir| writable_data_dir(dir.join("jspe-data")));
    match (portable, local_app_data) {
        (Err(_), Some(local)) => writable_data_dir(local.join("JSPhotoEditor").join("jspe-data")),
        (result, _) => result,
    }
}

fn main() -> io::Result<()> {
    let exe = std::env::current_exe().ok();
    let data_dir = select_data_dir(
        std::env::var_os("JSPE_DATA_DIR").map(PathBuf::from),
        exe.as_deref().and_then(Path::parent),
        std::env::var_os("LOCALAPPDATA").map(PathBuf::from),
    )?;
    let self_test = std::env::var_os("JSPE_SELF_TEST").is_some();
    let gpu_probe_enabled = std::env::var_os("JSPE_GPU_PROBE").is_some();
    let background_check = std::env::var_os("JSPE_BACKGROUND_CHECK").is_some();
    let web_host_check_enabled=web_host_check::enabled();
    let diagnostics=host_diagnostics::HostDiagnostics::open(&data_dir);
    let protocol_diagnostics=diagnostics.clone();
    let protocol_dir = data_dir.clone();
    tauri::Builder::default()
        .manage(native_tools::NativeTools::default())
        .manage(sd_card::Access::default())
        .invoke_handler(tauri::generate_handler![
            window_controls::desktop_start_dragging, window_controls::desktop_open_homepage,
            native_tools::desktop_tool_action,
            native_tools::desktop_tool_start_dragging,display_info::desktop_display_info,
            sd_card::desktop_list_sd_cards, sd_card::desktop_scan_sd_card,
            sd_card::desktop_import_sd_files, sd_card::desktop_pick_folder,
            sd_card::desktop_read_sd_file
        ])
        .register_asynchronous_uri_scheme_protocol("jspe", move |ctx, request, responder| {
            let dir = protocol_dir.clone();
            let diagnostics=protocol_diagnostics.clone();
            let exit_app=ctx.app_handle().clone();
            std::thread::spawn(move || {
                let uri=request.uri().to_string();
                let request_exit=web_host_check_enabled&&request.method()=="POST"&&request.uri().path()=="/__desktop-web-host-check/exit";
                if let Some(log)=&diagnostics{log.record(json!({"event":"app-request","uri":uri,"method":request.method().as_str()}));}
                let response=serve(request,&dir,self_test,gpu_probe_enabled);
                if let Some(log)=&diagnostics{log.record(json!({"event":"app-response","uri":uri,"status":response.status().as_u16(),"bytes":response.body().len(),"contentType":response.headers().get("Content-Type").and_then(|v|v.to_str().ok())}));}
                let exit=request_exit&&response.status()==200;
                responder.respond(response);
                if exit{exit_app.exit(0);}
            });
        })
        .setup(move |app| {
            let tool_app = app.handle().clone();
            let navigation_app=app.handle().clone();
            let navigated=std::sync::atomic::AtomicBool::new(false);
            let visible = !(background_check || gpu_probe_enabled || web_host_check_enabled);
            let path = data_dir.join("window-state.json");
            let monitor = app.primary_monitor().ok().flatten();
            let state = window_state::startup(&path, monitor.as_ref());
            let mut builder = WebviewWindowBuilder::new(
                app,
                "main",
                WebviewUrl::CustomProtocol(if gpu_probe_enabled{"jspe://localhost/__desktop-gpu-probe"}else if web_host_check_enabled{"jspe://localhost/__desktop-web-host-check"}else{"jspe://localhost/index.html"}.parse().unwrap()),
            )
            .title("JS Photo Editor")
            .decorations(false)
            .visible(visible)
            .inner_size(state.width, state.height)
            .min_inner_size(800.0, 600.0)
            .data_directory(data_dir.join("webview"))
            .use_https_scheme(true)
            .on_new_window(move |url,features| native_tools::open(&tool_app,url,features))
            .on_navigation(move |url| {
                let allowed=matches!(url.scheme(), "jspe") || (url.scheme() == "https" && url.host_str() == Some("jspe.localhost"));
                if allowed && navigated.swap(true, std::sync::atomic::Ordering::Relaxed) {
                    native_nr::cancel_uploads();
                    native_tools::close_for_navigation(&navigation_app);
                }
                allowed
            });
            if let Some(monitor) = monitor {
                let (x, y) = state.center(&monitor);
                builder = builder.position(x, y);
            }
            builder = builder.icon(app.default_window_icon().expect("Approved default icon missing").clone())?;
            if self_test {
                builder = builder.initialization_script("window.__JSPE_SELF_TEST__=true;");
            }
            let main_window=builder.build()?;
            if visible && !self_test {
                if state.maximized {
                    main_window.maximize()?;
                }
                app.manage(window_state::watch(&main_window, path, state));
            }
            #[cfg(windows)]
            window_controls::editor_zoom_keys(&main_window)?;
            if let Some(log)=diagnostics.clone(){host_diagnostics::attach(&main_window,log);}
            let closing_app=app.handle().clone();
            main_window.on_window_event(move |event| {
                if matches!(event,tauri::WindowEvent::CloseRequested{..}) {native_nr::cancel_all();native_tools::close_all(&closing_app);}
                else if matches!(event,tauri::WindowEvent::Moved(_)|tauri::WindowEvent::Resized(_)|tauri::WindowEvent::ScaleFactorChanged{..}) {native_tools::publish_geometry(&closing_app,"main");}
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Unable to build JS Photo Editor Desktop")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                if let Some(writer) = app.try_state::<window_state::Writer>() {
                    writer.finish();
                }
            }
        });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn data_dir_prefers_override_then_portable_then_local_app_data() {
        let root = std::env::temp_dir().join(format!("jspe-data-test-{}", std::process::id()));
        fs::create_dir(&root).unwrap();
        let local = root.join("local");
        let portable = root.join("jspe-data");
        let explicit = root.join("chosen");
        let select = |dir| select_data_dir(dir, Some(&root), Some(local.clone()));
        assert_eq!(select(Some(explicit.clone())).unwrap(), explicit);
        assert!(!portable.exists());
        assert_eq!(select(None).unwrap(), portable);
        fs::write(portable.join("profile"), b"existing").unwrap();
        assert_eq!(select(None).unwrap(), portable);
        assert_eq!(fs::read(portable.join("profile")).unwrap(), b"existing");
        assert!(!local.exists());

        // Force create_dir_all to fail even when the test user has elevated rights.
        fs::remove_file(portable.join("profile")).unwrap();
        fs::remove_dir(&portable).unwrap();
        fs::write(&portable, b"preserve").unwrap();
        let fallback = select(None).unwrap();
        assert_eq!(fallback, local.join("JSPhotoEditor").join("jspe-data"));
        assert!(fallback.is_dir());
        assert_eq!(fs::read_dir(&fallback).unwrap().count(), 0);
        assert_eq!(fs::read(portable).unwrap(), b"preserve");
        assert!(select_data_dir(None, Some(&root), None).is_err());
        fs::remove_dir_all(root).unwrap();
    }

    fn get(route: &str) -> Response<Vec<u8>> {
        serve(
            Request::builder().uri(route).body(vec![]).unwrap(),
            &PathBuf::new(),
            false,
            false,
        )
    }

    #[test]
    fn private_paths_and_unknown_files_are_not_served() {
        for route in [
            "/local-inputs.json",
            "/../Cargo.toml",
            "/%2e%2e/Cargo.toml",
            "/E:/private.ARW",
            "/index.html?path=secret",
        ] {
            assert_eq!(get(route).status(), 404, "{route}");
        }
    }

    #[test]
    fn frontend_is_isolated_and_wasm_has_correct_mime() {
        let page = get("/index.html");
        assert_eq!(page.status(), 200);
        assert_eq!(
            page.headers()["Cross-Origin-Embedder-Policy"],
            "require-corp"
        );
        assert_eq!(page.headers()["Cross-Origin-Opener-Policy"], "same-origin");
        assert_eq!(
            get("/vendor/libraw-wasm/libraw.wasm").headers()["Content-Type"],
            "application/wasm"
        );
    }

    #[test]
    fn lensfun_runtime_matches_distribution_notice() {
        let db = get("/lensfun-db.json");
        assert_eq!(db.status(), 200);
        assert_eq!(db.headers()["Content-Type"], "application/json");
        assert!(serde_json::from_slice::<serde_json::Value>(db.body()).is_ok());
        let license = get("/lensfun-LICENSE.txt");
        assert_eq!(license.status(), 200);
        assert_eq!(license.headers()["Content-Type"], "text/plain; charset=utf-8");
        assert_eq!(license.body().as_slice(), include_bytes!("../../notices/LICENSE.lensfun-db.txt"));
    }

    #[test]
    fn ordinary_runtime_cannot_write_diagnostic_results() {
        let request = Request::builder()
            .method("POST")
            .uri("/__desktop-test-result")
            .body(b"{}".to_vec())
            .unwrap();
        assert_eq!(serve(request, &PathBuf::new(), false, false).status(), 405);
        assert_eq!(get("/updates").status(), 204);
    }

    #[test]
    fn merged_export_modules_and_profile_have_runtime_mime() {
        assert_eq!(get("/export-worker.mjs").status(), 200);
        assert_eq!(get("/export-worker.mjs").headers()["Content-Type"], "text/javascript");
        assert_eq!(get("/export-srgb.icc").status(), 200);
        assert_eq!(get("/export-srgb.icc").headers()["Content-Type"], "application/octet-stream");
        assert_eq!(get("/vendor/export-codecs/jpeg/codec/enc/mozjpeg_enc.wasm").headers()["Content-Type"], "application/wasm");
    }

    #[test]
    fn internal_gpu_probe_is_opt_in_and_uses_isolated_runtime_assets(){
        for route in ["/__desktop-gpu-probe","/__desktop-gpu-probe/result","/desktop-gpu-probe.mjs","/desktop-gpu-probe-worker.mjs","/desktop-gpu-probe-support.mjs","/desktop-gpu-probe.wasm"]{assert_eq!(get(route).status(),404);}
        for (route,mime) in [("/__desktop-gpu-probe","text/html; charset=utf-8"),("/desktop-gpu-probe-worker.mjs","text/javascript"),("/desktop-gpu-probe.wasm","application/wasm")]{
            let page=serve(Request::builder().uri(route).body(vec![]).unwrap(),&PathBuf::new(),false,true);
            assert_eq!(page.status(),200);assert_eq!(page.headers()["Content-Type"],mime);
            assert_eq!(page.headers()["Cross-Origin-Embedder-Policy"],"require-corp");
        }
        for (method,body,status) in [("GET",vec![],405),("POST",b"bad-json".to_vec(),400),("POST",vec![0;65537],413)]{
            let request=Request::builder().method(method).uri("/__desktop-gpu-probe/result").body(body).unwrap();
            assert_eq!(serve(request,&PathBuf::new(),false,true).status(),status);
        }
    }
}
