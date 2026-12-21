#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod regex_parser;
mod serial_connection;

use std::process::ExitCode;
use tauri::Manager;

fn main() -> ExitCode {
    let app = tauri::Builder::default()
        .manage(serial_connection::SerialConnection::default())
        .invoke_handler(tauri::generate_handler![
            regex_parser::regex_preview,
            regex_parser::example::regex_example,
            regex_parser::validate_workflow,
            serial_connection::serial_list,
            serial_connection::serial_open,
            serial_connection::serial_close,
            serial_connection::serial_set_signal,
            serial_connection::serial_read,
            serial_connection::serial_write,
            serial_connection::log_file::serial_save_log,
            serial_connection::capture::serial_capture,
        ])
        .build(tauri::generate_context!());

    match app {
        Ok(app) => {
            app.run(|handle, event| {
                if matches!(event, tauri::RunEvent::Exit) {
                    if let Err(error) = handle
                        .state::<serial_connection::SerialConnection>()
                        .close()
                    {
                        eprintln!("Failed to close serial port on exit: {error:?}");
                    }
                }
            });
            ExitCode::SUCCESS
        }
        Err(error) => {
            eprintln!("Failed to start SerialFlow: {error}");
            ExitCode::FAILURE
        }
    }
}
