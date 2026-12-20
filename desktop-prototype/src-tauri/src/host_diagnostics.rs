//! Opt-in metadata-only diagnostics; never adds filters or changes responses.
use serde_json::{json, Value};
use std::{fs::{File, OpenOptions}, io::Write, path::Path, sync::{Arc, Mutex}, time::{SystemTime, UNIX_EPOCH}};

#[derive(Clone)]
pub struct HostDiagnostics(Arc<Mutex<File>>);

impl HostDiagnostics {
    pub fn open(data_dir: &Path) -> Option<Self> {
        if std::env::var_os("JSPE_HOST_DIAGNOSTICS").is_none() { return None; }
        let file=OpenOptions::new().create(true).append(true).open(data_dir.join("host-worker-events.jsonl")).ok()?;
        let log=Self(Arc::new(Mutex::new(file)));
        log.record(json!({"event":"diagnostics-open","responsesModified":false,"filtersAdded":false}));
        Some(log)
    }
    pub fn record(&self, mut value: Value) {
        value["utcMs"]=json!(SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64);
        value["thread"]=json!(format!("{:?}",std::thread::current().id()));
        if let (Ok(mut file),Ok(mut bytes))=(self.0.lock(),serde_json::to_vec(&value)) { bytes.push(b'\n');let _=file.write_all(&bytes);let _=file.flush(); }
    }
}

#[cfg(windows)]
pub fn attach(window: &tauri::WebviewWindow, log: HostDiagnostics) {
    use webview2_com::{Microsoft::Web::WebView2::Win32::*, take_pwstr, WebResourceRequestedEventHandler, WebResourceResponseReceivedEventHandler};
    use windows::core::{Interface, PWSTR};
    let errors=log.clone();
    let result=window.with_webview(move |platform| unsafe {
        let core=match platform.controller().CoreWebView2() {Ok(core)=>core,Err(e)=>{log.record(json!({"event":"core-query-error","hresult":e.code().0}));return;}};
        let cast=core.cast::<ICoreWebView2_22>();
        log.record(json!({"event":"core-capability","cast22Hresult":cast.as_ref().map(|_|0).unwrap_or_else(|e|e.code().0),"wryBranchInference":if cast.is_ok(){"source-kind-aware-ALL"}else{"legacy-fallback"},"privateWryCallSiteObserved":false}));
        let requests=log.clone();let mut token=0i64;
        let r=core.add_WebResourceRequested(&WebResourceRequestedEventHandler::create(Box::new(move |_,args|{
            if let Some(args)=args {
                let mut row=json!({"event":"native-request"});
                match args.Request() {
                    Ok(request)=>{let mut uri=PWSTR::null();let r=request.Uri(&mut uri);row["uriHresult"]=json!(r.as_ref().map(|_|0).unwrap_or_else(|e|e.code().0));if r.is_ok(){row["uri"]=json!(take_pwstr(uri));}},
                    Err(e)=>row["requestHresult"]=json!(e.code().0),
                }
                let mut context=COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL;let r=args.ResourceContext(&mut context);row["contextHresult"]=json!(r.as_ref().map(|_|0).unwrap_or_else(|e|e.code().0));row["resourceContext"]=json!(context.0);
                match args.cast::<ICoreWebView2WebResourceRequestedEventArgs2>() {
                    Ok(args2)=>{let mut kind=COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_NONE;let r=args2.RequestedSourceKind(&mut kind);row["sourceKindHresult"]=json!(r.as_ref().map(|_|0).unwrap_or_else(|e|e.code().0));row["sourceKind"]=json!(kind.0);},
                    Err(e)=>row["args2Hresult"]=json!(e.code().0),
                }
                requests.record(row);
            }
            // A diagnostic read must not fail or defer the resource request.
            Ok(())
        })),&mut token);
        log.record(json!({"event":"request-listener-installed","hresult":r.as_ref().map(|_|0).unwrap_or_else(|e|e.code().0)}));
        match core.cast::<ICoreWebView2_2>() {
            Ok(core2)=>{let responses=log.clone();let mut token=0i64;let r=core2.add_WebResourceResponseReceived(&WebResourceResponseReceivedEventHandler::create(Box::new(move |_,args|{
                if let Some(args)=args {
                    let mut row=json!({"event":"native-response"});
                    if let Ok(request)=args.Request(){let mut uri=PWSTR::null();if request.Uri(&mut uri).is_ok(){row["uri"]=json!(take_pwstr(uri));}}
                    match args.Response(){Ok(response)=>{let mut status=0;let r=response.StatusCode(&mut status);row["statusHresult"]=json!(r.as_ref().map(|_|0).unwrap_or_else(|e|e.code().0));row["status"]=json!(status);},Err(e)=>row["responseHresult"]=json!(e.code().0)};
                    responses.record(row);
                }
                Ok(())
            })),&mut token);log.record(json!({"event":"response-listener-installed","hresult":r.as_ref().map(|_|0).unwrap_or_else(|e|e.code().0)}));},
            Err(e)=>log.record(json!({"event":"response-api-error","hresult":e.code().0})),
        }
        log.record(json!({"event":"host-diagnostics-ready"}));
    });
    if let Err(e)=result{errors.record(json!({"event":"with-webview-error","error":e.to_string()}));}
}

#[cfg(not(windows))]
pub fn attach(_: &tauri::WebviewWindow, _: HostDiagnostics) {}
