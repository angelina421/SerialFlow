use super::{require_main, SerialConnection, SerialError};
use serde::Serialize;
use std::fs::File;
use std::io::{self, Write};
use std::path::Path;
use tauri::{Manager, WebviewWindow};

#[derive(Default)]
pub(super) struct Capture {
    file: Option<File>,
    name: String,
    written: u64,
    failed: bool,
    loss: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureInfo {
    name: String,
    bytes: String,
    active: bool,
    failed: bool,
    loss: bool,
}

impl Capture {
    fn start(&mut self, path: &Path) -> Result<(), SerialError> {
        if self.file.is_some() {
            return Err(SerialError::new("captureActive"));
        }
        let mut options = File::options();
        options.write(true).create(true).truncate(true);
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            use windows_sys::Win32::Storage::FileSystem::FILE_SHARE_READ;
            // Other processes may inspect the recording but must not truncate it.
            options.share_mode(FILE_SHARE_READ);
        }
        let file = options
            .open(path)
            .map_err(|e| SerialError::io("saveFailed", &e))?;
        *self = Self {
            file: Some(file),
            name: path
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned(),
            ..Self::default()
        };
        Ok(())
    }

    pub(super) fn info(&self) -> Option<CaptureInfo> {
        if self.name.is_empty() {
            return None;
        }
        Some(CaptureInfo {
            name: self.name.clone(),
            bytes: self.written.to_string(),
            active: self.file.is_some(),
            failed: self.failed,
            loss: self.loss,
        })
    }

    // Count only accepted bytes. On a partial write followed by an error, close
    // the file and keep the prefix; the same bytes must never be replayed.
    pub(super) fn record(&mut self, mut bytes: &[u8], overrun: bool) {
        let Some(file) = self.file.as_mut() else {
            return;
        };
        self.loss |= overrun;
        while !bytes.is_empty() {
            match file.write(bytes) {
                Ok(n) if n > 0 => {
                    self.written += n as u64;
                    bytes = &bytes[n..];
                }
                Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
                _ => {
                    self.failed = true;
                    self.file = None;
                    break;
                }
            }
        }
    }

    pub(super) fn stop(&mut self) {
        if let Some(file) = self.file.take() {
            self.failed |= file.sync_data().is_err();
        }
    }
}

#[tauri::command]
pub async fn serial_capture(
    window: WebviewWindow,
    session_id: String,
    start: bool,
) -> Result<Option<CaptureInfo>, SerialError> {
    require_main(&window)?;
    #[cfg(windows)]
    {
        let app = window.app_handle().clone();
        let owner = window
            .hwnd()
            .map_err(|_| SerialError::new("unavailable"))?
            .0 as usize;
        tauri::async_runtime::spawn_blocking(move || {
            let state = app.state::<SerialConnection>();
            {
                let handle = state.handle(&session_id)?;
                let mut open = handle.lock().map_err(super::port_lock_error)?;
                let capture = &mut super::connected_port(&mut open)?.capture;
                if !start {
                    capture.stop();
                    return Ok(capture.info());
                }
                if capture.file.is_some() {
                    return Err(SerialError::new("captureActive"));
                }
            }
            // The picker can stay open while serial reads, sends or disconnects continue.
            let Some(path) = super::log_file::choose_path(owner, true)? else {
                return Ok(None);
            };
            let handle = state.handle(&session_id)?;
            let mut open = handle.lock().map_err(super::port_lock_error)?;
            let capture = &mut super::connected_port(&mut open)?.capture;
            capture.start(&path)?;
            Ok(capture.info())
        })
        .await
        .map_err(|_| SerialError::new("unavailable"))?
    }
    #[cfg(not(windows))]
    {
        let _ = (session_id, start);
        Err(SerialError::new("unsupported"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn capture_preserves_binary_and_stops_at_session_boundary() {
        let path = std::env::temp_dir().join(format!(
            "serialflow-rx-{}-{}.bin",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let mut capture = Capture::default();
        capture.record(b"before", false);
        capture.start(&path).unwrap();
        capture.record(&[0, 255, 13], false);
        assert!(capture.start(&path).is_err());
        capture.record(&[10, 128], true);
        capture.stop();
        capture.record(b"after", false);
        assert_eq!(std::fs::read(&path).unwrap(), [0, 255, 13, 10, 128]);
        let info = capture.info().unwrap();
        assert_eq!(info.bytes, "5");
        assert!(!info.active && !info.failed && info.loss);
        std::fs::remove_file(path).unwrap();
    }
}
