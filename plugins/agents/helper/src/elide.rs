//! The filter `follow` applies to each line, by plain text rules over the line's JSON strings and brackets (the same
//! rules as the reference in test/perf/arms/elide-reference.mjs): bookkeeping lines are dropped; a base64 image part
//! and any string value longer than 64 KiB are replaced by a reference to their byte range; every other byte of a
//! line is delivered as it was. Nothing here parses a line into values, so nothing is re-serialized.

use std::io::{self, Write};
use std::ops::Range;

/// The longest string value kept in a line, in bytes.
pub const OVERSIZED_PART_BYTES: usize = 64 * 1024;

/// Line types that are bookkeeping, not conversation.
const BOOKKEEPING_LINE_TYPES: [&[u8]; 8] = [
    b"api-request",
    b"api-request-blob",
    b"api-request-route",
    b"api-request-shape",
    b"atis-latch",
    b"last-prompt",
    b"queue-operation",
    b"tools-used",
];

/// Kinds of `attachment` line that only put context in front of the model.
const BOOKKEEPING_ATTACHMENT_TYPES: [&[u8]; 9] = [
    b"agent_listing_delta",
    b"date",
    b"deferred_tools_delta",
    b"environment",
    b"model",
    b"prompt_snapshot",
    b"remote_session_change",
    b"session_context",
    b"skill_listing",
];

const IMAGE_HEAD: &[u8] = br#"{"type":"image","source":{"type":"base64","media_type":""#;
const IMAGE_MIDDLE: &[u8] = br#"","data":""#;
const IMAGE_TAIL: &[u8] = br#""}}"#;

/// A part of a line that is replaced by a reference.
#[derive(Debug, PartialEq, Eq)]
pub enum Replacement {
    /// A whole image part, `from..to`, whose base64 data is `data` and whose media type is `media`.
    Image { from: usize, to: usize, media: Range<usize>, data: Range<usize> },
    /// A string value with its quotes, `from..to`, whose text between the quotes is `content`.
    Oversized { from: usize, to: usize, content: Range<usize> },
}

/// What one pass over a line found.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Scan {
    /// The parts to replace, in order.
    pub replacements: Vec<Replacement>,
    /// The first string value of the top-level `type`, when the line has one.
    pub line_type: Option<Range<usize>>,
    /// The first string value of `type` in the top-level `attachment`, when there is one.
    pub attachment_type: Option<Range<usize>>,
}

fn is_whitespace(byte: u8) -> bool {
    matches!(byte, b' ' | b'\t' | b'\r' | b'\n')
}

/// The index of the quote that closes the string opened at `open`; none when it never closes.
fn string_end(line: &[u8], open: usize) -> Option<usize> {
    let mut at = open + 1;
    while at < line.len() && line[at] != b'"' {
        at += if line[at] == b'\\' { 2 } else { 1 };
    }
    (at < line.len()).then_some(at)
}

/// The text of the string that is the value after a colon, when the value is a string.
fn string_value_after(line: &[u8], from: usize) -> Option<Range<usize>> {
    let mut at = from;
    while at < line.len() && is_whitespace(line[at]) {
        at += 1;
    }
    if line.get(at) != Some(&b'"') {
        return None;
    }
    string_end(line, at).map(|end| at + 1..end)
}

fn run_of(line: &[u8], from: usize, allowed: impl Fn(u8) -> bool) -> usize {
    line[from..].iter().position(|byte| !allowed(*byte)).map_or(line.len(), |length| from + length)
}

/// The image part that starts at `at`, if one written in Claude Code's compact form does, and where it ends.
fn image_part_at(line: &[u8], at: usize) -> Option<(usize, Replacement)> {
    let rest = line.get(at..)?;
    if !rest.starts_with(IMAGE_HEAD) {
        return None;
    }
    let media_start = at + IMAGE_HEAD.len();
    let media_end = run_of(line, media_start, |byte| byte.is_ascii_alphanumeric() || b".+/-".contains(&byte));
    if media_end == media_start || !line[media_end..].starts_with(IMAGE_MIDDLE) {
        return None;
    }
    let data_start = media_end + IMAGE_MIDDLE.len();
    let data_end = run_of(line, data_start, |byte| byte.is_ascii_alphanumeric() || b"+/=".contains(&byte));
    if !line[data_end..].starts_with(IMAGE_TAIL) {
        return None;
    }
    let to = data_end + IMAGE_TAIL.len();
    Some((to, Replacement::Image { from: at, to, media: media_start..media_end, data: data_start..data_end }))
}

/// Walks a line's strings and brackets. None when a string never closes.
pub fn scan(line: &[u8]) -> Option<Scan> {
    let mut found = Scan::default();
    let mut depth: i64 = 0;
    let mut root_key: Range<usize> = 0..0;
    let mut at = 0;
    while at < line.len() {
        match line[at] {
            b'{' => {
                if let Some((to, image)) = image_part_at(line, at) {
                    found.replacements.push(image);
                    at = to;
                    continue;
                }
                depth += 1;
            }
            b'[' => depth += 1,
            b'}' | b']' => depth -= 1,
            b'"' => {
                let end = string_end(line, at)?;
                let content = at + 1..end;
                let mut after = end + 1;
                while after < line.len() && is_whitespace(line[after]) {
                    after += 1;
                }
                if line.get(after) == Some(&b':') {
                    if depth == 1 {
                        root_key = content.clone();
                    }
                    if &line[content.clone()] == b"type"
                        && let Some(value) = string_value_after(line, after + 1)
                    {
                        if depth == 1 && found.line_type.is_none() {
                            found.line_type = Some(value);
                        } else if depth == 2 && &line[root_key.clone()] == b"attachment" && found.attachment_type.is_none() {
                            found.attachment_type = Some(value);
                        }
                    }
                } else if content.len() > OVERSIZED_PART_BYTES {
                    found.replacements.push(Replacement::Oversized { from: at, to: end + 1, content });
                }
                at = end;
            }
            _ => {}
        }
        at += 1;
    }
    Some(found)
}

/// Whether a scanned line is bookkeeping and is dropped.
pub fn is_bookkeeping(line: &[u8], scan: &Scan) -> bool {
    let Some(line_type) = &scan.line_type else { return false };
    let line_type = &line[line_type.clone()];
    if line_type == b"attachment" {
        return scan.attachment_type.as_ref().is_some_and(|kind| BOOKKEEPING_ATTACHMENT_TYPES.contains(&&line[kind.clone()]));
    }
    BOOKKEEPING_LINE_TYPES.contains(&line_type)
}

/// The decoded size of base64 text of this length and padding.
fn decoded_size(data: &[u8]) -> usize {
    let padding = if data.ends_with(b"==") {
        2
    } else {
        usize::from(data.ends_with(b"="))
    };
    (data.len() * 3 / 4).saturating_sub(padding)
}

/// Writes a line as delivered: its own bytes, with each replacement written as a reference. `line_start` is the byte
/// where the line starts in the file.
pub fn write_elided(out: &mut impl Write, line: &[u8], scan: &Scan, line_start: u64) -> io::Result<()> {
    let mut at = 0;
    for replacement in &scan.replacements {
        match replacement {
            Replacement::Image { from, to, media, data } => {
                out.write_all(&line[at..*from])?;
                write!(
                    out,
                    "{{\"image\":{{\"line\":{line_start},\"start\":{},\"end\":{},\"media_type\":\"{}\",\"bytes\":{}}}}}",
                    line_start + data.start as u64,
                    line_start + data.end as u64,
                    String::from_utf8_lossy(&line[media.clone()]),
                    decoded_size(&line[data.clone()])
                )?;
                at = *to;
            }
            Replacement::Oversized { from, to, content } => {
                out.write_all(&line[at..*from])?;
                write!(
                    out,
                    "{{\"elided\":{{\"line\":{line_start},\"start\":{},\"end\":{},\"bytes\":{}}}}}",
                    line_start + content.start as u64,
                    line_start + content.end as u64,
                    content.len()
                )?;
                at = *to;
            }
        }
    }
    out.write_all(&line[at..])
}

/// The length of a line as delivered, for the budget.
pub fn elided_len(line: &[u8], scan: Option<&Scan>, line_start: u64) -> usize {
    let mut counter = CountingSink(0);
    let result = match scan {
        Some(scan) => write_elided(&mut counter, line, scan, line_start),
        None => counter.write_all(line),
    };
    result.map_or(0, |()| counter.0)
}

struct CountingSink(usize);

impl Write for CountingSink {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.0 += bytes.len();
        Ok(bytes.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scanned(text: &str) -> Scan {
        scan(text.as_bytes()).expect("every string closes")
    }

    #[test]
    fn the_top_level_type_decides_and_a_nested_one_does_not() {
        let line = r#"{"message":{"type":"api-request"},"type":"assistant"}"#;
        let found = scanned(line);
        assert_eq!(&line[found.line_type.expect("a type is found")], "assistant");
    }

    #[test]
    fn an_object_key_longer_than_64_kib_is_not_replaced() {
        let line = format!(r#"{{"{}":1}}"#, "k".repeat(OVERSIZED_PART_BYTES + 3));
        assert!(scanned(&line).replacements.is_empty());
    }

    #[test]
    fn a_string_of_64_kib_stays_and_one_byte_more_is_replaced() {
        let at = |length: usize| scanned(&format!(r#"{{"a":"{}"}}"#, "x".repeat(length))).replacements.len();
        assert_eq!((at(OVERSIZED_PART_BYTES), at(OVERSIZED_PART_BYTES + 1)), (0, 1));
    }

    #[test]
    fn an_escaped_quote_does_not_end_a_string() {
        let line = format!(r#"{{"a":"{}"}}"#, r#"\"x"#.repeat(OVERSIZED_PART_BYTES / 3 + 1));
        assert_eq!(scanned(&line).replacements.len(), 1);
    }

    #[test]
    fn a_string_that_never_closes_is_not_scanned() {
        assert!(scan(br#"{"a":"open"#).is_none());
        assert!(scan(br#"{"a":"ends with a backslash\"#).is_none());
    }

    #[test]
    fn an_image_part_in_another_spacing_is_not_an_image() {
        let spaced = r#"{"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": "QQ=="}}"#;
        assert!(scanned(spaced).replacements.is_empty());
    }

    #[test]
    fn the_decoded_size_drops_the_padding() {
        assert_eq!([decoded_size(b"QQ=="), decoded_size(b"QUI="), decoded_size(b"QUJD"), decoded_size(b"")], [1, 2, 3, 0]);
    }

    #[test]
    fn every_listed_bookkeeping_type_is_dropped_and_an_assistant_line_is_kept() {
        for kind in BOOKKEEPING_LINE_TYPES {
            let line = format!(r#"{{"type":"{}"}}"#, String::from_utf8_lossy(kind));
            assert!(is_bookkeeping(line.as_bytes(), &scanned(&line)));
        }
        let kept = r#"{"type":"assistant"}"#;
        assert!(!is_bookkeeping(kept.as_bytes(), &scanned(kept)));
    }
}
