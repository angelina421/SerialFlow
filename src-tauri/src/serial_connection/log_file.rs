use super::{require_main, SerialError};
use tauri::WebviewWindow;

const MAX_LOG_BYTES: usize = 2 * 1024 * 1024;

#[tauri::command]
pub async fn serial_save_log(window: WebviewWindow, contents: String) -> Result<bool, SerialError> {
    require_main(&window)?;
    if contents.is_empty() || contents.len() > MAX_LOG_BYTES {
        return Err(SerialError::new("invalidPayload"));
    }
    #[cfg(windows)]
    {
        let owner = window
            .hwnd()
            .map_err(|_| SerialError::new("unavailable"))?
            .0 as usize;
        tauri::async_runtime::spawn_blocking(move || {
            let Some(path) = choose_path(owner, false)? else {
                return Ok(false);
            };
            std::fs::write(path, contents)
                .map_err(|error| SerialError::io("saveFailed", &error))?;
            Ok(true)
        })
        .await
        .map_err(|_| SerialError::new("unavailable"))?
    }
    #[cfg(not(windows))]
    Err(SerialError::new("unsupported"))
}

#[cfg(windows)]
pub(super) fn choose_path(
    owner: usize,
    binary: bool,
) -> Result<Option<std::path::PathBuf>, SerialError> {
    use std::{ffi::OsString, os::windows::ffi::OsStringExt};
    use windows_sys::{
        core::w,
        Win32::UI::Controls::Dialogs::{
            CommDlgExtendedError, GetSaveFileNameW, OFN_EXPLORER, OFN_NOCHANGEDIR,
            OFN_NOREADONLYRETURN, OFN_OVERWRITEPROMPT, OFN_PATHMUSTEXIST, OPENFILENAMEW,
        },
    };

    let mut name = [0_u16; 32_768];
    let suggested = if binary {
        "serialflow-rx.bin"
    } else {
        "serialflow-log.txt"
    };
    for (slot, unit) in name.iter_mut().zip(suggested.encode_utf16()) {
        *slot = unit;
    }
    let mut dialog = OPENFILENAMEW {
        lStructSize: size_of::<OPENFILENAMEW>() as u32,
        hwndOwner: owner as _,
        lpstrFilter: if binary {
            w!("Binary files (*.bin)\0*.bin\0All files (*.*)\0*.*\0")
        } else {
            w!("Text files (*.txt)\0*.txt\0All files (*.*)\0*.*\0")
        },
        nFilterIndex: 1,
        lpstrDefExt: if binary { w!("bin") } else { w!("txt") },
        lpstrFile: name.as_mut_ptr(),
        nMaxFile: name.len() as u32,
        Flags: OFN_EXPLORER
            | OFN_NOCHANGEDIR
            | OFN_NOREADONLYRETURN
            | OFN_OVERWRITEPROMPT
            | OFN_PATHMUSTEXIST,
        ..OPENFILENAMEW::default()
    };
    // The dialog borrows this buffer, and the chosen path never crosses IPC.
    if unsafe { GetSaveFileNameW(&mut dialog) } == 0 {
        let code = unsafe { CommDlgExtendedError() };
        return if code == 0 {
            Ok(None)
        } else {
            Err(SerialError {
                kind: "saveFailed",
                os_code: Some(code as i32),
            })
        };
    }
    let end = name
        .iter()
        .position(|unit| *unit == 0)
        .unwrap_or(name.len());
    Ok(Some(OsString::from_wide(&name[..end]).into()))
}
