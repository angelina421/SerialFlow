use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs::File,
    io,
    sync::{Arc, Mutex},
};
use tauri::{Manager, WebviewWindow};

mod network;
mod virtual_pair;
#[cfg(windows)]
mod windows;
use virtual_pair::{Endpoint, Pair, PORTS};

pub mod capture;
pub mod log_file;

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
enum Parity {
    None,
    Even,
    Odd,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
enum FlowControl {
    None,
    Software,
    Hardware,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SerialSettings {
    port: String,
    baud_rate: u32,
    data_bits: u8,
    stop_bits: u8,
    parity: Parity,
    flow_control: FlowControl,
}

impl SerialSettings {
    fn validate(&self) -> Result<(), SerialError> {
        let physical = self.port.strip_prefix("COM").is_some_and(|port| {
            port.parse::<u32>()
                .is_ok_and(|number| number != 0 && number.to_string() == port)
        });
        if (!physical
            && !PORTS.contains(&self.port.as_str())
            && network::Address::parse(&self.port).is_none())
            || !(1..=4_000_000).contains(&self.baud_rate)
            || !(5..=8).contains(&self.data_bits)
            || !matches!(self.stop_bits, 1 | 2)
            || (self.data_bits == 5 && self.stop_bits == 2)
        {
            return Err(SerialError::new("invalidSettings"));
        }
        Ok(())
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SerialError {
    kind: &'static str,
    os_code: Option<i32>,
}

impl SerialError {
    fn new(kind: &'static str) -> Self {
        Self {
            kind,
            os_code: None,
        }
    }

    fn io(kind: &'static str, error: &io::Error) -> Self {
        Self {
            kind,
            os_code: error.raw_os_error(),
        }
    }
}

#[derive(Default)]
pub struct SerialConnection(Mutex<Connections>);

type PortHandle = Arc<Mutex<Option<OpenPort>>>;

#[derive(Default)]
struct Connections {
    pair: Pair,
    ports: BTreeMap<String, PortHandle>,
    next_session_id: u64,
}

fn port_lock_error<T>(_: std::sync::PoisonError<T>) -> SerialError {
    SerialError::new("unavailable")
}

enum Transport {
    Physical(File),
    Virtual(Endpoint),
    Network(network::Socket),
}

struct OpenPort {
    parser: crate::regex_parser::Branches,
    tx_parser: crate::regex_parser::Branches,
    capture: capture::Capture,
    // Closing the connection drops this handle and releases the exclusive port.
    transport: Transport,
    settings: SerialSettings,
    signals: SerialSignals,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SerialPortInfo {
    port: String,
    device_name: Option<String>,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SerialSignal {
    Dtr,
    Rts,
    Break,
}

#[derive(Clone, Copy, Default, Serialize)]
pub struct SerialSignals {
    dtr: bool,
    rts: bool,
    #[serde(rename = "break")]
    break_active: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SerialSnapshot {
    ports: Vec<SerialPortInfo>,
    sessions: Vec<SerialSession>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SerialSession {
    session_id: String,
    connection: SerialSettings,
    signals: SerialSignals,
}

impl SerialConnection {
    pub fn close(&self) -> Result<(), SerialError> {
        let ports = std::mem::take(&mut self.0.lock().map_err(port_lock_error)?.ports);
        for (_, port) in ports {
            port.lock().map_err(port_lock_error)?.take();
        }
        Ok(())
    }

    fn handle(&self, session_id: &str) -> Result<PortHandle, SerialError> {
        self.0
            .lock()
            .map_err(port_lock_error)?
            .ports
            .get(session_id)
            .cloned()
            .ok_or_else(|| SerialError::new("notConnected"))
    }

    fn remove(&self, session_id: &str) -> Result<(), SerialError> {
        self.0
            .lock()
            .map_err(port_lock_error)?
            .ports
            .remove(session_id);
        Ok(())
    }

    fn close_session(&self, session_id: &str) -> Result<(), SerialError> {
        let handle = self.handle(session_id)?;
        handle.lock().map_err(port_lock_error)?.take();
        self.remove(session_id)
    }
}

fn connected_port(slot: &mut Option<OpenPort>) -> Result<&mut OpenPort, SerialError> {
    slot.as_mut()
        .ok_or_else(|| SerialError::new("notConnected"))
}

fn require_main(window: &WebviewWindow) -> Result<(), SerialError> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err(SerialError::new("unavailable"))
    }
}

#[tauri::command]
pub async fn serial_list(window: WebviewWindow) -> Result<SerialSnapshot, SerialError> {
    require_main(&window)?;
    #[cfg(windows)]
    {
        let app = window.app_handle().clone();
        tauri::async_runtime::spawn_blocking(move || {
            let mut ports = windows::list_ports()?;
            ports.extend(PORTS.iter().enumerate().map(|(i, name)| SerialPortInfo {
                port: name.to_string(),
                device_name: Some(format!("SerialFlow · {} ↔ {}", name, PORTS[1 - i])),
            }));
            let state = app.state::<SerialConnection>();
            // Snapshot the registry first, then inspect ports independently.
            let handles = state.0.lock().map_err(port_lock_error)?.ports.clone();
            let mut sessions = Vec::new();
            for (session_id, handle) in handles {
                if let Some(port) = handle.lock().map_err(port_lock_error)?.as_ref() {
                    sessions.push(SerialSession {
                        session_id,
                        connection: port.settings.clone(),
                        signals: port.signals,
                    });
                }
            }
            Ok(SerialSnapshot { ports, sessions })
        })
        .await
        .map_err(|_| SerialError::new("unavailable"))?
    }
    #[cfg(not(windows))]
    Err(SerialError::new("unsupported"))
}

#[tauri::command]
pub async fn serial_open(
    window: WebviewWindow,
    settings: SerialSettings,
) -> Result<String, SerialError> {
    require_main(&window)?;
    settings.validate()?;
    #[cfg(windows)]
    {
        let app = window.app_handle().clone();
        // Open can block in a driver. Keep the handle in managed state and serialize opens.
        tauri::async_runtime::spawn_blocking(move || {
            // Windows opens each COM device exclusively. Driver calls run outside
            // the registry lock so opening another port cannot delay active I/O.
            let connection = app.state::<SerialConnection>();
            let transport =
                if let Some(index) = PORTS.iter().position(|name| *name == settings.port) {
                    let pair = connection.0.lock().map_err(port_lock_error)?.pair.clone();
                    Transport::Virtual(pair.open(index)?)
                } else if let Some(address) = network::Address::parse(&settings.port) {
                    Transport::Network(
                        address
                            .open()
                            .map_err(|e| SerialError::io("networkOpen", &e))?,
                    )
                } else {
                    Transport::Physical(windows::open_port(&settings)?)
                };
            let mut registry = connection.0.lock().map_err(port_lock_error)?;
            let id = registry.next_session_id.to_string();
            registry.next_session_id = registry
                .next_session_id
                .checked_add(1)
                .ok_or_else(|| SerialError::new("unavailable"))?;
            registry.ports.insert(
                id.clone(),
                Arc::new(Mutex::new(Some(OpenPort {
                    parser: Default::default(),
                    tx_parser: Default::default(),
                    capture: Default::default(),
                    transport,
                    signals: SerialSignals::default(),
                    settings,
                }))),
            );
            Ok(id)
        })
        .await
        .map_err(|_| SerialError::new("unavailable"))?
    }
    #[cfg(not(windows))]
    {
        Err(SerialError::new("unsupported"))
    }
}

#[tauri::command]
pub async fn serial_close(window: WebviewWindow, session_id: String) -> Result<(), SerialError> {
    require_main(&window)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<SerialConnection>().close_session(&session_id)
    })
    .await
    .map_err(|_| SerialError::new("unavailable"))?
}

#[cfg(any(windows, test))]
fn break_pulse(
    signals: &mut SerialSignals,
    mut set: impl FnMut(bool) -> Result<(), SerialError>,
) -> Result<(), SerialError> {
    set(true)?;
    signals.break_active = true;
    std::thread::sleep(std::time::Duration::from_millis(250));
    // A failed release must leave writes blocked until a manual clear succeeds.
    set(false).map_err(|error| SerialError {
        kind: "breakReleaseFailed",
        ..error
    })?;
    signals.break_active = false;
    Ok(())
}

#[tauri::command]
pub async fn serial_set_signal(
    window: WebviewWindow,
    session_id: String,
    signal: SerialSignal,
    enabled: bool,
    pulse: Option<bool>,
) -> Result<SerialSignals, SerialError> {
    require_main(&window)?;
    #[cfg(windows)]
    {
        let app = window.app_handle().clone();
        tauri::async_runtime::spawn_blocking(move || {
            let state = app.state::<SerialConnection>();
            let handle = state.handle(&session_id)?;
            let mut open = handle.lock().map_err(port_lock_error)?;
            let port = connected_port(&mut open)?;
            if matches!(port.transport, Transport::Network(_)) {
                return Err(SerialError::new("signalFailed"));
            }
            // RTS belongs to the driver while hardware handshaking is in effect.
            if matches!(signal, SerialSignal::Rts)
                && matches!(port.settings.flow_control, FlowControl::Hardware)
            {
                return Err(SerialError::new("signalFailed"));
            }
            if pulse.unwrap_or(false) {
                if !matches!(signal, SerialSignal::Break) || !enabled || port.signals.break_active {
                    return Err(SerialError::new("invalidPayload"));
                }
                // Serialize writes and close with the pulse, independent of the WebView lifetime.
                let transport = &port.transport;
                break_pulse(&mut port.signals, |level| match transport {
                    Transport::Physical(file) => {
                        windows::set_signal(file, SerialSignal::Break, level)
                    }
                    Transport::Virtual(_) => Ok(()),
                    Transport::Network(_) => Err(SerialError::new("signalFailed")),
                })?;
                return Ok(port.signals);
            }
            if let Transport::Physical(file) = &port.transport {
                windows::set_signal(file, signal, enabled)?;
            }
            match signal {
                SerialSignal::Dtr => port.signals.dtr = enabled,
                SerialSignal::Rts => port.signals.rts = enabled,
                SerialSignal::Break => port.signals.break_active = enabled,
            }
            Ok(port.signals)
        })
        .await
        .map_err(|_| SerialError::new("unavailable"))?
    }
    #[cfg(not(windows))]
    {
        let _ = (session_id, signal, enabled, pulse);
        Err(SerialError::new("unsupported"))
    }
}

const MAX_WRITE_BYTES: usize = 4096;

#[derive(Default, Serialize)]
pub struct SerialRead {
    #[serde(skip)]
    message_ends: Option<Vec<usize>>,
    #[serde(rename = "receivedAt", skip_serializing_if = "Option::is_none")]
    received_at: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    peer: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    parsed: Option<crate::regex_parser::Batch>,
    #[serde(skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    outputs: crate::regex_parser::Outputs,
    #[serde(skip_serializing_if = "Option::is_none")]
    capture: Option<capture::CaptureInfo>,
    bytes: Vec<u8>,
    overrun: bool,
}

#[tauri::command]
pub async fn serial_read(
    window: WebviewWindow,
    session_id: String,
    rule: Option<crate::regex_parser::Rule>,
    rules: Option<crate::regex_parser::Rules>,
) -> Result<SerialRead, SerialError> {
    require_main(&window)?;
    #[cfg(windows)]
    {
        let app = window.app_handle().clone();
        tauri::async_runtime::spawn_blocking(move || {
            let state = app.state::<SerialConnection>();
            let handle = state.handle(&session_id)?;
            let mut open = handle.lock().map_err(port_lock_error)?;
            let port = connected_port(&mut open)?;
            let mut rules = rules.unwrap_or_default();
            if let Some(rule) = rule {
                rules.insert(String::new(), rule);
            }
            port.parser
                .configure(&rules)
                .map_err(|_| SerialError::new("invalidPayload"))?;
            let read = match &mut port.transport {
                Transport::Physical(file) => windows::read_available(file),
                Transport::Virtual(endpoint) => Ok(endpoint.read()?),
                Transport::Network(socket) => socket.read(),
            };
            match read {
                Ok(mut batch) => {
                    // Timestamp the completed read before parsing.
                    if !batch.bytes.is_empty() {
                        batch.received_at = std::time::SystemTime::now()
                            .duration_since(std::time::UNIX_EPOCH)
                            .ok()
                            .map(|elapsed| elapsed.as_millis() as u64);
                    }
                    // Drop partial frames when a TCP client leaves the listener.
                    if batch.peer.as_deref() == Some("") {
                        port.parser = Default::default();
                        port.tx_parser = Default::default();
                    }
                    port.capture.record(&batch.bytes, batch.overrun);
                    batch.capture = port.capture.info();
                    batch.outputs = port.parser.receive(
                        &batch.bytes,
                        batch.overrun,
                        batch.message_ends.as_deref(),
                        &mut batch.received_at,
                        std::time::Instant::now(),
                    );
                    drop(open);
                    batch.parsed = batch.outputs.remove("");
                    Ok(batch)
                }
                Err(error) => {
                    let kind = if matches!(port.transport, Transport::Network(_)) {
                        "networkClosed"
                    } else {
                        "readFailed"
                    };
                    open.take();
                    drop(open);
                    state.remove(&session_id)?;
                    Err(SerialError::io(kind, &error))
                }
            }
        })
        .await
        .map_err(|_| SerialError::new("unavailable"))?
    }
    #[cfg(not(windows))]
    {
        let _ = (session_id, rule, rules);
        Err(SerialError::new("unsupported"))
    }
}

#[derive(Serialize)]
#[serde(untagged)]
pub enum WriteResult {
    Count(usize),
    Parsed {
        written: usize,
        outputs: crate::regex_parser::Outputs,
    },
}

#[tauri::command]
pub async fn serial_write(
    window: WebviewWindow,
    session_id: String,
    bytes: Vec<u8>,
    rules: Option<crate::regex_parser::Rules>,
    complete: Option<bool>,
) -> Result<WriteResult, SerialError> {
    require_main(&window)?;
    validate_write(&bytes)?;
    #[cfg(windows)]
    {
        use std::io::Write;
        let app = window.app_handle().clone();
        tauri::async_runtime::spawn_blocking(move || {
            let state = app.state::<SerialConnection>();
            let handle = state.handle(&session_id)?;
            let mut open = handle.lock().map_err(port_lock_error)?;
            let port = connected_port(&mut open)?;
            if port.signals.break_active {
                return Err(SerialError::new("breakActive"));
            }
            // Report only the bytes reported by the driver. Retrying after a timeout
            // could duplicate the prefix that was already accepted.
            let rules = rules.unwrap_or_default();
            port.tx_parser
                .configure(&rules)
                .map_err(|_| SerialError::new("invalidPayload"))?;
            let written = match &mut port.transport {
                Transport::Physical(file) => file
                    .write(&bytes)
                    .map_err(|error| SerialError::io("writeFailed", &error))?,
                Transport::Virtual(endpoint) => endpoint.write(&bytes, complete.unwrap_or(true))?,
                Transport::Network(socket) => socket
                    .write(&bytes)
                    .map_err(|e| SerialError::io("networkWrite", &e))?,
            };
            let outputs = port.tx_parser.feed_tx(
                &bytes[..written],
                complete.unwrap_or(true) || written != bytes.len(),
            );
            drop(open);
            if rules.is_empty() {
                return Ok(WriteResult::Count(written));
            }
            Ok(WriteResult::Parsed { written, outputs })
        })
        .await
        .map_err(|_| SerialError::new("unavailable"))?
    }
    #[cfg(not(windows))]
    {
        let _ = (session_id, rules, complete);
        Err(SerialError::new("unsupported"))
    }
}

fn validate_write(bytes: &[u8]) -> Result<(), SerialError> {
    if (1..=MAX_WRITE_BYTES).contains(&bytes.len()) {
        Ok(())
    } else {
        Err(SerialError::new("invalidPayload"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn break_pulse_tracks_driver_state_even_on_failure() {
        let mut signals = SerialSignals::default();
        let mut levels = Vec::new();
        break_pulse(&mut signals, |level| {
            levels.push(level);
            Ok(())
        })
        .unwrap();
        assert_eq!(levels, [true, false]);
        assert!(!signals.break_active);
        assert!(break_pulse(&mut signals, |_| Err(SerialError::new("signalFailed"))).is_err());
        assert!(!signals.break_active);
        let error = break_pulse(&mut signals, |level| {
            if level {
                Ok(())
            } else {
                Err(SerialError::io(
                    "signalFailed",
                    &io::Error::from_raw_os_error(31),
                ))
            }
        })
        .unwrap_err();
        assert_eq!(error.kind, "breakReleaseFailed");
        assert_eq!(error.os_code, Some(31));
        assert!(signals.break_active);
    }

    #[test]
    fn closing_one_serial_session_leaves_the_other_operable() {
        let state = SerialConnection::default();
        let fixture = std::env::current_exe().unwrap();
        for (id, com) in [("1", "COM1"), ("2", "COM2")] {
            let port = OpenPort {
                parser: Default::default(),
                tx_parser: Default::default(),
                capture: Default::default(),
                transport: Transport::Physical(File::open(&fixture).unwrap()),
                settings: settings(com),
                signals: SerialSignals::default(),
            };
            state
                .0
                .lock()
                .unwrap()
                .ports
                .insert(id.into(), Arc::new(Mutex::new(Some(port))));
        }
        let pending = state.handle("1").unwrap();
        state.close_session("1").unwrap();
        assert!(state.handle("1").is_err());
        assert!(connected_port(&mut pending.lock().unwrap()).is_err());
        let remaining = state.handle("2").unwrap();
        assert_eq!(
            connected_port(&mut remaining.lock().unwrap())
                .unwrap()
                .settings
                .port,
            "COM2"
        );
        state.close().unwrap();
        assert!(connected_port(&mut remaining.lock().unwrap()).is_err());
    }

    fn settings(port: &str) -> SerialSettings {
        SerialSettings {
            port: port.into(),
            baud_rate: 115_200,
            data_bits: 8,
            stop_bits: 1,
            parity: Parity::None,
            flow_control: FlowControl::None,
        }
    }

    #[test]
    fn accepts_only_canonical_com_names() {
        for valid in ["COM1", "COM19", "COM255", "VCOM1", "VCOM2"] {
            assert!(settings(valid).validate().is_ok(), "{valid}");
        }
        for invalid in [
            "VCOM3",
            "VCOM01",
            "COM0",
            "COM+1",
            "COM01",
            "COM1 ",
            "COM",
            "COM4294967296",
            "C:/file",
        ] {
            assert!(settings(invalid).validate().is_err(), "{invalid}");
        }
    }

    #[test]
    fn validates_line_settings() {
        let mut config = settings("COM3");
        config.baud_rate = 0;
        assert!(config.validate().is_err());
        config.baud_rate = 921_600;
        config.data_bits = 5;
        config.stop_bits = 2;
        assert!(config.validate().is_err());
        config.data_bits = 6;
        assert!(config.validate().is_ok());
    }

    #[test]
    fn validates_write_length() {
        assert!(validate_write(&[]).is_err());
        assert!(validate_write(&[0]).is_ok());
        assert!(validate_write(&[0; MAX_WRITE_BYTES]).is_ok());
        assert!(validate_write(&[0; MAX_WRITE_BYTES + 1]).is_err());
    }
}
