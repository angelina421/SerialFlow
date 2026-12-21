mod port_names;

use super::{
    FlowControl, Parity, SerialError, SerialPortInfo, SerialRead, SerialSettings, SerialSignal,
};
use std::{
    fs::{File, OpenOptions},
    io::{self, Read},
    os::windows::{fs::OpenOptionsExt, io::AsRawHandle},
};
use windows_sys::Win32::{
    Devices::Communication::{
        ClearCommBreak, EscapeCommFunction, GetCommPorts, GetCommState, SetCommBreak, SetCommState,
        CLRBREAK, CLRDTR, CLRRTS, DCB, EVENPARITY, NOPARITY, ODDPARITY, ONESTOPBIT, SETBREAK,
        SETDTR, SETRTS, TWOSTOPBITS,
    },
    Devices::Communication::{
        ClearCommError, SetCommTimeouts, SetupComm, CE_OVERRUN, CE_RXOVER, COMMTIMEOUTS, COMSTAT,
    },
    Foundation::{ERROR_FILE_NOT_FOUND, ERROR_MORE_DATA, ERROR_SUCCESS},
};

pub(super) fn list_ports() -> Result<Vec<SerialPortInfo>, SerialError> {
    const MAX_PORTS: u32 = 4096;
    let mut numbers = vec![0; 32];
    loop {
        let mut found = 0;
        // Win32 writes at most the supplied number of elements and reports the required count.
        let result =
            unsafe { GetCommPorts(numbers.as_mut_ptr(), numbers.len() as u32, &mut found) };
        match result {
            ERROR_SUCCESS => {
                numbers.truncate(found as usize);
                numbers.retain(|number| *number > 0);
                numbers.sort_unstable();
                numbers.dedup();
                let mut names = port_names::port_names();
                return Ok(numbers
                    .into_iter()
                    .map(|number| {
                        let port = format!("COM{number}");
                        let device_name = names.remove(&port);
                        SerialPortInfo { port, device_name }
                    })
                    .collect());
            }
            ERROR_FILE_NOT_FOUND => return Ok(Vec::new()),
            ERROR_MORE_DATA if found <= MAX_PORTS && found as usize > numbers.len() => {
                numbers.resize(found as usize, 0);
            }
            code => {
                return Err(SerialError::io(
                    "scanFailed",
                    &io::Error::from_raw_os_error(code as i32),
                ))
            }
        }
    }
}

pub(super) fn open_port(settings: &SerialSettings) -> Result<File, SerialError> {
    // Exclusive OPEN_EXISTING. File owns the handle, including every error path below.
    let port = OpenOptions::new()
        .read(true)
        .write(true)
        .share_mode(0)
        .open(format!(r"\\.\{}", settings.port))
        .map_err(|error| {
            let kind = match error.raw_os_error() {
                Some(5 | 32) => "portBusy",
                Some(2 | 3 | 1167) => "portMissing",
                _ => "openFailed",
            };
            SerialError::io(kind, &error)
        })?;

    let handle = port.as_raw_handle();
    let mut dcb = DCB {
        DCBlength: size_of::<DCB>() as u32,
        ..DCB::default()
    };
    // The raw handle stays valid via port and dcb is initialized for the Win32 call.
    if unsafe { GetCommState(handle, &mut dcb) } == 0 {
        return Err(SerialError::io(
            "configureFailed",
            &io::Error::last_os_error(),
        ));
    }
    configure(&mut dcb, settings);
    if unsafe { SetCommState(handle, &dcb) } == 0 {
        return Err(SerialError::io(
            "configureFailed",
            &io::Error::last_os_error(),
        ));
    }
    let timeouts = COMMTIMEOUTS {
        // MAXDWORD with zero totals returns the bytes already queued by the driver.
        ReadIntervalTimeout: u32::MAX,
        ReadTotalTimeoutMultiplier: 0,
        ReadTotalTimeoutConstant: 0,
        WriteTotalTimeoutMultiplier: 0,
        WriteTotalTimeoutConstant: 1_500,
    };
    // Queue sizes are hints to the driver; some adapters ignore them.
    unsafe { SetupComm(handle, 65_536, 16_384) };
    if unsafe { SetCommTimeouts(handle, &timeouts) } == 0 {
        return Err(SerialError::io(
            "configureFailed",
            &io::Error::last_os_error(),
        ));
    }
    Ok(port)
}

pub(super) fn read_available(mut port: &File) -> io::Result<SerialRead> {
    const MAX_READ_BYTES: usize = 16 * 1024;
    let mut errors = 0;
    let mut status = COMSTAT::default();
    // Query queued bytes and overrun flags before allocating or calling ReadFile.
    if unsafe { ClearCommError(port.as_raw_handle(), &mut errors, &mut status) } == 0 {
        return Err(io::Error::last_os_error());
    }
    let overrun = errors & (CE_OVERRUN | CE_RXOVER) != 0;
    let mut bytes = vec![0; (status.cbInQue as usize).min(MAX_READ_BYTES)];
    if bytes.is_empty() {
        return Ok(SerialRead {
            bytes,
            overrun,
            ..Default::default()
        });
    }
    let count = match port.read(&mut bytes) {
        Ok(count) => count,
        Err(error)
            if matches!(
                error.kind(),
                io::ErrorKind::TimedOut | io::ErrorKind::WouldBlock | io::ErrorKind::Interrupted
            ) =>
        {
            0
        }
        Err(error) => return Err(error),
    };
    bytes.truncate(count);
    Ok(SerialRead {
        bytes,
        overrun,
        ..Default::default()
    })
}

pub(super) fn set_signal(
    port: &File,
    signal: SerialSignal,
    enabled: bool,
) -> Result<(), SerialError> {
    // Use the dedicated break API first. Some drivers only accept the escape form.
    let handle = port.as_raw_handle();
    if matches!(signal, SerialSignal::Break) {
        // The caller holds the port lock and borrows the live file for both calls.
        let ok = unsafe {
            if enabled {
                SetCommBreak(handle)
            } else {
                ClearCommBreak(handle)
            }
        };
        if ok != 0 {
            return Ok(());
        }
    }
    let action = match (signal, enabled) {
        (SerialSignal::Dtr, true) => SETDTR,
        (SerialSignal::Dtr, false) => CLRDTR,
        (SerialSignal::Rts, true) => SETRTS,
        (SerialSignal::Rts, false) => CLRRTS,
        (SerialSignal::Break, true) => SETBREAK,
        (SerialSignal::Break, false) => CLRBREAK,
    };
    // The borrowed file owns the live handle for the duration of the driver call.
    if unsafe { EscapeCommFunction(handle, action) } == 0 {
        return Err(SerialError::io("signalFailed", &io::Error::last_os_error()));
    }
    Ok(())
}

fn configure(dcb: &mut DCB, settings: &SerialSettings) {
    const BINARY: u32 = 1;
    const PARITY_CHECK: u32 = 1 << 1;
    const CTS_OUTPUT: u32 = 1 << 2;
    const XON_XOFF: u32 = (1 << 8) | (1 << 9);
    const RTS_HANDSHAKE: u32 = 2 << 12;

    dcb.BaudRate = settings.baud_rate;
    dcb.ByteSize = settings.data_bits;
    dcb.StopBits = if settings.stop_bits == 1 {
        ONESTOPBIT
    } else {
        TWOSTOPBITS
    };
    dcb.Parity = match settings.parity {
        Parity::None => NOPARITY,
        Parity::Even => EVENPARITY,
        Parity::Odd => ODDPARITY,
    };
    // Set all defined flags explicitly so prior programs cannot leave hidden flow control active.
    dcb._bitfield = BINARY
        | if dcb.Parity != NOPARITY {
            PARITY_CHECK
        } else {
            0
        };
    dcb._bitfield |= match settings.flow_control {
        FlowControl::None => 0,
        FlowControl::Software => XON_XOFF,
        FlowControl::Hardware => CTS_OUTPUT | RTS_HANDSHAKE,
    };
    dcb.XonChar = 0x11;
    dcb.XoffChar = 0x13;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scan_reports_unique_sorted_ports() {
        let ports = list_ports().unwrap();
        let numbers: Vec<u32> = ports
            .iter()
            .map(|info| info.port[3..].parse().unwrap())
            .collect();
        assert!(numbers.windows(2).all(|pair| pair[0] < pair[1]));
        println!("Enumerated COM ports: {ports:?}");
    }

    #[test]
    fn config_replaces_previous_line_and_flow_settings() {
        let mut dcb = DCB {
            _bitfield: u32::MAX,
            ..DCB::default()
        };
        let mut settings = SerialSettings {
            port: "COM19".into(),
            baud_rate: 921_600,
            data_bits: 7,
            stop_bits: 2,
            parity: Parity::Even,
            flow_control: FlowControl::Hardware,
        };
        configure(&mut dcb, &settings);
        assert_eq!(dcb.BaudRate, 921_600);
        assert_eq!(dcb.ByteSize, 7);
        assert_eq!(dcb.StopBits, TWOSTOPBITS);
        assert_eq!(dcb.Parity, EVENPARITY);
        assert_eq!(dcb._bitfield, 0x2007);
        settings.flow_control = FlowControl::Software;
        configure(&mut dcb, &settings);
        assert_eq!(dcb._bitfield, 0x303);
        settings.flow_control = FlowControl::None;
        configure(&mut dcb, &settings);
        assert_eq!(dcb._bitfield, 0x3);
    }
}
