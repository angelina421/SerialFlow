use super::{port_lock_error, SerialError, SerialRead};
use std::{
    collections::VecDeque,
    sync::{Arc, Mutex},
};

pub(super) const PORTS: [&str; 2] = ["VCOM1", "VCOM2"];
const CAPACITY: usize = 256 * 1024;
type Queues = [Option<VecDeque<(u8, bool)>>; 2];

// One process-local null modem. Each session owns one inbox. Neither direction
// takes a peer session lock, even when both sides write or close simultaneously.
#[derive(Default, Clone)]
pub(super) struct Pair(Arc<Mutex<Queues>>);

pub(super) struct Endpoint {
    pair: Pair,
    index: usize,
}

impl Pair {
    pub(super) fn open(&self, index: usize) -> Result<Endpoint, SerialError> {
        let mut queues = self.0.lock().map_err(port_lock_error)?;
        if queues[index].is_some() {
            return Err(SerialError::new("alreadyOpen"));
        }
        queues[index] = Some(VecDeque::new());
        Ok(Endpoint {
            pair: self.clone(),
            index,
        })
    }
}

impl Endpoint {
    pub(super) fn write(&self, bytes: &[u8], complete: bool) -> Result<usize, SerialError> {
        let mut queues = self.pair.0.lock().map_err(port_lock_error)?;
        let peer = queues[1 - self.index]
            .as_mut()
            .ok_or_else(|| SerialError::new("peerClosed"))?;
        // Reject an entire IPC block on backpressure. Never silently overwrite RX.
        if bytes.len() > CAPACITY - peer.len() {
            return Err(SerialError::new("virtualFull"));
        }
        // Keep message boundaries out of the transport bytes and capture file.
        peer.extend(
            bytes
                .iter()
                .enumerate()
                .map(|(i, &byte)| (byte, complete && i + 1 == bytes.len())),
        );
        Ok(bytes.len())
    }

    pub(super) fn read(&self) -> Result<SerialRead, SerialError> {
        let mut queues = self.pair.0.lock().map_err(port_lock_error)?;
        let inbox = queues[self.index]
            .as_mut()
            .ok_or_else(|| SerialError::new("notConnected"))?;
        let mut ends = Vec::new();
        let bytes = inbox
            .drain(..inbox.len().min(16 * 1024))
            .enumerate()
            .map(|(i, (byte, last))| {
                if last {
                    ends.push(i + 1);
                }
                byte
            })
            .collect();
        Ok(SerialRead {
            bytes,
            message_ends: Some(ends),
            overrun: false,
            ..Default::default()
        })
    }
}

impl Drop for Endpoint {
    fn drop(&mut self) {
        if let Ok(mut queues) = self.pair.0.lock() {
            queues[self.index] = None;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tx2_reaches_rx1_without_echo_or_stale_data() {
        let pair = Pair::default();
        let tx = pair.open(1).unwrap();
        assert_eq!(tx.write(b"x", true).unwrap_err().kind, "peerClosed");
        let rx = pair.open(0).unwrap();
        assert!(pair.open(0).is_err());
        tx.write(b"Temp=", false).unwrap();
        tx.write(b"25.6\r\n", true).unwrap();
        assert!(tx.read().unwrap().bytes.is_empty());
        let received = rx.read().unwrap();
        let bytes = received.bytes;
        assert_eq!(received.message_ends, Some(vec![bytes.len()]));
        assert_eq!(bytes, b"Temp=25.6\r\n");
        rx.write(&[0, 255, 10], true).unwrap();
        assert_eq!(tx.read().unwrap().bytes, [0, 255, 10]);
        tx.write(b"stale", true).unwrap();
        drop(rx);
        assert!(pair.open(0).unwrap().read().unwrap().bytes.is_empty());
    }

    #[test]
    fn full_inbox_rejects_instead_of_overwriting() {
        let pair = Pair::default();
        let rx = pair.open(0).unwrap();
        let tx = pair.open(1).unwrap();
        for _ in 0..CAPACITY / 4096 {
            tx.write(&[42; 4096], true).unwrap();
        }
        assert_eq!(tx.write(&[1], true).unwrap_err().kind, "virtualFull");
        assert_eq!(rx.read().unwrap().bytes, vec![42; 16384]);
        assert_eq!(tx.write(&[1], true).unwrap(), 1);
    }
}
