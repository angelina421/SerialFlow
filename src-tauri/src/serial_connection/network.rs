use super::SerialRead;
use std::{
    io::{self, ErrorKind, Read, Write},
    net::{SocketAddrV4, TcpListener, TcpStream, UdpSocket},
    time::Duration,
};

// The canonical endpoint string is also the shared session key. Never resolve
// hostnames or interpret partially edited form values as socket addresses.
pub(super) enum Address {
    Client(SocketAddrV4),
    Server(SocketAddrV4),
    Datagram(SocketAddrV4, SocketAddrV4),
}

impl Address {
    pub(super) fn parse(key: &str) -> Option<Self> {
        fn endpoint(text: &str, remote: bool) -> Option<SocketAddrV4> {
            let addr: SocketAddrV4 = text.parse().ok()?;
            (addr.port() != 0
                && addr.to_string() == text
                && !(remote && addr.ip().is_unspecified()))
            .then_some(addr)
        }
        if key.len() > 48 {
            return None;
        }
        let (mode, value) = key.split_once('/')?;
        match mode {
            "TCP" => Some(Self::Client(endpoint(value, true)?)),
            "LISTEN" => Some(Self::Server(endpoint(value, false)?)),
            "UDP" => {
                let (local, target) = value.split_once('/')?;
                Some(Self::Datagram(
                    endpoint(local, false)?,
                    endpoint(target, true)?,
                ))
            }
            _ => None,
        }
    }

    pub(super) fn open(self) -> io::Result<Socket> {
        Ok(match self {
            Self::Client(addr) => {
                let stream = TcpStream::connect_timeout(&addr.into(), Duration::from_secs(4))?;
                stream.set_nonblocking(true)?;
                Socket::Client(stream)
            }
            Self::Server(addr) => {
                let listener = TcpListener::bind(addr)?;
                listener.set_nonblocking(true)?;
                Socket::Server(listener, None)
            }
            Self::Datagram(addr, target) => {
                let socket = UdpSocket::bind(addr)?;
                socket.set_nonblocking(true)?;
                Socket::Datagram(socket, target)
            }
        })
    }
}

pub(super) enum Socket {
    Client(TcpStream),
    Server(TcpListener, Option<TcpStream>),
    Datagram(UdpSocket, SocketAddrV4),
}

fn stream_read(stream: &mut TcpStream, buf: &mut [u8]) -> io::Result<usize> {
    match stream.read(buf) {
        Ok(0) => Err(ErrorKind::UnexpectedEof.into()),
        Err(e) if e.kind() == ErrorKind::WouldBlock => Ok(0),
        result => result,
    }
}

impl Socket {
    // Each poll does bounded work while holding the session lock. One UDP
    // datagram fits in full. A listener owns at most one active TCP peer.
    pub(super) fn read(&mut self) -> io::Result<SerialRead> {
        let mut batch = SerialRead::default();
        let mut buf = [0u8; 65535];
        let n = match self {
            Self::Client(stream) => stream_read(stream, &mut buf)?,
            Self::Server(listener, slot) => {
                if slot.is_none() {
                    match listener.accept() {
                        Ok((stream, _)) => {
                            stream.set_nonblocking(true)?;
                            *slot = Some(stream);
                        }
                        Err(e) if e.kind() == ErrorKind::WouldBlock => return Ok(batch),
                        Err(e) => return Err(e),
                    }
                }
                let stream = slot.as_mut().ok_or(ErrorKind::NotConnected)?;
                match stream_read(stream, &mut buf) {
                    Ok(n) => {
                        batch.peer = Some(stream.peer_addr()?.to_string());
                        n
                    }
                    Err(_) => {
                        *slot = None;
                        batch.peer = Some(String::new());
                        0
                    }
                }
            }
            Self::Datagram(socket, _) => match socket.recv_from(&mut buf) {
                Ok((n, from)) => {
                    batch.peer = Some(from.to_string());
                    batch.message_ends = Some(vec![n]);
                    n
                }
                Err(e) if e.kind() == ErrorKind::WouldBlock => 0,
                Err(e) => return Err(e),
            },
        };
        batch.bytes.extend_from_slice(&buf[..n]);
        Ok(batch)
    }

    pub(super) fn write(&mut self, data: &[u8]) -> io::Result<usize> {
        match self {
            Self::Client(stream) | Self::Server(_, Some(stream)) => stream.write(data),
            Self::Server(_, None) => Err(ErrorKind::NotConnected.into()),
            Self::Datagram(socket, target) => socket.send_to(data, *target),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::Ipv4Addr;

    const LOOP: SocketAddrV4 = SocketAddrV4::new(Ipv4Addr::LOCALHOST, 0);

    fn poll(socket: &mut Socket, ready: impl Fn(&SerialRead) -> bool) -> SerialRead {
        for _ in 0..200 {
            let batch = socket.read().unwrap();
            if ready(&batch) {
                return batch;
            }
            std::thread::sleep(Duration::from_millis(5));
        }
        panic!("socket poll timed out");
    }

    #[test]
    fn only_explicit_canonical_endpoints() {
        for bad in [
            "TCP/localhost:80",
            "TCP/0.0.0.0:80",
            "LISTEN/127.0.0.1:0",
            "TCP/127.0.0.1:0080",
            "UDP/127.0.0.1:2",
            "UDP/0.0.0.0:1/127.0.0.1:65536",
        ] {
            assert!(Address::parse(bad).is_none());
        }
        assert!(Address::parse("UDP/0.0.0.0:9000/127.0.0.1:9001").is_some());
        assert!(Address::parse("LISTEN/127.0.0.1:9000").is_some());
    }

    #[test]
    fn server_accepts_successive_clients_and_keeps_listening() {
        let mut server = Address::Server(LOOP).open().unwrap();
        let Socket::Server(listener, _) = &server else {
            unreachable!()
        };
        let key = format!("TCP/{}", listener.local_addr().unwrap());
        for byte in [1, 255] {
            assert!(server.write(&[0]).is_err());
            let mut client = Address::parse(&key).unwrap().open().unwrap();
            client.write(&[byte]).unwrap();
            assert_eq!(poll(&mut server, |b| !b.bytes.is_empty()).bytes, [byte]);
            server.write(&[42]).unwrap();
            assert_eq!(poll(&mut client, |b| !b.bytes.is_empty()).bytes, [42]);
            drop(client);
            poll(&mut server, |b| b.peer.as_deref() == Some(""));
        }
    }

    #[test]
    fn udp_does_not_change_destination_when_receiving() {
        let target = UdpSocket::bind(LOOP).unwrap();
        target
            .set_read_timeout(Some(Duration::from_secs(2)))
            .unwrap();
        let mut port = Address::Datagram(
            LOOP,
            target.local_addr().unwrap().to_string().parse().unwrap(),
        )
        .open()
        .unwrap();
        let Socket::Datagram(socket, _) = &port else {
            unreachable!()
        };
        let other = UdpSocket::bind(LOOP).unwrap();
        other
            .send_to(&[0, 255], socket.local_addr().unwrap())
            .unwrap();
        assert_eq!(poll(&mut port, |b| !b.bytes.is_empty()).bytes, [0, 255]);
        port.write(&[7]).unwrap();
        let mut buf = [0];
        target.recv_from(&mut buf).unwrap();
        assert_eq!(buf, [7]);
    }
}
