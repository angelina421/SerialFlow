use super::{compile, extract, MAX_FRAME_BYTES, MAX_LINE};
use regex_syntax::hir::{Class, Hir, HirKind};
use serde::Serialize;

#[derive(Serialize)]
pub struct Example {
    names: Vec<String>,
    line: Option<String>,
}

// Generate bounded candidates from parsed syntax, not by executing user code.
// Re-check every candidate with the live decoder; some expressions have no
// valid numeric example, or need context that this generator cannot infer.
struct Candidate {
    text: String,
    budget: usize,
    variant: usize,
    group: usize,
}

impl Candidate {
    fn push(&mut self, hir: &Hir) -> Option<()> {
        self.budget = self.budget.checked_sub(1)?;
        match hir.kind() {
            HirKind::Empty | HirKind::Look(_) => (),
            HirKind::Literal(lit) => self.text.push_str(std::str::from_utf8(&lit.0).ok()?),
            HirKind::Class(class) => {
                let digit = char::from(b'1' + (self.group % 9) as u8);
                let choices = [
                    digit, '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', ' ', 'A', 'a', '+',
                    '-', '.', '_', ',', '\t',
                ];
                let contains = |ch: char| match class {
                    Class::Unicode(c) => c.iter().any(|r| r.start() <= ch && ch <= r.end()),
                    Class::Bytes(c) => c
                        .iter()
                        .any(|r| r.start() <= ch as u8 && ch as u8 <= r.end()),
                };
                let first = match class {
                    Class::Unicode(c) => c.iter().next()?.start(),
                    Class::Bytes(c) => char::from(c.iter().next()?.start()),
                };
                self.text.push(
                    choices
                        .into_iter()
                        .find(|ch| contains(*ch))
                        .unwrap_or(first),
                );
            }
            HirKind::Capture(cap) => {
                if cap.name.is_some() {
                    self.group = cap.index as usize;
                }
                self.push(&cap.sub)?;
            }
            HirKind::Repetition(rep) => {
                let desired = match self.variant {
                    0 if rep.max == Some(1) && matches!(rep.sub.kind(), HirKind::Class(_)) => 0,
                    0 | 1 => 1,
                    2 => 0,
                    _ => 2,
                };
                let count = rep.min.max(desired).min(rep.max.unwrap_or(u32::MAX));
                for _ in 0..count {
                    self.push(&rep.sub)?;
                }
            }
            HirKind::Concat(items) => {
                for part in items {
                    self.push(part)?;
                }
            }
            HirKind::Alternation(items) => self.push(items.get(self.variant % items.len())?)?,
        }
        (self.text.len() <= MAX_LINE).then_some(())
    }
}

fn describe(pattern: &str, frame_bytes: Option<usize>) -> Result<Example, String> {
    let regex = compile(pattern)?;
    let names = regex
        .capture_names()
        .flatten()
        .map(str::to_owned)
        .collect::<Vec<_>>();
    let hir = regex_syntax::Parser::new()
        .parse(pattern)
        .map_err(|e| e.to_string())?;
    let mut line = None;
    let mut best = 0;
    for variant in 0..4 {
        let mut candidate = Candidate {
            text: String::new(),
            budget: 8192,
            variant,
            group: 0,
        };
        if candidate.push(&hir).is_none() {
            continue;
        }
        let mut text = candidate.text;
        let mut sample = text.clone();
        if let Some(size) = frame_bytes {
            if !(1..=MAX_FRAME_BYTES).contains(&size) {
                return Err("invalidHexFrame".into());
            }
            let mut hex: Vec<_> = text
                .split_whitespace()
                .filter_map(|part| {
                    let token = part.strip_prefix("0x")?;
                    (token.len() == 2 && token.bytes().all(|b| b.is_ascii_hexdigit()))
                        .then(|| token.to_uppercase())
                })
                .collect();
            hex.resize(size, "00".into());
            sample = hex.join(" ");
            text = hex
                .iter()
                .map(|b| format!("0x{b}"))
                .collect::<Vec<_>>()
                .join(" ");
        }
        if text.contains(['\r', '\n']) {
            continue;
        }
        if let Ok(Some(values)) = extract(&regex, &text) {
            if values.len() > best {
                best = values.len();
                line = Some(sample);
                if best == names.len() {
                    break;
                }
            }
        }
    }
    Ok(Example { names, line })
}

#[tauri::command]
pub async fn regex_example(
    window: tauri::WebviewWindow,
    pattern: String,
    frame_bytes: Option<usize>,
) -> Result<Example, String> {
    if window.label() != "main" {
        return Err("unavailable".into());
    }
    tauri::async_runtime::spawn_blocking(move || describe(&pattern, frame_bytes))
        .await
        .map_err(|_| "unavailable".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn examples_round_trip_with_numeric_captures() {
        let pattern = r"^T=(?<temp>[+-]?\d+(?:\.\d+)?), H=(?P<humidity>\d{2})$";
        let result = describe(pattern, None).unwrap();
        assert_eq!(result.names, ["temp", "humidity"]);
        let input = result.line.unwrap();
        assert_eq!(
            extract(&compile(pattern).unwrap(), &input)
                .unwrap()
                .unwrap()
                .len(),
            2
        );
        assert!(describe(r"(?<status>[A-Z]+)", None).unwrap().line.is_none());
        assert!(describe(r"(?<x>\d+)", Some(0)).is_err());
        assert_eq!(
            describe(r"(?<x>0x[0-9A-F]{2})", Some(2))
                .unwrap()
                .line
                .unwrap(),
            "22 00"
        );
    }
}
