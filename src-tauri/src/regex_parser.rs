pub mod example;
use regex::{Regex, RegexBuilder};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, VecDeque};
use std::fmt::Write;

const MAX_LINE: usize = 4096;
const MAX_BATCH: usize = 128;
pub type Values = BTreeMap<String, f64>;

fn compile(pattern: &str) -> Result<Regex, String> {
    if pattern.len() > 1024 {
        return Err("patternTooLong".into());
    }
    let regex = RegexBuilder::new(pattern)
        .size_limit(1024 * 1024)
        .build()
        .map_err(|err| err.to_string())?;
    if !(1..=8).contains(&regex.capture_names().flatten().count()) {
        return Err("namedGroups".into());
    }
    Ok(regex)
}

fn parse_number(text: &str) -> Result<f64, ()> {
    let text = text.trim();
    let unsigned = text.strip_prefix(['-', '+']).unwrap_or(text);
    if let Some(hex) = unsigned
        .strip_prefix("0x")
        .or_else(|| unsigned.strip_prefix("0X"))
    {
        if hex.is_empty() || !hex.bytes().all(|byte| byte.is_ascii_hexdigit()) {
            return Err(());
        }
        let value = u64::from_str_radix(hex, 16).map_err(|_| ())?;
        // Keep hexadecimal integers exact when the browser receives them as numbers.
        if value > (1_u64 << 53) - 1 {
            return Err(());
        }
        return Ok(if text.starts_with('-') {
            -(value as f64)
        } else {
            value as f64
        });
    }
    let value = text.parse::<f64>().map_err(|_| ())?;
    value.is_finite().then_some(value).ok_or(())
}

// One match per complete line. Each participating named capture must be finite.
fn extract(regex: &Regex, line: &str) -> Result<Option<Values>, ()> {
    let Some(found) = regex.captures(line) else {
        return Ok(None);
    };
    let mut values = Values::new();
    for name in regex.capture_names().flatten() {
        if let Some(group) = found.name(name) {
            let value = parse_number(group.as_str())?;
            values.insert(name.to_owned(), value);
        }
    }
    if values.is_empty() {
        return Err(());
    }
    Ok(Some(values))
}

// Both the preview and the serial reader execute the same built-in decoder.
#[derive(Clone, Copy, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum DecoderKind {
    #[default]
    Regex,
}

const MAX_FRAME_BYTES: usize = 64;

fn decode_frame(regex: &Regex, frame: &[u8]) -> Result<Option<Values>, ()> {
    let mut hex = String::with_capacity(frame.len() * 5);
    for (i, byte) in frame.iter().enumerate() {
        if i > 0 {
            hex.push(' ');
        }
        write!(hex, "0x{byte:02X}").expect("writing to String");
    }
    extract(regex, &hex)
}

#[tauri::command]
pub async fn regex_preview(
    window: tauri::WebviewWindow,
    pattern: String,
    line: String,
    frame_bytes: Option<usize>,
) -> Result<Option<Values>, String> {
    if window.label() != "main" {
        return Err("unavailable".into());
    }
    if line.len() > MAX_LINE || line.contains(['\r', '\n']) {
        return Err("invalidLine".into());
    }
    let decoder = compile(&pattern)?;
    match frame_bytes {
        Some(size) => decode_frame(&decoder, &parse_hex_frame(&line, size)?),
        None => extract(&decoder, &line),
    }
    .map_err(|_| "invalidNumber".into())
}

fn parse_hex_frame(line: &str, size: usize) -> Result<Vec<u8>, String> {
    let hex: Vec<_> = line
        .bytes()
        .filter(|byte| !byte.is_ascii_whitespace())
        .collect();
    if !(1..=MAX_FRAME_BYTES).contains(&size) || hex.len() != size * 2 {
        return Err("invalidHexFrame".into());
    }
    hex.as_chunks::<2>()
        .0
        .iter()
        .map(|pair| {
            let token = std::str::from_utf8(pair).map_err(|_| "invalidHexFrame")?;
            if !pair.iter().all(u8::is_ascii_hexdigit) {
                return Err("invalidHexFrame".into());
            }
            u8::from_str_radix(token, 16).map_err(|_| "invalidHexFrame".into())
        })
        .collect()
}

#[derive(Clone, Deserialize, PartialEq, Eq)]
pub struct Rule {
    #[serde(default)]
    kind: DecoderKind,
    #[serde(default, rename = "lineOnly")]
    line_only: bool,
    #[serde(alias = "frameBytes")]
    frame_bytes: Option<usize>,
    revision: u32,
    pattern: String,
}

#[derive(Default, Serialize)]
pub struct Batch {
    samples: VecDeque<Values>,
    breaks: Vec<usize>,
    unmatched: u32,
    invalid: u32,
    dropped: u32,
    #[serde(rename = "lostAlignment")]
    lost_alignment: bool,
}

#[derive(Default)]
pub struct Stream {
    compiled: Option<(Rule, Regex)>,
    line: Vec<u8>,
    mid_line: bool,
    discard: bool,
    break_next: bool,
    lost_alignment: bool,
}

impl Stream {
    pub fn configure(&mut self, rule: Option<Rule>) -> Result<(), String> {
        if self.compiled.as_ref().map(|(r, _)| r) != rule.as_ref() {
            self.compiled = match rule {
                Some(r) => {
                    if r.frame_bytes
                        .is_some_and(|size| !(1..=MAX_FRAME_BYTES).contains(&size))
                    {
                        return Err("invalidHexFrame".into());
                    }
                    let regex = compile(&r.pattern)?;
                    Some((r, regex))
                }
                None => None,
            };
            self.line.clear();
            self.discard = self.mid_line;
            self.break_next = false;
            self.lost_alignment = false;
        }
        Ok(())
    }

    pub fn feed(&mut self, bytes: &[u8], overrun: bool) -> Option<Batch> {
        // A session owns its framer. On loss or a rule change mid-line, discard
        // through the next delimiter so a truncated number cannot become a sample.
        if overrun {
            self.mid_line = true;
            self.break_next = true;
            self.line.clear();
            self.discard = true;
        }
        if let Some(last) = bytes.last() {
            self.mid_line = !matches!(last, b'\r' | b'\n');
        }
        let (rule, decoder) = self.compiled.as_ref()?;
        let mut batch = Batch::default();
        let mut evicted = 0;
        if overrun {
            batch.dropped += 1;
        }
        if let Some(size) = rule.frame_bytes {
            // After driver loss, no delimiter exists to recover binary alignment.
            self.lost_alignment |= overrun;
            if !self.lost_alignment {
                for &byte in bytes {
                    self.line.push(byte);
                    if self.line.len() == size {
                        batch.record(
                            decode_frame(decoder, &self.line),
                            &mut self.break_next,
                            &mut evicted,
                        );
                        self.line.clear();
                    }
                }
            }
            batch.lost_alignment = self.lost_alignment;
            batch.trim_breaks(evicted);
            return Some(batch);
        }
        for &byte in bytes {
            if matches!(byte, b'\r' | b'\n') {
                if !self.discard && !self.line.is_empty() {
                    let result = std::str::from_utf8(&self.line)
                        .map_err(|_| ())
                        .and_then(|line| extract(decoder, line));
                    batch.record(result, &mut self.break_next, &mut evicted);
                }
                self.line.clear();
                self.discard = false;
            } else if !self.discard {
                if self.line.len() == MAX_LINE {
                    self.line.clear();
                    self.discard = true;
                    self.break_next = true;
                    batch.dropped += 1;
                } else {
                    self.line.push(byte);
                }
            }
        }
        batch.trim_breaks(evicted);
        Some(batch)
    }
}

impl Batch {
    fn record(
        &mut self,
        decoded: Result<Option<Values>, ()>,
        break_next: &mut bool,
        evicted: &mut usize,
    ) {
        match decoded {
            Ok(Some(input)) => {
                let len = self.samples.len();
                if *break_next {
                    self.breaks.push(*evicted + len);
                    *break_next = false;
                }
                if len == MAX_BATCH {
                    self.samples.pop_front();

                    self.dropped += 1;
                    *evicted += 1;
                }
                self.samples.push_back(input);
            }
            Ok(None) => self.unmatched += 1,
            Err(()) => {
                self.invalid += 1;
                *break_next = true;
            }
        }
    }

    fn trim_breaks(&mut self, evicted: usize) {
        if evicted > 0 {
            self.breaks.retain(|index| *index > evicted);
            for index in &mut self.breaks {
                *index -= evicted;
            }
            self.breaks.insert(0, 0);
        }
    }
}

// Each RX branch has its own capture rule and loss markers. New branches
// inherit the port's line position so enabling mid-frame discards the suffix.
#[derive(Default)]
pub struct Branches {
    pending: Option<(std::time::Instant, Option<u64>)>,
    auto_mid: bool,
    streams: BTreeMap<String, Stream>,
    mid_line: bool,
}

pub type Rules = BTreeMap<String, Rule>;
pub type Outputs = BTreeMap<String, Batch>;

#[tauri::command]
pub fn validate_workflow(window: tauri::WebviewWindow, rules: Rules) -> Result<(), String> {
    if window.label() != "main" {
        return Err("unavailable".into());
    }
    Branches::default().configure(&rules)
}

impl Branches {
    // Only the parser sees this delimiter. A completed manual TX is a message
    // even without CR/LF. Binary frames must never receive synthetic bytes.
    pub fn feed_tx(&mut self, bytes: &[u8], complete: bool) -> Outputs {
        let mut message = bytes.to_vec();
        if complete {
            message.push(b'\n');
        }
        self.mid_line = !matches!(message.last(), Some(b'\r' | b'\n'));
        self.auto_mid = self.mid_line;
        self.streams
            .iter_mut()
            .filter_map(|(id, stream)| {
                let binary = stream
                    .compiled
                    .as_ref()
                    .is_some_and(|(rule, _)| rule.frame_bytes.is_some());
                stream
                    .feed(if binary { bytes } else { &message }, false)
                    .map(|batch| (id.clone(), batch))
            })
            .collect()
    }

    pub fn configure(&mut self, rules: &Rules) -> Result<(), String> {
        if rules.len() > 16 || rules.keys().any(|id| id.len() > 64) {
            return Err("invalidPayload".into());
        }
        self.streams.retain(|id, _| rules.contains_key(id));
        for (id, rule) in rules {
            let stream = self.streams.entry(id.clone()).or_default();
            stream.mid_line = if rule.line_only {
                self.mid_line
            } else {
                self.auto_mid
            };
            stream.configure(Some(rule.clone()))?;
        }
        Ok(())
    }

    #[cfg(test)]
    fn feed(&mut self, bytes: &[u8], overrun: bool) -> Outputs {
        self.receive(bytes, overrun, None, &mut None, std::time::Instant::now())
    }

    // A read boundary is not a frame boundary. Virtual sends and UDP carry
    // explicit ends. Byte streams may only time out on a confirmed empty poll.
    pub fn receive(
        &mut self,
        bytes: &[u8],
        overrun: bool,
        ends: Option<&[usize]>,
        timestamp: &mut Option<u64>,
        now: std::time::Instant,
    ) -> Outputs {
        let mut framed = Vec::new();
        if let Some(last) = bytes.last() {
            self.mid_line = !matches!(last, b'\r' | b'\n');
            self.auto_mid = self.mid_line;
            self.pending = None;
            if let Some(ends) = ends {
                if !ends.is_empty() {
                    let mut offset = 0;
                    for &end in ends {
                        framed.extend_from_slice(&bytes[offset..end]);
                        framed.push(b'\n');
                        offset = end;
                    }
                    framed.extend_from_slice(&bytes[offset..]);
                    self.auto_mid = offset != bytes.len() && self.mid_line;
                }
            } else if self.mid_line {
                self.pending = Some((now, *timestamp));
            }
        } else if overrun {
            self.mid_line = true;
            self.auto_mid = true;
            self.pending = None;
        } else if let Some((last, received)) = self.pending {
            if now.duration_since(last) >= std::time::Duration::from_millis(80) {
                self.pending = None;
                self.auto_mid = false;
                *timestamp = received;
                framed.push(b'\n');
            }
        }
        self.streams
            .iter_mut()
            .filter_map(|(id, stream)| {
                let automatic = stream
                    .compiled
                    .as_ref()
                    .is_some_and(|(rule, _)| !rule.line_only && rule.frame_bytes.is_none());
                let data = if automatic && !framed.is_empty() {
                    &framed[..]
                } else {
                    bytes
                };
                stream.feed(data, overrun).map(|batch| (id.clone(), batch))
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn idle_flush_keeps_receive_time_and_strict_stream_waits() {
        let mut graph = Branches::default();
        let mut strict = rule(1).unwrap();
        strict.line_only = true;
        graph
            .configure(&Rules::from([
                ("a".into(), rule(1).unwrap()),
                ("s".into(), strict),
            ]))
            .unwrap();
        let now = std::time::Instant::now();
        let at = |ms| now + std::time::Duration::from_millis(ms);
        graph.receive(b"T=2", false, None, &mut Some(100), now);
        assert!(graph.receive(b"", false, None, &mut None, at(60))["a"]
            .samples
            .is_empty());
        graph.receive(b"5.6", false, None, &mut Some(170), at(70));
        let mut timestamp = None;
        let out = graph.receive(b"", false, None, &mut timestamp, at(150));
        assert_eq!(timestamp, Some(170));
        assert_eq!(out["a"].samples[0]["temp"], 25.6);
        assert!(out["s"].samples.is_empty());
        let out = graph.receive(b"\r\n", false, None, &mut Some(300), at(200));
        assert!(out["a"].samples.is_empty());
        assert_eq!(out["s"].samples[0]["temp"], 25.6);
    }

    #[test]
    fn multiple_messages_are_separate_and_hex_bytes_are_unchanged() {
        let mut graph = Branches::default();
        let mut binary = rule(1).unwrap();
        binary.frame_bytes = Some(6);
        binary.pattern = "^0x54 0x3D 0x31 0x54 0x3D (?<n>0x32)$".into();
        graph
            .configure(&Rules::from([
                ("a".into(), rule(1).unwrap()),
                ("b".into(), binary),
            ]))
            .unwrap();
        let out = graph.receive(
            b"T=1T=2",
            false,
            Some(&[3, 6]),
            &mut Some(1),
            std::time::Instant::now(),
        );
        assert_eq!(out["a"].samples.len(), 2);
        assert_eq!(out["a"].samples[1]["temp"], 2.0);
        assert_eq!(out["b"].samples[0]["n"], 50.0);
    }

    #[test]
    fn binary_frames_span_reads_and_stop_on_alignment_loss() {
        let mut stream = Stream::default();
        let mut rule = Rule {
            kind: DecoderKind::Regex,
            line_only: false,
            frame_bytes: Some(3),

            revision: 1,
            pattern: r"(?<ch1>0x..) 0x.. (?<ch3>0x..)".into(),
        };
        stream.configure(Some(rule.clone())).unwrap();
        assert!(stream.feed(&[0, 13], false).unwrap().samples.is_empty());
        let batch = stream.feed(&[255, 10, 1, 2], false).unwrap();
        assert_eq!(batch.samples.len(), 2);
        assert_eq!(batch.samples[0]["ch3"], 255.0);
        assert_eq!(batch.samples[1]["ch1"], 10.0);
        assert!(stream.feed(&[1, 2, 3], true).unwrap().lost_alignment);
        assert!(stream.feed(&[1, 2, 3], false).unwrap().samples.is_empty());
        rule.revision += 1;
        stream.configure(Some(rule)).unwrap();
        assert_eq!(stream.feed(&[1, 2, 3], false).unwrap().samples.len(), 1);
        let bytes = parse_hex_frame("00 0d FF", 3).unwrap();
        let decoder = compile(r"(?<v>0xFF)$").unwrap();
        assert_eq!(decode_frame(&decoder, &bytes).unwrap().unwrap()["v"], 255.0);
        assert!(parse_hex_frame("+1", 1).is_err());
    }

    fn rule(revision: u32) -> Option<Rule> {
        Some(Rule {
            kind: DecoderKind::Regex,
            line_only: false,
            frame_bytes: None,

            revision,
            pattern: r"^T=(?<temp>[^ ]+)(?: X=(?<x>.+))?$".into(),
        })
    }
    #[test]
    fn obsolete_decoders_are_rejected() {
        for kind in ["array", "raw", "python"] {
            let rule = serde_json::json!({"kind":kind,"revision":1,"pattern":"(?<v>1)"});
            assert!(serde_json::from_value::<Rule>(rule).is_err());
        }
    }

    #[test]
    fn compare_ports_and_directions_without_mixing_fragments() {
        let rules = Rules::from([("r".into(), rule(1).unwrap())]);
        let mut a = Branches::default();
        let mut b = Branches::default();
        let mut tx = Branches::default();
        for branch in [&mut a, &mut b, &mut tx] {
            branch.configure(&rules).unwrap();
        }
        a.feed(b"T=1", false);
        tx.feed_tx(b"T=3", false);
        assert_eq!(b.feed(b"T=2 X=0\n", false)["r"].samples[0]["temp"], 2.0);
        assert_eq!(a.feed(b"0 X=0\n", false)["r"].samples[0]["temp"], 10.0);
        assert_eq!(tx.feed_tx(b"1 X=0", true)["r"].samples[0]["temp"], 31.0);
        let binary: Rules = serde_json::from_str(
            r#"{"a":{"kind":"regex","frameBytes":2,"revision":2,"pattern":"0x.. (?<ch2>0x..)"}}"#,
        )
        .unwrap();
        tx.configure(&binary).unwrap();
        tx.feed_tx(&[1], true);
        let out = tx.feed_tx(&[2], true);
        assert_eq!(out["a"].samples[0]["ch2"], 2.0);
    }

    #[test]
    fn independent_branches_follow_rx_boundaries() {
        let mut graph = Branches::default();
        graph.feed(b"12", false);
        let mut rules = Rules::from([
            ("r".into(), rule(1).unwrap()),
            (
                "a".into(),
                Rule {
                    revision: 1,
                    kind: DecoderKind::Regex,
                    line_only: false,
                    frame_bytes: None,

                    pattern: r"^\[\d+,(?<ch2>\d+)\]$|^T=(?<bad>.+)$".into(),
                },
            ),
        ]);
        graph.configure(&rules).unwrap();
        let rows = graph.feed(b"3\n[1,2]\nT=9 X=-1\n[3,4]\n", false);
        assert_eq!(rows["r"].samples.len(), 1);
        assert_eq!(rows["r"].samples[0]["temp"], 9.0);
        assert_eq!(rows["a"].samples.len(), 2);
        assert_eq!(rows["a"].samples[1]["ch2"], 4.0);
        assert_eq!(rows["a"].breaks, [1]);
        graph.feed(b"[5,", false);
        rules.remove("r");
        graph.configure(&rules).unwrap();
        let next = graph.feed(b"6]\n", false);
        assert!(!next.contains_key("r"));
        assert_eq!(next["a"].samples[0]["ch2"], 6.0);
    }

    #[test]
    fn splits_and_numeric_quality() {
        let mut stream = Stream::default();
        stream.configure(rule(1)).unwrap();
        assert!(stream.feed(b"T=-2.", false).unwrap().samples.is_empty());
        let batch = stream
            .feed(b"5e1 X=0\r\nT=NaN\nother\nT=3\n", false)
            .unwrap();
        assert_eq!(
            (batch.samples.len(), batch.invalid, batch.unmatched),
            (2, 1, 1)
        );
        assert_eq!(batch.samples[0]["temp"], -25.0);
        assert_eq!(batch.samples[0]["x"], 0.0);
        assert!(!batch.samples[1].contains_key("x"));
        assert_eq!(batch.breaks, [1]);
    }
    #[test]
    fn boundaries_and_limits() {
        let mut s = Stream::default();
        s.feed(b"garbage", false);
        s.configure(rule(1)).unwrap();
        assert!(s.feed(b"T=7\n", false).unwrap().samples.is_empty());
        s.feed(b"T=", false);
        s.configure(rule(2)).unwrap();
        assert!(s.feed(b"T=9\n", false).unwrap().samples.is_empty());
        assert!(s.feed(b"T=5\n", true).unwrap().samples.is_empty());
        assert_eq!(s.feed(&vec![b'a'; MAX_LINE + 1], false).unwrap().dropped, 1);
        let batch = s
            .feed(
                &[b"T=1\n".as_slice(), &b"T=2\n".repeat(MAX_BATCH + 1)].concat(),
                false,
            )
            .unwrap();
        assert_eq!((batch.samples.len(), batch.dropped), (MAX_BATCH, 1));
        assert_eq!(batch.breaks, [0]);
        s.configure(None).unwrap();
        assert!(s.feed(b"T=1\n", false).is_none());
        assert!(compile("([").is_err());
        assert!(compile("(.*)").is_err());
    }
}
