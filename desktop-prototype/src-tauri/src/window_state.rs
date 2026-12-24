use serde_json::{json, Value};
use std::{
    fs, io,
    path::{Path, PathBuf},
    sync::{mpsc, Mutex},
    thread,
    time::Duration,
};
use tauri::{Monitor, WebviewWindow, WindowEvent};

const DEFAULT: (f64, f64) = (1600.0, 900.0);
const FHD: (f64, f64) = (1920.0, 1080.0);

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct State {
    pub width: f64,
    pub height: f64,
    pub maximized: bool,
}

impl State {
    pub fn center(&self, monitor: &Monitor) -> (f64, f64) {
        let area = monitor.work_area();
        let scale = monitor.scale_factor();
        let origin = area.position.to_logical::<f64>(scale);
        let size = area.size.to_logical::<f64>(scale);
        (
            origin.x + (size.width - self.width) / 2.0,
            origin.y + (size.height - self.height) / 2.0,
        )
    }

    fn write(&self, path: &Path) -> io::Result<()> {
        let temp = path.with_extension(format!("{}.tmp", std::process::id()));
        let data = json!({
            "version": 1, "firstLaunchDone": true, "width": self.width,
            "height": self.height, "maximized": self.maximized
        });
        fs::write(&temp, data.to_string())?;
        fs::rename(temp, path)
    }
}

fn plan(area: Option<(f64, f64)>, saved: Option<&Value>) -> State {
    let (w, h) = area.unwrap_or((f64::INFINITY, f64::INFINITY));
    let (width, height, maximized) = match saved {
        Some(data) => {
            let dimension =
                |key: &str, fallback| data[key].as_f64().filter(|v| *v > 0.0).unwrap_or(fallback);
            (
                dimension("width", DEFAULT.0),
                dimension("height", DEFAULT.1),
                data["maximized"] == true,
            )
        }
        None if area.is_some() && w > FHD.0 && h > FHD.1 => (FHD.0, FHD.1, false),
        None => (DEFAULT.0, DEFAULT.1, area.is_some()),
    };
    State {
        width: width.max(1280.0).min(w),
        height: height.max(720.0).min(h),
        maximized,
    }
}

pub fn startup(path: &Path, monitor: Option<&Monitor>) -> State {
    let area = monitor.map(|m| {
        let size = m.work_area().size.to_logical::<f64>(m.scale_factor());
        (size.width, size.height)
    });
    let saved = fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok());
    plan(
        area,
        saved
            .as_ref()
            .filter(|s| s["version"] == 1 && s["firstLaunchDone"] == true),
    )
}

enum Update {
    Resize(f64, f64),
    Maximize,
    Flush,
    Exit,
}

pub struct Writer {
    sender: mpsc::Sender<Update>,
    worker: Mutex<Option<thread::JoinHandle<()>>>,
}

impl Writer {
    // Only wait after the UI event loop exits. Closing a window can be cancelled.
    pub fn finish(&self) {
        let _ = self.sender.send(Update::Exit);
        if let Some(worker) = self.worker.lock().unwrap().take() {
            let _ = worker.join();
        }
    }
}

fn start_writer(path: PathBuf, mut state: State) -> Writer {
    let (sender, receiver) = mpsc::channel();
    let worker = thread::spawn(move || {
        let mut dirty = true;
        loop {
            let update = if dirty {
                receiver
                    .recv_timeout(Duration::from_millis(250))
                    .unwrap_or(Update::Flush)
            } else {
                receiver.recv().unwrap_or(Update::Exit)
            };
            match update {
                Update::Resize(width, height) => {
                    state = State {
                        width,
                        height,
                        maximized: false,
                    };
                    dirty = true;
                }
                Update::Maximize => {
                    // Keep the restore dimensions, even when closing maximized.
                    state.maximized = true;
                    dirty = true;
                }
                Update::Flush | Update::Exit => {
                    if dirty {
                        if let Err(error) = state.write(&path) {
                            eprintln!("Saving window state: {error}");
                        }
                        dirty = false;
                    }
                    if matches!(update, Update::Exit) {
                        break;
                    }
                }
            }
        }
    });
    Writer {
        sender,
        worker: Mutex::new(Some(worker)),
    }
}

fn snapshot(window: &WebviewWindow) -> tauri::Result<Option<Update>> {
    if window.is_minimized()? {
        return Ok(None);
    }
    if window.is_maximized()? {
        return Ok(Some(Update::Maximize));
    }
    let size = window
        .inner_size()?
        .to_logical::<f64>(window.scale_factor()?);
    Ok((size.width > 0. && size.height > 0.).then_some(Update::Resize(size.width, size.height)))
}

pub fn watch(window: &WebviewWindow, path: PathBuf, state: State) -> Writer {
    let writer = start_writer(path, state);
    let tx = writer.sender.clone();
    let main = window.clone();
    window.on_window_event(move |event| {
        let closing = matches!(event, WindowEvent::CloseRequested { .. });
        if !closing
            && !matches!(
                event,
                WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. }
            )
        {
            return;
        }
        if let Ok(Some(update)) = snapshot(&main) {
            let _ = tx.send(update);
        }
        if closing {
            let _ = tx.send(Update::Flush);
        }
    });
    writer
}

#[cfg(test)]
mod tests {
    use super::*;

    fn check(area: Option<(f64, f64)>, saved: Option<Value>, size: (f64, f64), maximized: bool) {
        let state = plan(area, saved.as_ref());
        assert_eq!(
            (state.width, state.height, state.maximized),
            (size.0, size.1, maximized)
        );
    }

    #[test]
    fn first_large_display() {
        for area in [(2560., 1440.), (3840., 2160.)] {
            check(Some(area), None, FHD, false);
        }
    }

    #[test]
    fn first_fhd_or_laptop() {
        for area in [FHD, (2560., 1080.), (1920., 1200.)] {
            check(Some(area), None, DEFAULT, true);
        }
        check(Some((1366., 680.)), None, (1366., 680.), true);
    }

    #[test]
    fn startup_minimum() {
        check(
            Some(FHD),
            Some(json!({"width":1000,"height":650})),
            (1280., 720.),
            false,
        );
    }

    #[test]
    fn restore_normal_and_maximized() {
        let saved = json!({"width":1700,"height":950});
        check(Some(FHD), Some(saved), (1700., 950.), false);
        check(Some(FHD), Some(json!({"maximized":true})), DEFAULT, true);
        check(
            Some((1200., 700.)),
            Some(json!({"width":1700,"height":950,"maximized":true})),
            (1200., 700.),
            true,
        );
    }

    #[test]
    fn no_monitor() {
        check(None, None, DEFAULT, false);
    }

    #[test]
    fn exit_flushes_latest_restore_size_before_next_startup() {
        let path = std::env::temp_dir().join(format!("jspe-window-{}.json", std::process::id()));
        let writer = start_writer(path.clone(), plan(None, None));
        for event in [
            Update::Resize(1700., 950.),
            Update::Flush,
            Update::Resize(1000., 650.),
            Update::Maximize,
        ] {
            writer.sender.send(event).unwrap();
        }
        writer.finish();
        let saved: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        let restored = startup(&path, None);
        fs::remove_file(path).unwrap();
        assert_eq!(
            saved,
            json!({"version":1, "firstLaunchDone":true, "width":1000., "height":650., "maximized":true})
        );
        assert_eq!(
            restored,
            State {
                width: 1280.,
                height: 720.,
                maximized: true
            }
        );
    }
}
