use serde_json::{json, Value};

#[cfg(windows)]
fn packed_point(x: i32, y: i32) -> isize {
    (u32::from(x as u16) | (u32::from(y as u16) << 16)) as isize
}

#[cfg(windows)]
fn primary_button_vk(swapped: bool) -> i32 {
    use windows::Win32::UI::Input::KeyboardAndMouse::{VK_LBUTTON, VK_RBUTTON};
    if swapped { VK_RBUTTON.0 as i32 } else { VK_LBUTTON.0 as i32 }
}

// Let the editor's normal keymap handle Ctrl+0/1/2 and UI scale in each WebView.
#[cfg(windows)]
pub fn editor_zoom_keys(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    window.with_webview(|webview| unsafe {
        let result = webview.controller().CoreWebView2()
            .and_then(|core| core.Settings())
            .and_then(|settings| settings.SetIsZoomControlEnabled(false));
        if let Err(error) = result {
            eprintln!("WebView2 zoom control: {error}");
        }
    })
}

fn resolve_homepage_url(base: &str, updates: bool, demo: bool) -> Result<tauri::Url, String> {
    let url = tauri::Url::parse(base).map_err(|e| e.to_string())?;
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    if !(url.scheme() == "https" || (local && url.scheme() == "http"))
        || !url.username().is_empty() || url.password().is_some() || url.host_str().is_none()
    {
        return Err("Invalid homepage URL".into());
    }
    if demo {
        url.join("/demo").map_err(|e| e.to_string())
    } else if updates {
        url.join("/updates.html").map_err(|e| e.to_string())
    } else {
        Ok(url)
    }
}

// Never accept a destination from web content. Only the host sets the beta URL.
#[tauri::command]
pub fn desktop_open_homepage(
    window: tauri::WebviewWindow,
    updates: Option<bool>,
    demo: Option<bool>,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Homepage is restricted to the main editor".into());
    }
    let value = std::env::var("JSPE_HOMEPAGE_URL")
        .unwrap_or_else(|_| "https://jspe.app/".into());
    let url = resolve_homepage_url(&value, updates.unwrap_or(false), demo.unwrap_or(false))?;
    #[cfg(windows)]
    {
        let shell = std::env::var_os("SystemRoot").ok_or("Missing SystemRoot")?;
        std::process::Command::new(
            std::path::PathBuf::from(shell)
                .join("System32")
                .join("rundll32.exe"),
        )
        .arg("url.dll,FileProtocolHandler")
        .arg(url.as_str())
        .spawn()
        .map_err(|e| e.to_string())?;
        Ok(())
    }
    #[cfg(not(windows))]
    Err("Windows required".into())
}

// A synchronous Tauri command runs on the window's UI thread, as ReleaseCapture requires.
#[tauri::command]
pub fn desktop_start_dragging(window: tauri::WebviewWindow) -> Result<Value, String> {
    if window.label() != "main" {
        return Err("Window dragging is restricted to the main editor".into());
    }
    start_window_dragging(&window)
}

// Both commands validate their caller/target before entering this UI-thread helper.
pub fn start_window_dragging(window: &tauri::WebviewWindow) -> Result<Value, String> {
    #[cfg(windows)]
    {
        use windows::Win32::{
            Foundation::{LPARAM, POINT, WPARAM},
            System::Threading::GetCurrentThreadId,
            UI::{
                Input::KeyboardAndMouse::{GetAsyncKeyState, GetCapture, ReleaseCapture},
                WindowsAndMessaging::{GetCursorPos, GetSystemMetrics, PostMessageW, HTCAPTION, SM_SWAPBUTTON, WM_NCLBUTTONDOWN},
            },
        };
        let hwnd = window.hwnd().map_err(|e| e.to_string())?;
        let mut point = POINT::default();
        unsafe { GetCursorPos(&mut point) }.map_err(|e| format!("GetCursorPos: {e}"))?;
        let swapped = unsafe { GetSystemMetrics(SM_SWAPBUTTON) } != 0;
        let held = unsafe { GetAsyncKeyState(primary_button_vk(swapped)) } as u16 & 0x8000 != 0;
        let native_entry_ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis();
        let mut result = json!({"nativeEntryMs":native_entry_ms,"threadId":unsafe{GetCurrentThreadId()},"cursor":{"x":point.x,"y":point.y},"primaryButtonHeld":held,"swappedButtons":swapped,"packedPoint":packed_point(point.x,point.y),"posted":false});
        // Zero may mean released or unavailable state; leave capture untouched in either case.
        if !held { return Ok(result); }
        let captured = !unsafe { GetCapture() }.0.is_null();
        let release = unsafe { ReleaseCapture() };
        result["threadHadCapture"] = json!(captured);
        result["releaseSucceeded"] = json!(release.is_ok());
        if let Err(error) = release {
            result["releaseError"] = json!(error.to_string());
            if captured { return Err(format!("ReleaseCapture: {error}")); }
        }
        // Tao 0.37.1 passes a POINTS address here; Win32 expects the packed screen coordinates.
        unsafe { PostMessageW(Some(hwnd), WM_NCLBUTTONDOWN, WPARAM(HTCAPTION as usize), LPARAM(packed_point(point.x, point.y))) }
            .map_err(|e| format!("PostMessageW: {e}"))?;
        result["posted"] = json!(true);
        Ok(result)
    }
    #[cfg(not(windows))]
    {
        window.start_dragging().map_err(|e| e.to_string())?;
        Ok(json!({"posted":true}))
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::{packed_point, primary_button_vk, resolve_homepage_url};
    #[test]
    fn primary_button_tracks_windows_swap_setting() {
        assert_eq!(primary_button_vk(false), 0x01);
        assert_eq!(primary_button_vk(true), 0x02);
    }
    #[test]
    fn screen_coordinates_round_trip_with_negative_monitors() {
        for (x, y) in [(0, 0), (112, 105), (-1920, -1080), (32767, -32768)] {
            let packed = packed_point(x, y) as u32;
            assert_eq!((packed & 0xffff) as u16 as i16 as i32, x);
            assert_eq!((packed >> 16) as u16 as i16 as i32, y);
        }
    }
    #[test]
    fn homepage_url_only_resolves_allowlisted_destinations() {
        assert_eq!(resolve_homepage_url("https://jspe.app/", false, false).unwrap().as_str(), "https://jspe.app/");
        assert_eq!(resolve_homepage_url("https://jspe.app/", true, false).unwrap().as_str(), "https://jspe.app/updates.html");
        assert_eq!(resolve_homepage_url("https://jspe.app/", false, true).unwrap().as_str(), "https://jspe.app/demo");
        assert!(resolve_homepage_url("http://example.com/", false, true).is_err());
        assert!(resolve_homepage_url("https://user:pass@jspe.app/", false, true).is_err());
        assert!(resolve_homepage_url("file:///C:/Windows/System32/cmd.exe", false, false).is_err());
    }
}
