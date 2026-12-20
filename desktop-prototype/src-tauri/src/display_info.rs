use serde_json::{json, Value};
use tauri::{AppHandle, Manager, WebviewWindow};

#[tauri::command]
pub async fn desktop_display_info(app: AppHandle, window: WebviewWindow, label: String) -> Result<Value,String> {
    if window.label()!="main" {return Err("Only the editor may query its display windows".into());}
    let target=if label=="main" {window} else {
        if !crate::native_tools::diagnostic_target(&app,&label) {return Err("Stale tool instance".into());}
        app.get_webview_window(&label).ok_or("Tool window unavailable")?
    };
    #[cfg(windows)]
    {
        let hwnd=target.hwnd().map_err(|e|e.to_string())?.0 as usize;
        let query_label=label.clone();
        let mut result=tauri::async_runtime::spawn_blocking(move || query(hwnd,&query_label)).await.map_err(|e|e.to_string())?;
        let live=label=="main"||crate::native_tools::diagnostic_target(&app,&label);
        let same_window=app.get_webview_window(&label).and_then(|w|w.hwnd().ok()).is_some_and(|current|current.0 as usize==hwnd);
        if !live||!same_window {result["state"]=json!("stale");result["error"]=json!("Target window retired during display query");}
        Ok(result)
    }
    #[cfg(not(windows))]
    {let _=target;Ok(json!({"version":1,"platform":std::env::consts::OS,"windowLabel":label,"state":"unsupported","physicalHDR":"UNKNOWN"}))}
}

#[cfg(windows)]
fn wide(value:&[u16])->String {String::from_utf16_lossy(&value[..value.iter().position(|v|*v==0).unwrap_or(value.len())])}

#[cfg(windows)]
fn advanced(flags:u32)->Value {
    json!({"supported":flags&1!=0,"enabled":flags&2!=0,"wideColorEnforced":flags&4!=0,"forceDisabled":flags&8!=0,"rawFlags":flags})
}

#[cfg(windows)]
fn sdr_white_level(code:i32,raw:u32,at:u128)->Value {
    json!({"state":if code==0 {"queried"} else if code==50 {"unsupported"} else {"query-failed"},
        "raw":if code==0 {Some(raw)} else {None},
        "nits":if code==0 {Some(raw as f64 /1000.0 *80.0)} else {None},
        "queryCode":code,"queriedAtUnixMs":at,
        "source":"DisplayConfigGetDeviceInfo/GET_SDR_WHITE_LEVEL"})
}

#[cfg(windows)]
fn sdr_white_selection(targets:&[Value])->Value {
    match targets {
        []=>json!({"state":"missing-target","targetCount":0}),
        [target]=>json!({"state":"unique-target","targetCount":1,"target":{"adapterLuid":target["adapterLuid"],"targetId":target["targetId"]}}),
        _=>json!({"state":"clone-ambiguous","targetCount":targets.len()}),
    }
}

#[cfg(windows)]
fn now_ms()->u128 {std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis()}

#[cfg(windows)]
fn query(hwnd:usize,label:&str)->Value {
    use windows::{core::Interface,Win32::{Foundation::HWND,Graphics::{Gdi::*,Dxgi::{*,Common::*}},Devices::Display::*,UI::WindowsAndMessaging::IsWindow}};
    let timestamp=now_ms();
    let mut result=json!({"version":1,"platform":"windows","windowLabel":label,"queriedAtUnixMs":timestamp,"state":"query-failed","physicalHDR":"UNKNOWN","queries":{},"targets":[],"warnings":["Windows/EDID-reported capabilities are not a physical HDR measurement; cloned or missing EDID outputs may report default SDR characteristics."]});
    let mut errors=Vec::<Value>::new();
    unsafe {
        if !IsWindow(Some(HWND(hwnd as *mut _))).as_bool() {result["state"]=json!("stale");result["error"]=json!("Target window was closed before display query");return result;}
        let monitor=MonitorFromWindow(HWND(hwnd as *mut _),MONITOR_DEFAULTTONEAREST);
        if monitor.0.is_null() {result["error"]=json!("MonitorFromWindow returned no monitor");return result;}
        let mut info=MONITORINFOEXW::default();info.monitorInfo.cbSize=std::mem::size_of::<MONITORINFOEXW>() as u32;
        if !GetMonitorInfoW(monitor,&mut info.monitorInfo).as_bool() {result["error"]=json!("GetMonitorInfoW failed");return result;}
        let device=wide(&info.szDevice);let rect=info.monitorInfo.rcMonitor;
        result["monitor"]=json!({"deviceName":device,"handle":format!("0x{:x}",monitor.0 as usize),"rect":{"left":rect.left,"top":rect.top,"right":rect.right,"bottom":rect.bottom},"primary":info.monitorInfo.dwFlags&1!=0});
        let mut targets=Vec::new();let mut config_status=json!({"state":"query-failed"});
        for attempt in 0..3 {
            let(mut path_count,mut mode_count)=(0,0);
            let status=GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS,&mut path_count,&mut mode_count);
            if status.0!=0 {config_status["code"]=json!(status.0);break;}
            if path_count>1024||mode_count>8192 {config_status["error"]=json!("Display topology exceeds diagnostic bounds");break;}
            let mut paths=vec![DISPLAYCONFIG_PATH_INFO::default();path_count as usize];
            let mut modes=vec![DISPLAYCONFIG_MODE_INFO::default();mode_count as usize];
            let status=QueryDisplayConfig(QDC_ONLY_ACTIVE_PATHS,&mut path_count,paths.as_mut_ptr(),&mut mode_count,modes.as_mut_ptr(),None);
            if status.0==122&&attempt<2 {continue;}
            if status.0!=0 {config_status["code"]=json!(status.0);break;}
            config_status=json!({"state":"queried","activePathCount":path_count,"attempts":attempt+1});
            for path in paths.iter().take(path_count as usize) {
                let mut source=DISPLAYCONFIG_SOURCE_DEVICE_NAME::default();
                source.header=DISPLAYCONFIG_DEVICE_INFO_HEADER{r#type:DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME,size:std::mem::size_of::<DISPLAYCONFIG_SOURCE_DEVICE_NAME>() as u32,adapterId:path.sourceInfo.adapterId,id:path.sourceInfo.id};
                if DisplayConfigGetDeviceInfo(&mut source.header)!=0||wide(&source.viewGdiDeviceName)!=device {continue;}
                let target_header=|kind,size|DISPLAYCONFIG_DEVICE_INFO_HEADER{r#type:kind,size,adapterId:path.targetInfo.adapterId,id:path.targetInfo.id};
                let mut name=DISPLAYCONFIG_TARGET_DEVICE_NAME::default();name.header=target_header(DISPLAYCONFIG_DEVICE_INFO_GET_TARGET_NAME,std::mem::size_of::<DISPLAYCONFIG_TARGET_DEVICE_NAME>() as u32);
                let name_status=DisplayConfigGetDeviceInfo(&mut name.header);
                let mut color=DISPLAYCONFIG_GET_ADVANCED_COLOR_INFO::default();color.header=target_header(DISPLAYCONFIG_DEVICE_INFO_GET_ADVANCED_COLOR_INFO,std::mem::size_of::<DISPLAYCONFIG_GET_ADVANCED_COLOR_INFO>() as u32);
                let color_status=DisplayConfigGetDeviceInfo(&mut color.header);
                let mut white=DISPLAYCONFIG_SDR_WHITE_LEVEL::default();white.header=target_header(DISPLAYCONFIG_DEVICE_INFO_GET_SDR_WHITE_LEVEL,std::mem::size_of::<DISPLAYCONFIG_SDR_WHITE_LEVEL>() as u32);
                let white_at=now_ms();let white_status=DisplayConfigGetDeviceInfo(&mut white.header);
                let mut row=json!({"adapterLuid":{"high":path.targetInfo.adapterId.HighPart,"low":path.targetInfo.adapterId.LowPart},"targetId":path.targetInfo.id,"sourceId":path.sourceInfo.id,"targetAvailable":path.targetInfo.targetAvailable.as_bool(),"friendlyName":if name_status==0 {Some(wide(&name.monitorFriendlyDeviceName))}else{None},"nameQueryCode":name_status,"advancedColorQueryCode":color_status});
                if color_status==0 {row["advancedColor"]=advanced(color.Anonymous.value);row["bitsPerColorChannel"]=json!(color.bitsPerColorChannel);row["colorEncoding"]=json!(color.colorEncoding.0);}
                row["sdrWhiteLevel"]=sdr_white_level(white_status,white.SDRWhiteLevel,white_at);
                if white_status!=0 {errors.push(json!({"api":"GET_SDR_WHITE_LEVEL","queryCode":white_status,"adapterLuid":row["adapterLuid"],"targetId":row["targetId"]}));}
                // Keep every target of a cloned logical display; do not choose one silently.
                targets.push(row);
            }
            break;
        }
        result["queries"]["displayConfig"]=config_status;result["sdrWhiteLevelSelection"]=sdr_white_selection(&targets);result["targets"]=json!(targets);
        let dxgi=(||->windows::core::Result<Option<Value>> {
            let factory:IDXGIFactory1=CreateDXGIFactory1()?;
            for adapter_index in 0..32 {
                let adapter=match factory.EnumAdapters1(adapter_index) {Ok(a)=>a,Err(e) if e.code()==DXGI_ERROR_NOT_FOUND=>break,Err(e)=>return Err(e)};
                for output_index in 0..32 {
                    let output=match adapter.EnumOutputs(output_index) {Ok(o)=>o,Err(e) if e.code()==DXGI_ERROR_NOT_FOUND=>break,Err(e)=>return Err(e)};
                    if output.GetDesc()?.Monitor!=monitor {continue;}
                    let output6:IDXGIOutput6=output.cast()?;let d=output6.GetDesc1()?;
                    let (space,hdr)=if d.ColorSpace==DXGI_COLOR_SPACE_RGB_FULL_G2084_NONE_P2020 {("RGB PQ / BT.2020",Some(true))}else if d.ColorSpace==DXGI_COLOR_SPACE_RGB_FULL_G22_NONE_P709 {("RGB gamma2.2 / BT.709",Some(false))}else {("other",None)};
                    return Ok(Some(json!({"deviceName":wide(&d.DeviceName),"bitsPerColor":d.BitsPerColor,"colorSpaceCode":d.ColorSpace.0,"colorSpace":space,"hdrSignal":hdr,"redPrimary":d.RedPrimary,"greenPrimary":d.GreenPrimary,"bluePrimary":d.BluePrimary,"whitePoint":d.WhitePoint,"minLuminanceNits":d.MinLuminance,"maxLuminanceNits":d.MaxLuminance,"maxFullFrameLuminanceNits":d.MaxFullFrameLuminance})));
                }
            }
            Ok(None)
        })();
        match dxgi {Ok(Some(value))=>{result["dxgi"]=value;result["queries"]["dxgi"]=json!({"state":"queried","api":"IDXGIOutput6::GetDesc1"});},Ok(None)=>errors.push(json!({"api":"DXGI","error":"Current monitor output not found"})),Err(error)=>errors.push(json!({"api":"DXGI","hresult":error.code().0,"error":error.message().to_string()}))}
        if !IsWindow(Some(HWND(hwnd as *mut _))).as_bool()||MonitorFromWindow(HWND(hwnd as *mut _),MONITOR_DEFAULTTONEAREST)!=monitor {result["state"]=json!("stale");}else{result["state"]=json!(if result["queries"]["displayConfig"]["state"]=="queried"&&result.get("dxgi").is_some()&&result["targets"].as_array().is_some_and(|ts|!ts.is_empty()&&ts.iter().all(|t|t["sdrWhiteLevel"]["state"]=="queried")){"queried"}else{"partial"});}
    }
    result["errors"]=json!(errors);result
}

#[cfg(all(test,windows))]
mod tests {
    use serde_json::json;
    #[test] fn advanced_color_flags_are_independent() {
        let off=super::advanced(1);assert_eq!(off["supported"],true);assert_eq!(off["enabled"],false);
        let forced=super::advanced(13);assert_eq!(forced["wideColorEnforced"],true);assert_eq!(forced["forceDisabled"],true);assert_eq!(forced["enabled"],false);
        let active=super::advanced(3);assert_eq!(active["enabled"],true);assert_eq!(active["rawFlags"],3);
    }
    #[test] fn sdr_white_preserves_raw_and_floating_conversion() {
        for (raw,nits) in [(0,0.0),(1000,80.0),(1250,100.0),(2500,200.0),(u32::MAX,u32::MAX as f64 /1000.0 *80.0)] {
            let value=super::sdr_white_level(0,raw,123);
            assert_eq!(value["raw"],raw);assert_eq!(value["nits"],nits);assert_eq!(value["state"],"queried");assert_eq!(value["queriedAtUnixMs"],123);
        }
    }
    #[test] fn sdr_white_errors_never_return_default_or_previous_value() {
        for (code,state) in [(50,"unsupported"),(87,"query-failed"),(5,"query-failed"),(122,"query-failed")] {
            let value=super::sdr_white_level(code,2500,456);
            assert_eq!(value["state"],state);assert_eq!(value["queryCode"],code);assert!(value["raw"].is_null()&&value["nits"].is_null());
        }
    }
    #[test] fn sdr_white_selection_keeps_clone_ambiguity() {
        let target=json!({"adapterLuid":{"high":0,"low":1},"targetId":2});
        assert_eq!(super::sdr_white_selection(&[])["state"],"missing-target");
        let unique=super::sdr_white_selection(&[target.clone()]);assert_eq!(unique["state"],"unique-target");assert_eq!(unique["target"],target);
        let cloned=super::sdr_white_selection(&[target,json!({"adapterLuid":{"high":0,"low":1},"targetId":3})]);assert_eq!(cloned["state"],"clone-ambiguous");assert_eq!(cloned["targetCount"],2);assert!(cloned.get("raw").is_none());
    }
    #[test] fn closed_window_query_is_stale() {
        assert_eq!(super::query(0,"closed-test")["state"],"stale");
    }
    // Opt-in live GET against a hidden window owned by this test process, never the user's app.
    #[test]
    #[ignore = "Explicit own-window OS probe requires JSPE_DISPLAY_PROBE_OUT under this task root"]
    fn targeted_hidden_window_sdr_white_probe() {
        let output=std::env::var("JSPE_DISPLAY_PROBE_OUT").expect("Set an absolute task-owned output path for this opt-in probe");
        use windows::{core::{w,BOOL},Win32::{Foundation::{HWND,LPARAM,RECT},Graphics::Gdi::{EnumDisplayMonitors,HDC,HMONITOR},UI::WindowsAndMessaging::*}};
        unsafe extern "system" fn collect(monitor:HMONITOR,_:HDC,rect:*mut RECT,data:LPARAM)->BOOL {
            let monitors=&mut *(data.0 as *mut Vec<(HMONITOR,RECT)>);monitors.push((monitor,*rect));true.into()
        }
        struct Hidden(HWND);impl Drop for Hidden {fn drop(&mut self){unsafe{let _=DestroyWindow(self.0);}}}
        let root=std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..").canonicalize().unwrap();
        let output=std::path::PathBuf::from(output);assert!(output.is_absolute()&&output.parent().unwrap().canonicalize().unwrap().starts_with(root));
        let mut monitors=Vec::<(HMONITOR,RECT)>::new();
        unsafe {
            assert!(EnumDisplayMonitors(None,None,Some(collect),LPARAM(&mut monitors as *mut _ as isize)).as_bool());assert!(!monitors.is_empty());
            let first=monitors[0].1;let window=Hidden(CreateWindowExW(WS_EX_NOACTIVATE|WS_EX_TOOLWINDOW,w!("STATIC"),w!("JSPE hidden SDR white GET probe"),WS_POPUP,first.left,first.top,1,1,None,None,None,None).unwrap());
            assert!(!IsWindowVisible(window.0).as_bool());
            let mut initial=RECT::default();GetWindowRect(window.0,&mut initial).unwrap();
            let mut samples=Vec::new();let mut placements=Vec::new();
            for (monitor,rect) in &monitors {
                SetWindowPos(window.0,None,(rect.left+rect.right)/2,(rect.top+rect.bottom)/2,0,0,SWP_NOSIZE|SWP_NOACTIVATE|SWP_NOZORDER).unwrap();
                let result=super::query(window.0.0 as usize,"hidden-own-test-window");
                assert_eq!(result["monitor"]["handle"],format!("0x{:x}",monitor.0 as usize));assert!(!IsWindowVisible(window.0).as_bool());
                let mut actual=RECT::default();GetWindowRect(window.0,&mut actual).unwrap();
                assert_eq!(actual.left,(rect.left+rect.right)/2);assert_eq!(actual.top,(rect.top+rect.bottom)/2);
                placements.push(json!({"left":actual.left,"top":actual.top,"movedFromInitial":actual.left!=initial.left||actual.top!=initial.top}));
                samples.push(result);
            }
            let hwnd=window.0;drop(window);let closed=super::query(hwnd.0 as usize,"closed-own-test-window");assert_eq!(closed["state"],"stale");
            std::fs::write(output,serde_json::to_vec_pretty(&json!({"monitorPopulation":monitors.len(),"samples":samples,"placements":placements,"crossMonitorTransitions":monitors.len().saturating_sub(1),"closedWindow":closed,"foregroundActions":0,"osSettingWrites":0,"scope":"Same hidden own HWND repositioned to each enumerated logical monitor; actual OS GET, no physical luminance measurement or public EXE release"})).unwrap()).unwrap();
        }
    }
}
