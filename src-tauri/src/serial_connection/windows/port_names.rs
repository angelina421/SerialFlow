use std::{collections::HashMap, ptr::null_mut};
use windows_sys::{
    core::w,
    Win32::{
        Devices::DeviceAndDriverInstallation::{
            SetupDiDestroyDeviceInfoList, SetupDiEnumDeviceInfo, SetupDiGetClassDevsW,
            SetupDiGetDeviceRegistryPropertyW, SetupDiOpenDevRegKey, DICS_FLAG_GLOBAL,
            DIGCF_PRESENT, DIREG_DEV, GUID_DEVCLASS_PORTS, HDEVINFO, SPDRP_DEVICEDESC,
            SPDRP_FRIENDLYNAME, SP_DEVINFO_DATA,
        },
        Foundation::{ERROR_SUCCESS, INVALID_HANDLE_VALUE},
        System::Registry::{RegCloseKey, RegGetValueW, KEY_QUERY_VALUE, REG_SZ, RRF_RT_REG_SZ},
    },
};

struct DeviceInfoSet(HDEVINFO);

impl Drop for DeviceInfoSet {
    fn drop(&mut self) {
        // The set owns the device records used by every SetupAPI call below.
        unsafe { SetupDiDestroyDeviceInfoList(self.0) };
    }
}

pub(super) fn port_names() -> HashMap<String, String> {
    let mut names = HashMap::new();
    // Only query present devices in the Windows Ports class. This does not open a COM handle.
    let raw = unsafe {
        SetupDiGetClassDevsW(
            &GUID_DEVCLASS_PORTS,
            std::ptr::null(),
            null_mut(),
            DIGCF_PRESENT,
        )
    };
    if raw == INVALID_HANDLE_VALUE as HDEVINFO {
        return names;
    }
    let devices = DeviceInfoSet(raw);
    for index in 0.. {
        let mut device = SP_DEVINFO_DATA {
            cbSize: size_of::<SP_DEVINFO_DATA>() as u32,
            ..Default::default()
        };
        // The sized record is owned by this loop and the set stays alive for the property reads.
        if unsafe { SetupDiEnumDeviceInfo(devices.0, index, &mut device) } == 0 {
            break;
        }
        if let Some(port) = port_number(&devices, &device) {
            let name = [SPDRP_FRIENDLYNAME, SPDRP_DEVICEDESC]
                .into_iter()
                .find_map(|property| {
                    let label = device_label(&devices, &device, property)?;
                    clean_label(&label, &port)
                });
            if let Some(name) = name {
                names.entry(port).or_insert(name);
            }
        }
    }
    names
}

fn port_number(devices: &DeviceInfoSet, device: &SP_DEVINFO_DATA) -> Option<String> {
    // Retrieve the exact port assignment instead of inferring it from the device description.
    let key = unsafe {
        SetupDiOpenDevRegKey(
            devices.0,
            device,
            DICS_FLAG_GLOBAL,
            0,
            DIREG_DEV,
            KEY_QUERY_VALUE,
        )
    };
    if key == INVALID_HANDLE_VALUE {
        return None;
    }
    let mut buffer = [0u16; 32];
    let mut bytes = size_of_val(&buffer) as u32;
    // RegGetValueW respects the buffer length in bytes. The key is released on both paths.
    let status = unsafe {
        let status = RegGetValueW(
            key,
            std::ptr::null(),
            w!("PortName"),
            RRF_RT_REG_SZ,
            null_mut(),
            buffer.as_mut_ptr().cast(),
            &mut bytes,
        );
        RegCloseKey(key);
        status
    };
    (status == ERROR_SUCCESS).then(|| decode_string(&buffer).to_ascii_uppercase())
}

fn device_label(
    devices: &DeviceInfoSet,
    device: &SP_DEVINFO_DATA,
    property: u32,
) -> Option<String> {
    let mut buffer = [0u16; 512];
    let mut kind = 0;
    // A bounded UTF-16 buffer is sufficient for normal device names. Oversize or missing
    // metadata is optional and must not prevent the underlying COM port from being listed.
    let success = unsafe {
        SetupDiGetDeviceRegistryPropertyW(
            devices.0,
            device,
            property,
            &mut kind,
            buffer.as_mut_ptr().cast(),
            size_of_val(&buffer) as u32,
            null_mut(),
        )
    };
    if success == 0 || kind != REG_SZ {
        return None;
    }
    let label = decode_string(&buffer);
    (!label.trim().is_empty()).then_some(label)
}

fn decode_string(buffer: &[u16]) -> String {
    let end = buffer
        .iter()
        .position(|unit| *unit == 0)
        .unwrap_or(buffer.len());
    String::from_utf16_lossy(&buffer[..end])
}

fn clean_label(label: &str, port: &str) -> Option<String> {
    let suffix = format!("({port})");
    let label = label.trim();
    let name_end = label.len().checked_sub(suffix.len());
    let name = match name_end.and_then(|end| label.get(end..).map(|tail| (end, tail))) {
        Some((end, tail)) if tail.eq_ignore_ascii_case(&suffix) => label[..end].trim_end(),
        _ => label,
    };
    (!name.is_empty() && !name.eq_ignore_ascii_case(port)).then(|| name.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn removes_only_matching_port_suffix_and_keeps_unicode() {
        assert_eq!(
            clean_label("USB 串行设备 (com15)", "COM15").as_deref(),
            Some("USB 串行设备")
        );
        assert_eq!(
            clean_label("USB (COM5)", "COM15").as_deref(),
            Some("USB (COM5)")
        );
        assert_eq!(clean_label("COM15", "COM15"), None);
        assert_eq!(clean_label("串口", "COM15").as_deref(), Some("串口"));
    }
}
