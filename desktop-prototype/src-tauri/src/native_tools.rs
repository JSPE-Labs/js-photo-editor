use std::{collections::HashMap, sync::{Arc, Mutex, atomic::{AtomicUsize, Ordering}}};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent, webview::{NewWindowFeatures, NewWindowResponse}};

const IDS: &[&str] = &["navigator","stack","presets","advanced","scopes","histogram","editor","settings","library"];
#[derive(Default)]
pub struct NativeTools {
    entries: Arc<Mutex<HashMap<String, Entry>>>,
    sequence: AtomicUsize,
    geometry_sequence: AtomicUsize,
    shutting_down: Arc<std::sync::atomic::AtomicBool>,
}
struct Entry { id: String, accepted: bool, pending: bool, close_serial: usize, geometry: GeometryFrame }

#[derive(Default)]
struct GeometryFrame {
    scheduled: bool,
    dirty: bool,
}

impl GeometryFrame {
    fn request(&mut self) -> bool {
        self.dirty = true;
        !std::mem::replace(&mut self.scheduled, true)
    }

    fn take(&mut self, timer_fired: bool) -> bool {
        // An immediate flush leaves the existing timer available for a new move.
        if timer_fired { self.scheduled = false; }
        std::mem::take(&mut self.dirty)
    }
}

fn flush_geometry(app: &AppHandle, label: &str, timer_fired: bool) {
    let state = app.state::<NativeTools>();
    drain_geometry(&state.entries, label, timer_fired, || publish_geometry(app, label));
}

fn drain_geometry(entries: &Mutex<HashMap<String, Entry>>, label: &str, timer_fired: bool, publish: impl FnOnce()) {
    let dirty = entries.lock().unwrap().get_mut(label)
        .is_some_and(|entry| entry.geometry.take(timer_fired));
    if dirty { publish(); }
}

fn queue_geometry(app: &AppHandle, label: &str) {
    let state = app.state::<NativeTools>();
    let schedule = state.entries.lock().unwrap().get_mut(label)
        .is_some_and(|entry| entry.geometry.request());
    if !schedule { return; }
    let app = app.clone();
    let label = label.to_owned();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(16)).await;
        // Sample the live rectangle on the event thread, after the burst.
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || flush_geometry(&handle, &label, true));
    });
}

fn rollback_close(entries:&Mutex<HashMap<String,Entry>>,label:&str,serial:usize)->bool {
    let mut map=entries.lock().unwrap();
    if let Some(entry)=map.get_mut(label){if entry.close_serial==serial&&entry.accepted{entry.accepted=false;entry.pending=false;return true;}}
    false
}
fn retire_close(entries:&Mutex<HashMap<String,Entry>>,label:&str,serial:usize)->bool {
    let mut map=entries.lock().unwrap();
    if map.get(label).is_some_and(|entry|entry.close_serial==serial){map.remove(label);true}else{false}
}

fn tool_id(url: &tauri::Url) -> Option<&str> {
    let id = url.fragment()?;
    (url.scheme() == "https" && url.host_str() == Some("jspe.localhost") && url.port().is_none() && url.username().is_empty() && url.password().is_none() && url.path() == "/desktop-tool.html" && url.query().is_none() && IDS.contains(&id)).then_some(id)
}
fn notify(app: &AppHandle, method: &str, label: &str) {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.eval(format!("window.__DesktopTools?.{method}({});", serde_json::to_string(label).unwrap()));
    }
}
pub fn diagnostic_target(app:&AppHandle,label:&str)->bool {
    let state=app.state::<NativeTools>();let entries=state.entries.lock().unwrap();
    entries.get(label).is_some_and(|entry|!entry.accepted&&!entry.pending)
}
pub fn open(app: &AppHandle, url: tauri::Url, features: NewWindowFeatures) -> NewWindowResponse<tauri::Wry> {
    let Some(id) = tool_id(&url) else { return NewWindowResponse::Deny; };
    let state = app.state::<NativeTools>();
    if state.shutting_down.load(Ordering::Relaxed) { return NewWindowResponse::Deny; }
    let Some(main) = app.get_webview_window("main") else { return NewWindowResponse::Deny; };
    let label = format!("tool-{id}-{}", state.sequence.fetch_add(1, Ordering::Relaxed) + 1);
    {
        let mut entries = state.entries.lock().unwrap();
        if entries.values().any(|entry| entry.id == id) { return NewWindowResponse::Deny; }
        entries.insert(label.clone(), Entry {id:id.to_owned(), accepted:false, pending:false, close_serial:0,geometry:Default::default()});
    }
    let expected_url=url.clone();
    let navigated=std::sync::atomic::AtomicBool::new(false);
    let builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::External("about:blank".parse().unwrap()))
        .window_features(features).decorations(false).use_https_scheme(true).visible(false)
        .min_inner_size(240.0,160.0).title("JS Photo Editor · 도구")
        .on_document_title_changed(|window,title| { let _ = window.set_title(&title); })
        .on_navigation(move |url| {
            if url.as_str()=="about:blank" {return !navigated.load(Ordering::Relaxed);}
            url==&expected_url && !navigated.swap(true,Ordering::Relaxed)
        })
        .on_new_window(|_,_| NewWindowResponse::Deny)
        ;
    let result = builder.icon(app.default_window_icon().expect("Approved default icon missing").clone()).and_then(|builder| {
        // Win32 keeps an owned top-level popup above main and hides it on minimize.
        // It stays movable across monitors and in the normal (non-topmost) band.
        #[cfg(windows)]
        let builder = builder.owner(&main)?;
        builder.build()
    });
    let window = match result { Ok(window) => window, Err(error) => {
        state.entries.lock().unwrap().remove(&label);
        eprintln!("Native tool window: {error}"); return NewWindowResponse::Deny;
    }};
    #[cfg(windows)]
    if let Err(error) = crate::window_controls::editor_zoom_keys(&window) {
        eprintln!("Tool zoom controls: {error}");
    }
    let event_app = app.clone(); let event_label = label.clone();
    let entries = state.entries.clone(); let shutdown = state.shutting_down.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::CloseRequested {api,..} => {
            flush_geometry(&event_app, &event_label, false);
            let serial = {
                let mut map = entries.lock().unwrap();
                let Some(entry) = map.get_mut(&event_label) else {return};
                if entry.accepted || shutdown.load(Ordering::Relaxed) {return;}
                if entry.pending { None } else {
                    entry.pending = true;
                    entry.close_serial += 1;
                    Some(entry.close_serial)
                }
            };
            api.prevent_close();
            let Some(serial) = serial else { return; };
            notify(&event_app,"requestClose",&event_label);
            // An unresponsive owner must not leave a native close request blocked forever.
            let timeout_app=event_app.clone();let timeout_label=event_label.clone();let timeout_entries=entries.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_secs(5)).await;
                let force = { let mut map=timeout_entries.lock().unwrap();
                    if let Some(entry)=map.get_mut(&timeout_label) {
                        if entry.pending && !entry.accepted && entry.close_serial==serial {entry.accepted=true;true}else{false}
                    } else {false}
                };
                if force {
                    if let Some(window)=timeout_app.get_webview_window(&timeout_label){
                        flush_geometry(&timeout_app, &timeout_label, false);
                        if let Err(error)=window.destroy(){if rollback_close(&timeout_entries,&timeout_label,serial){
                            let message=format!("Native tool timeout destroy: {error}");eprintln!("{message}");
                            if let Some(main)=timeout_app.get_webview_window("main"){let _=main.eval(format!("window.__DesktopTools?.nativeCloseFailed({},{});",serde_json::to_string(&timeout_label).unwrap(),serde_json::to_string(&message).unwrap()));}
                        }}
                    }else if retire_close(&timeout_entries,&timeout_label,serial){notify(&timeout_app,"childGone",&timeout_label);}
                }
            });
        }
        WindowEvent::Destroyed => {
            entries.lock().unwrap().remove(&event_label);
            if !shutdown.load(Ordering::Relaxed) {notify(&event_app,"childGone",&event_label);}
        }
        WindowEvent::Moved(_) | WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged{..} => queue_geometry(&event_app, &event_label),
        WindowEvent::Focused(false) => flush_geometry(&event_app, &event_label, false),
        _ => {}
    });
    let _=main.eval(format!("window.__DesktopTools?.register({},{});",serde_json::to_string(&label).unwrap(),serde_json::to_string(id).unwrap()));
    NewWindowResponse::Create {window}
}

#[tauri::command]
pub fn desktop_tool_start_dragging(app: AppHandle, window: WebviewWindow, label: String) -> Result<serde_json::Value,String> {
    if window.label() != "main" {return Err("Only the editor may move tool windows".into());}
    let state=app.state::<NativeTools>();
    {
        let entries=state.entries.lock().unwrap();
        let entry=entries.get(&label).ok_or("Stale tool instance")?;
        if entry.accepted||entry.pending {return Err("Tool instance is closing".into());}
    }
    let tool=app.get_webview_window(&label).ok_or("Tool window unavailable")?;
    crate::window_controls::start_window_dragging(&tool)
}

// Physical pixels in the Windows virtual desktop. Keep the drag handle reachable
// after monitor removal, taskbar changes or a resolution change.
type Bounds = (i32, i32, u32, u32);
fn fit_bounds((x, y, w, h): Bounds, work_areas: &[Bounds]) -> Option<Bounds> {
    if w < 240 || h < 160 { return None; }
    let overlap = |&&(left, top, width, height): &&Bounds| {
        let dx = (x.saturating_add_unsigned(w).min(left.saturating_add_unsigned(width)))
            .saturating_sub(x.max(left)).max(0);
        let dy = (y.saturating_add_unsigned(h).min(top.saturating_add_unsigned(height)))
            .saturating_sub(y.max(top)).max(0);
        i64::from(dx) * i64::from(dy)
    };
    let area = work_areas.iter().filter(|a| a.2 >= 240 && a.3 >= 160).max_by_key(overlap)?;
    if overlap(&area) == 0 { return None; } // use the new window's default location
    let &(left, top, width, height) = area;
    let w = w.min(width);
    let h = h.min(height);
    Some((x.clamp(left, left.saturating_add_unsigned(width-w)),
          y.clamp(top, top.saturating_add_unsigned(height-h)), w, h))
}

fn restore_bounds(tool: &WebviewWindow, bounds: Bounds) -> tauri::Result<()> {
    let areas = tool.available_monitors()?.into_iter().map(|monitor| {
        let area = monitor.work_area();
        (area.position.x, area.position.y, area.size.width, area.size.height)
    }).collect::<Vec<_>>();
    if let Some((x, y, width, height)) = fit_bounds(bounds, &areas) {
        // inspect() records the outer rectangle. Wry's set_size targets
        // the client area and can add a non-client frame on each restore.
        #[cfg(windows)]
        {
            use windows::Win32::UI::WindowsAndMessaging::{SetWindowPos, SWP_NOACTIVATE, SWP_NOZORDER};
            let hwnd = tool.hwnd()?;
            unsafe {
                SetWindowPos(hwnd, None, x, y, width as i32, height as i32,
                    SWP_NOACTIVATE | SWP_NOZORDER)
            }.map_err(|e| tauri::Error::Io(std::io::Error::other(e)))?;
        }
        #[cfg(not(windows))]
        {
            tool.set_position(tauri::PhysicalPosition::new(x, y))?;
            tool.set_size(tauri::PhysicalSize::new(width, height))?;
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn desktop_tool_action(app: AppHandle, window: WebviewWindow, label: String, action: String, bounds: Option<Bounds>) -> Result<serde_json::Value,String> {
    if window.label() != "main" {return Err("Only the editor may manage tool windows".into());}
    let background_check=std::env::var_os("JSPE_BACKGROUND_CHECK").is_some();
    if label=="main" && action=="focus" {
        if background_check {return Ok(serde_json::Value::Null);}
        window.unminimize().map_err(|e|e.to_string())?;
        window.set_focus().map_err(|e|e.to_string())?;
        return Ok(serde_json::Value::Null);
    }
    if label=="main" && action=="inspect" {return inspect(&window);}
    let state=app.state::<NativeTools>();
    let mut close_serial=None;
    {
        let mut entries=state.entries.lock().unwrap();
        let Some(entry)=entries.get_mut(&label) else {
            return if action=="close" {Ok(serde_json::json!({"closed":true,"stale":true}))} else {Err("Stale tool instance".into())};
        };
        if ["ready","focus"].contains(&action.as_str()) && (entry.accepted||entry.pending) {return Err("Tool instance is closing".into());}
        match action.as_str() {"close"=>{entry.accepted=true;entry.pending=false;entry.close_serial+=1;close_serial=Some(entry.close_serial);},"cancel-close"=>entry.pending=false,"ready"|"focus"|"inspect"=>{},_=>return Err("Unknown tool action".into())}
    }
    let Some(tool)=app.get_webview_window(&label) else {state.entries.lock().unwrap().remove(&label);return Ok(serde_json::json!({"closed":true,"stale":true}));};
    match action.as_str() {
        "ready"=>{
            if let Some(rect) = bounds {
                restore_bounds(&tool, rect).map_err(|e| e.to_string())?;
            }
            if !background_check {tool.show().map_err(|e|e.to_string())?;}}
        "focus"=>{if !background_check {tool.unminimize().map_err(|e|e.to_string())?;tool.show().map_err(|e|e.to_string())?;tool.set_focus().map_err(|e|e.to_string())?;}}
        "close"=>{flush_geometry(&app, &label, false);if let Err(close_error)=tool.close(){if let Err(destroy_error)=tool.destroy(){
            rollback_close(&state.entries,&label,close_serial.unwrap());
            return Err(format!("Tool close: {close_error}; destroy: {destroy_error}"));
        }}}
        _=>{}
    }
    if action=="ready"||action=="inspect" {inspect(&tool)} else {Ok(serde_json::Value::Null)}
}
fn inspect(window:&WebviewWindow)->Result<serde_json::Value,String> {
    let generation=window.app_handle().state::<NativeTools>().geometry_sequence.fetch_add(1,Ordering::Relaxed)+1;
    let position=window.outer_position().map_err(|e|e.to_string())?;let size=window.outer_size().map_err(|e|e.to_string())?;
    let inner=window.inner_position().map_err(|e|e.to_string())?;let inner_size=window.inner_size().map_err(|e|e.to_string())?;
    Ok(serde_json::json!({"generation":generation,"label":window.label(),"x":position.x,"y":position.y,"width":size.width,"height":size.height,"innerX":inner.x,"innerY":inner.y,"innerWidth":inner_size.width,"innerHeight":inner_size.height,"scaleFactor":window.scale_factor().map_err(|e|e.to_string())?,"minimized":window.is_minimized().map_err(|e|e.to_string())?,"focused":window.is_focused().map_err(|e|e.to_string())?,"decorated":window.is_decorated().map_err(|e|e.to_string())?}))
}
pub fn publish_geometry(app:&AppHandle,label:&str) {
    if let (Some(main),Some(window))=(app.get_webview_window("main"),app.get_webview_window(label)) {
        // Owned tool windows are hidden automatically when the owner minimizes.
        if label == "main" && window.is_minimized().unwrap_or(false) {
            let state = app.state::<NativeTools>();
            let labels = state.entries.lock().unwrap().keys().cloned().collect::<Vec<_>>();
            for tool in labels { flush_geometry(app, &tool, false); }
        }
        if let Ok(value)=inspect(&window){let encoded=serde_json::to_string(label).unwrap();let _=main.eval(format!("window.__DesktopTools?.updateGeometry({encoded},{value});window.__DesktopDisplay?.windowChanged({encoded});"));}
    }
}
pub fn close_all(app: &AppHandle) { close_windows(app,true); }
pub fn close_for_navigation(app: &AppHandle) { close_windows(app,false); }
fn close_windows(app: &AppHandle, shutting_down:bool) {
    let state=app.state::<NativeTools>();state.shutting_down.store(shutting_down,Ordering::Relaxed);
    let labels=state.entries.lock().unwrap().keys().cloned().collect::<Vec<_>>();
    for label in labels {flush_geometry(app, &label, false);if let Some(tool)=app.get_webview_window(&label){let _=tool.destroy();}}
}

#[cfg(test)] mod tests {
    use super::{tool_id,Entry,rollback_close,retire_close};
    use std::{collections::HashMap,sync::Mutex};
    #[test]
    fn burst_samples_latest_and_trailing_move() {
        let mut frame = super::GeometryFrame::default();
        let mut scheduled = 0;
        let mut latest = (0, 0, 740, 425);
        for x in 1..=100 {
            latest.0 = x;
            scheduled += usize::from(frame.request());
        }
        assert_eq!(scheduled, 1);
        assert_eq!(frame.take(true).then_some(latest), Some((100, 0, 740, 425)));
        assert!(frame.request());
        assert!(frame.take(true));
        assert!(!frame.take(true));
    }

    #[test]
    fn immediate_dock_publishes_final_resize_before_timer() {
        let label = "tool-advanced-1";
        let entries = Mutex::new(HashMap::from([(label.to_owned(), Entry {
            id: "advanced".into(), accepted: false, pending: false, close_serial: 0,
            geometry: Default::default(),
        })]));
        let mut saved = (640, 360);
        let resized = (740, 425);
        assert!(entries.lock().unwrap().get_mut(label).unwrap().geometry.request());
        super::drain_geometry(&entries, label, false, || {
            assert!(entries.try_lock().is_ok());
            saved = resized;
        });
        assert_eq!(saved, (740, 425));
        super::drain_geometry(&entries, label, true, || panic!("duplicate publication"));
    }

    #[test]
    fn lifecycle_flush_drains_only_its_window_and_reuses_pending_timer() {
        let mut a = super::GeometryFrame::default();
        let mut b = super::GeometryFrame::default();
        assert!(a.request() && b.request());
        assert!(a.take(false));
        assert!(!a.take(true));
        assert!(b.take(false));
        assert!(!b.request());
        assert!(b.take(true));
        assert!(b.request());
    }

    #[test]
    fn restore_uses_monitor_with_largest_intersection() {
        let areas = [(-1920, -100, 1920, 1040), (0, 0, 1920, 1080)];
        assert_eq!(super::fit_bounds((-1200, 30, 800, 400), &areas), Some((-1200, 30, 800, 400)));
        assert_eq!(super::fit_bounds((-650, -140, 800, 400), &areas), Some((-800, -100, 800, 400)));
        assert_eq!(super::fit_bounds((-1200, 30, 800, 400), &areas[1..]), None);
        assert_eq!(super::fit_bounds((25, 0, 2300, 1500), &areas), Some((0, 0, 1920, 1080)));
        assert_eq!(super::fit_bounds((0, 0, 0, 0), &areas), None);
    }
    #[test] fn old_timeout_cannot_rollback_a_new_close_ack() {
        let entries=Mutex::new(HashMap::from([("tool-scopes-1".into(),Entry{id:"scopes".into(),accepted:true,pending:false,close_serial:2,geometry:Default::default()})]));
        assert!(!rollback_close(&entries,"tool-scopes-1",1));assert!(entries.lock().unwrap()["tool-scopes-1"].accepted);
        assert!(rollback_close(&entries,"tool-scopes-1",2));let map=entries.lock().unwrap();assert!(!map["tool-scopes-1"].accepted&&!map["tool-scopes-1"].pending);
    }
    #[test] fn absent_instance_retirement_preserves_newer_attempt() {
        let entries=Mutex::new(HashMap::from([("tool-scopes-1".into(),Entry{id:"scopes".into(),accepted:true,pending:true,close_serial:3,geometry:Default::default()})]));
        assert!(!retire_close(&entries,"tool-scopes-1",2));assert_eq!(entries.lock().unwrap().len(),1);
        assert!(retire_close(&entries,"tool-scopes-1",3));assert!(entries.lock().unwrap().is_empty());
    }
    #[test] fn tool_routes_require_exact_origin_path_and_known_id() {
        assert_eq!(tool_id(&"https://jspe.localhost/desktop-tool.html#scopes".parse().unwrap()),Some("scopes"));
        for url in ["http://jspe.localhost/desktop-tool.html#scopes","https://example.com/desktop-tool.html#scopes","https://jspe.localhost/index.html#scopes","https://jspe.localhost/desktop-tool.html?file=x#scopes","https://jspe.localhost/desktop-tool.html#unknown"] {assert!(tool_id(&url.parse().unwrap()).is_none(),"{url}");}
    }
}
