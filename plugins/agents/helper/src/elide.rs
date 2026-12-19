//! The filter `follow` applies to each line, by plain text rules over the line's JSON strings and brackets. It follows
//! the rules of the reference in test/perf/arms/elide-reference.mjs, plus a stub for a dropped line that has a string
//! `uuid`: bookkeeping lines are dropped, a base64 image part (Claude Code's or Pi's) and any string value longer than 64 KiB are replaced by a
//! reference to their byte range, and every other byte of a line is delivered as it was. The stub keeps the dropped
//! line's place in the chain of lines (see `link_stub`). Nothing here parses a line into values, so nothing is
//! re-serialized.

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

/// How Claude Code writes an image part, up to its two keys; the person's attachments put the media type first and a
/// tool's result puts the data first.
const IMAGE_HEAD: &[u8] = br#"{"type":"image","source":{"type":"base64","#;
const MEDIA_KEY: &[u8] = br#""media_type":""#;
const DATA_KEY: &[u8] = br#""data":""#;
const IMAGE_COMMA: &[u8] = br#"","#;
const IMAGE_TAIL: &[u8] = br#""}}"#;

/// A part of a line that is replaced by a reference.
#[derive(Debug, PartialEq, Eq)]
pub enum Replacement {
    /// A whole image part, `from..to`, whose base64 data is `data` and whose media type is `media`.
    Image { from: usize, to: usize, media: Range<usize>, data: Range<usize> },
    /// A string value with its quotes, `from..to`, whose text between the quotes is `content`.
    Oversized { from: usize, to: usize, content: Range<usize> },
}

/// The longest id a stub keeps, in bytes; a UUID is 36. A longer one is not an id, and a stub never grows with a line.
const MAX_LINK_BYTES: usize = 128;

/// The value of a top-level key that names another line, as written.
#[derive(Debug, PartialEq, Eq)]
pub enum Link {
    /// A string value; the range is the text between the quotes.
    Text(Range<usize>),
    Null,
    /// Any other value.
    Other,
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
    /// The first top-level `uuid`.
    pub uuid: Option<Link>,
    /// The first top-level `parentUuid`.
    pub parent_uuid: Option<Link>,
    /// The first top-level `logicalParentUuid`.
    pub logical_parent_uuid: Option<Link>,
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

/// The value after a colon, as far as a link needs to tell it.
fn link_value_after(line: &[u8], from: usize) -> Link {
    if let Some(text) = string_value_after(line, from) {
        return Link::Text(text);
    }
    let mut at = from;
    while at < line.len() && is_whitespace(line[at]) {
        at += 1;
    }
    let null = line[at..].starts_with(b"null") && line.get(at + 4).is_none_or(|byte| !byte.is_ascii_alphanumeric());
    if null { Link::Null } else { Link::Other }
}

fn run_of(line: &[u8], from: usize, allowed: impl Fn(u8) -> bool) -> usize {
    line[from..].iter().position(|byte| !allowed(*byte)).map_or(line.len(), |length| from + length)
}

/// The value of the key that `key` opens at `at`: the range of its text, a non-empty run of the bytes `allowed` takes,
/// which ends at a closing quote. None when the key is not there or its text is empty or holds another byte.
fn image_value_at(line: &[u8], at: usize, key: &[u8], allowed: impl Fn(u8) -> bool) -> Option<Range<usize>> {
    if !line.get(at..)?.starts_with(key) {
        return None;
    }
    let start = at + key.len();
    let end = run_of(line, start, allowed);
    (end > start && line.get(end) == Some(&b'"')).then_some(start..end)
}

fn is_media_byte(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || b".+/-".contains(&byte)
}

fn is_data_byte(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || b"+/=".contains(&byte)
}

/// The image part that starts at `at`, if one written in Claude Code's compact form does (the media type then the
/// data, or the data then the media type, and no other key), and where it ends.
fn image_part_at(line: &[u8], at: usize) -> Option<(usize, Replacement)> {
    if !line.get(at..)?.starts_with(IMAGE_HEAD) {
        return None;
    }
    let first_at = at + IMAGE_HEAD.len();
    let media_first = line[first_at..].starts_with(MEDIA_KEY);
    let (first, second) = if media_first {
        (image_value_at(line, first_at, MEDIA_KEY, is_media_byte)?, DATA_KEY)
    } else {
        (image_value_at(line, first_at, DATA_KEY, is_data_byte)?, MEDIA_KEY)
    };
    let second_at = first.end + IMAGE_COMMA.len();
    if !line[first.end..].starts_with(IMAGE_COMMA) {
        return None;
    }
    let second = image_value_at(line, second_at, second, if media_first { is_data_byte } else { is_media_byte })?;
    let to = second.end + IMAGE_TAIL.len();
    if !line[second.end..].starts_with(IMAGE_TAIL) {
        return None;
    }
    let (media, data) = if media_first { (first, second) } else { (second, first) };
    Some((to, Replacement::Image { from: at, to, media, data }))
}

/// The index after the whitespace that starts at `from`.
fn skip_whitespace(line: &[u8], from: usize) -> usize {
    run_of(line, from, is_whitespace)
}

/// The index after `literal` when it follows the whitespace that starts at `from`.
fn literal_after(line: &[u8], from: usize, literal: &[u8]) -> Option<usize> {
    let at = skip_whitespace(line, from);
    line.get(at..)?.starts_with(literal).then_some(at + literal.len())
}

/// The index after the object or array that opens at `open`; its strings are walked, so a bracket inside a string does
/// not count. None when it never closes.
fn container_end(line: &[u8], open: usize) -> Option<usize> {
    let mut depth = 0_usize;
    let mut cursor = open;
    while cursor < line.len() {
        match line[cursor] {
            b'{' | b'[' => depth += 1,
            b'}' | b']' => depth -= 1,
            b'"' => cursor = string_end(line, cursor)?,
            _ => {}
        }
        cursor += 1;
        if depth == 0 {
            return Some(cursor);
        }
    }
    None
}

/// The index after the JSON value that starts at `at`: a string, an object or array, or a bare scalar. None when the
/// value is cut short or empty.
fn value_end(line: &[u8], at: usize) -> Option<usize> {
    match *line.get(at)? {
        b'"' => string_end(line, at).map(|end| end + 1),
        b'{' | b'[' => container_end(line, at),
        _ => {
            let end = run_of(line, at, |byte| !is_whitespace(byte) && !b",}]".contains(&byte));
            (end > at).then_some(end)
        }
    }
}

/// The text of the string at `at`, when it is a non-empty run of the bytes `allowed` takes.
fn string_of(line: &[u8], at: usize, allowed: impl Fn(u8) -> bool) -> Option<Range<usize>> {
    let text = string_value_after(line, at)?;
    (!text.is_empty() && run_of(line, text.start, allowed) >= text.end).then_some(text)
}

/// The image part that starts at `at`, if one written the way Pi writes it does: `type` first with the value `image`,
/// then a base64 `data` and a non-empty `mimeType` in either order, in any spacing and with any other keys. Where it
/// ends. A part that lacks either value, repeats one or holds an unusable one is not an image.
fn pi_image_part_at(line: &[u8], at: usize) -> Option<(usize, Replacement)> {
    let mut cursor = literal_after(line, at, b"{")?;
    cursor = literal_after(line, cursor, br#""type""#)?;
    cursor = literal_after(line, cursor, b":")?;
    cursor = literal_after(line, cursor, br#""image""#)?;
    let (mut media, mut data) = (None, None);
    loop {
        cursor = skip_whitespace(line, cursor);
        match *line.get(cursor)? {
            b'}' => break,
            b',' => cursor = skip_whitespace(line, cursor + 1),
            _ => return None,
        }
        let key_end = string_end(line, cursor)?;
        let key = &line[cursor + 1..key_end];
        cursor = skip_whitespace(line, literal_after(line, key_end + 1, b":")?);
        let (slot, allowed): (_, fn(u8) -> bool) = match key {
            b"data" => (&mut data, is_data_byte),
            b"mimeType" => (&mut media, is_media_byte),
            _ => {
                cursor = value_end(line, cursor)?;
                continue;
            }
        };
        if slot.is_some() {
            return None;
        }
        let text = string_of(line, cursor, allowed)?;
        cursor = text.end + 1;
        *slot = Some(text);
    }
    let to = cursor + 1;
    Some((to, Replacement::Image { from: at, to, media: media?, data: data? }))
}

/// Notes what the string that opens at `at` is: a key, whose value may say what the line is, or a value, which is
/// replaced when it is oversized. Answers where the string ends; none when it never closes.
fn note_string(line: &[u8], at: usize, depth: i64, root_key: &mut Range<usize>, found: &mut Scan) -> Option<usize> {
    let end = string_end(line, at)?;
    let content = at + 1..end;
    let mut after = end + 1;
    while after < line.len() && is_whitespace(line[after]) {
        after += 1;
    }
    if line.get(after) == Some(&b':') {
        note_key(line, after + 1, &content, depth, root_key, found);
    } else if content.len() > OVERSIZED_PART_BYTES {
        found.replacements.push(Replacement::Oversized { from: at, to: end + 1, content });
    }
    Some(end)
}

/// Notes a key at `depth` whose value starts at `value_at`: the top-level keys that link a line, and the `type` of the
/// line and of its top-level `attachment`.
fn note_key(line: &[u8], value_at: usize, key: &Range<usize>, depth: i64, root_key: &mut Range<usize>, found: &mut Scan) {
    if depth == 1 {
        *root_key = key.clone();
        note_link(line, value_at, key, found);
    }
    if &line[key.clone()] != b"type" {
        return;
    }
    let Some(value) = string_value_after(line, value_at) else { return };
    if depth == 1 && found.line_type.is_none() {
        found.line_type = Some(value);
    } else if depth == 2 && &line[root_key.clone()] == b"attachment" && found.attachment_type.is_none() {
        found.attachment_type = Some(value);
    }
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
                if let Some((to, image)) = image_part_at(line, at).or_else(|| pi_image_part_at(line, at)) {
                    found.replacements.push(image);
                    at = to;
                    continue;
                }
                depth += 1;
            }
            b'[' => depth += 1,
            b'}' | b']' => depth -= 1,
            b'"' => at = note_string(line, at, depth, &mut root_key, &mut found)?,
            _ => {}
        }
        at += 1;
    }
    Some(found)
}

/// Records the value of a top-level key that links a line to another, the first time the key is seen.
fn note_link(line: &[u8], value_at: usize, key: &Range<usize>, found: &mut Scan) {
    let slot = match &line[key.clone()] {
        b"uuid" => &mut found.uuid,
        b"parentUuid" => &mut found.parent_uuid,
        b"logicalParentUuid" => &mut found.logical_parent_uuid,
        _ => return,
    };
    if slot.is_none() {
        *slot = Some(link_value_after(line, value_at));
    }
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

/// The text of a link as it is written, when it is a string short enough to be an id.
fn id_of<'a>(line: &'a [u8], link: Option<&Link>) -> Option<&'a [u8]> {
    match link {
        Some(Link::Text(text)) if text.len() <= MAX_LINK_BYTES => Some(&line[text.clone()]),
        _ => None,
    }
}

/// What a dropped line leaves behind: a line of only its `type`, `uuid`, and `parentUuid` and `logicalParentUuid` when
/// it has them (a null one stays null), so the lines after it still find their place in the chain. None for a line
/// without a string `uuid`: it is not part of a chain and is dropped whole. The strings are copied as written.
pub fn link_stub(line: &[u8], scan: &Scan) -> Option<Vec<u8>> {
    let uuid = id_of(line, scan.uuid.as_ref())?;
    let mut stub = b"{".to_vec();
    if let Some(kind) = &scan.line_type {
        stub.extend_from_slice(b"\"type\":\"");
        stub.extend_from_slice(&line[kind.clone()]);
        stub.extend_from_slice(b"\",");
    }
    stub.extend_from_slice(b"\"uuid\":\"");
    stub.extend_from_slice(uuid);
    stub.push(b'"');
    for (name, link) in [("parentUuid", &scan.parent_uuid), ("logicalParentUuid", &scan.logical_parent_uuid)] {
        if let Some(id) = id_of(line, link.as_ref()) {
            stub.extend_from_slice(format!(",\"{name}\":\"").as_bytes());
            stub.extend_from_slice(id);
            stub.push(b'"');
        } else if matches!(link, Some(Link::Null)) {
            stub.extend_from_slice(format!(",\"{name}\":null").as_bytes());
        }
    }
    stub.push(b'}');
    Some(stub)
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

    /// An image part of Claude Code's compact form: the media type before the data, or the data before the media type.
    fn image_part(media_first: bool, data: &str) -> String {
        if media_first {
            format!(r#"{{"type":"image","source":{{"type":"base64","media_type":"image/png","data":"{data}"}}}}"#)
        } else {
            format!(r#"{{"type":"image","source":{{"type":"base64","data":"{data}","media_type":"image/png"}}}}"#)
        }
    }

    /// The line `text` as the filter delivers it, its first byte being at `line_start` in the file.
    fn elided(text: &str, line_start: u64) -> String {
        let found = scanned(text);
        let mut out = Vec::new();
        write_elided(&mut out, text.as_bytes(), &found, line_start).expect("a vector takes every write");
        String::from_utf8(out).expect("a reference is text")
    }

    #[test]
    fn an_image_part_becomes_a_reference_in_either_key_order_whatever_its_size() {
        for media_first in [true, false] {
            for length in [8, OVERSIZED_PART_BYTES + 4, 3 * OVERSIZED_PART_BYTES] {
                let data = "QUJD".repeat(length / 4);
                let text = format!(r#"{{"message":{{"content":[{}]}},"uuid":"u"}}"#, image_part(media_first, &data));
                let start = text.find(&data).expect("the data is in the line");
                let end = start + data.len();
                let expected = format!(
                    r#"{{"message":{{"content":[{{"image":{{"line":10,"start":{},"end":{},"media_type":"image/png","bytes":{}}}}}]}},"uuid":"u"}}"#,
                    10 + start,
                    10 + end,
                    data.len() / 4 * 3
                );
                assert_eq!(elided(&text, 10), expected, "media type first: {media_first}, {length} characters of data");
            }
        }
    }

    #[test]
    fn an_image_part_with_another_key_is_not_an_image() {
        let extra = [
            r#"{"type":"image","source":{"type":"base64","data":"QQ==","media_type":"image/png","extra":1}}"#,
            r#"{"type":"image","source":{"type":"base64","media_type":"image/png","data":"QQ==","extra":1}}"#,
            r#"{"type":"image","source":{"type":"base64","extra":1,"data":"QQ==","media_type":"image/png"}}"#,
            r#"{"type":"image","source":{"type":"base64","data":"QQ==","media_type":"image/png"},"extra":1}"#,
        ];
        for text in extra {
            assert!(scanned(text).replacements.is_empty(), "{text}");
        }
    }

    #[test]
    fn a_data_first_image_part_in_another_spacing_is_not_an_image() {
        let spaced = r#"{"type": "image", "source": {"type": "base64", "data": "QQ==", "media_type": "image/png"}}"#;
        assert!(scanned(spaced).replacements.is_empty());
    }

    #[test]
    fn a_truncated_image_part_is_not_an_image_in_either_key_order() {
        for media_first in [true, false] {
            let whole = image_part(media_first, "QUJD");
            for cut in [whole.len() - 1, whole.len() - 2, whole.len() - 3, whole.len() - 17, whole.len() - 30] {
                let found = scan(whole[..cut].as_bytes());
                assert!(found.is_none_or(|found| found.replacements.is_empty()), "media type first: {media_first}, cut at {cut}");
            }
        }
    }

    #[test]
    fn a_data_first_image_part_with_no_media_type_is_not_an_image() {
        let text = r#"{"type":"image","source":{"type":"base64","data":"QQ==","media_type":""}}"#;
        assert!(scanned(text).replacements.is_empty());
    }

    /// An image part of Pi's form: the data then the media type (as Pi writes it), or the media type then the data.
    fn pi_image_part(data_first: bool, data: &str) -> String {
        if data_first {
            format!(r#"{{"type":"image","data":"{data}","mimeType":"image/png"}}"#)
        } else {
            format!(r#"{{"type":"image","mimeType":"image/png","data":"{data}"}}"#)
        }
    }

    /// The reference the filter writes for a part whose data is `data`, in a line that starts at byte 10 of the file.
    fn reference_for(text: &str, data: &str, media: &str) -> String {
        let start = 10 + text.find(data).expect("the data is in the line");
        format!(
            r#"{{"image":{{"line":10,"start":{start},"end":{},"media_type":"{media}","bytes":{}}}}}"#,
            start + data.len(),
            data.len() / 4 * 3
        )
    }

    #[test]
    fn a_pi_image_part_becomes_a_reference_in_either_key_order_whatever_its_size() {
        for data_first in [true, false] {
            for length in [4, 8, OVERSIZED_PART_BYTES + 4, 3 * OVERSIZED_PART_BYTES] {
                let data = "QUJD".repeat(length / 4);
                let part = pi_image_part(data_first, &data);
                let text = format!(r#"{{"message":{{"content":[{part}]}},"id":"u"}}"#);
                let expected = text.replace(&part, &reference_for(&text, &data, "image/png"));
                assert_eq!(elided(&text, 10), expected, "data first: {data_first}, {length} characters of data");
            }
        }
    }

    #[test]
    fn a_pi_image_part_in_any_spacing_becomes_a_reference() {
        let part = r#"{ "type" : "image" ,
            "data" : "QUJD" , "mimeType" : "image/webp" }"#;
        let text = format!(r#"{{"content":[{part}]}}"#);
        let expected = text.replace(part, &reference_for(&text, "QUJD", "image/webp"));
        assert_eq!(elided(&text, 10), expected);
    }

    #[test]
    fn a_pi_image_part_with_other_keys_becomes_a_reference() {
        let parts = [
            r#"{"type":"image","data":"QUJD","mimeType":"image/png","extra":1}"#,
            r#"{"type":"image","extra":"a } , \" b","data":"QUJD","mimeType":"image/png"}"#,
            r#"{"type":"image","data":"QUJD","extra":{"a":[1,"}",{"b":null}]},"mimeType":"image/png"}"#,
            r#"{"type":"image","mimeType":"image/png","data":"QUJD","cache":true,"n":-1.5e3,"z":null}"#,
        ];
        for part in parts {
            let text = format!(r#"{{"content":[{part}],"id":"u"}}"#);
            let expected = text.replace(part, &reference_for(&text, "QUJD", "image/png"));
            assert_eq!(elided(&text, 10), expected, "{part}");
        }
    }

    #[test]
    fn a_pi_image_part_without_a_usable_data_or_media_type_is_not_an_image() {
        let parts = [
            r#"{"type":"image","data":"QUJD","mimeType":""}"#,
            r#"{"type":"image","mimeType":"","data":"QUJD"}"#,
            r#"{"type":"image","data":"QUJD"}"#,
            r#"{"type":"image","mimeType":"image/png"}"#,
            r#"{"type":"image","data":"","mimeType":"image/png"}"#,
            r#"{"type":"image","data":null,"mimeType":"image/png"}"#,
            r#"{"type":"image","data":"QU JD","mimeType":"image/png"}"#,
            r#"{"type":"image","data":"QUJD","data":"QUJD","mimeType":"image/png"}"#,
            r#"{"type":"text","data":"QUJD","mimeType":"image/png"}"#,
            r#"{"data":"QUJD","type":"image","mimeType":"image/png"}"#,
            r#"{"type":"image","data":"QUJD","mimeType":"image/png""#,
        ];
        for part in parts {
            assert!(scan(part.as_bytes()).is_none_or(|found| found.replacements.is_empty()), "{part}");
        }
    }

    #[test]
    fn a_large_pi_part_that_is_not_an_image_is_still_elided_as_a_string() {
        let text = format!(r#"{{"type":"image","data":"{}","mimeType":""}}"#, "QUJD".repeat(OVERSIZED_PART_BYTES / 4 + 1));
        let found = scanned(&text);
        assert!(matches!(found.replacements.as_slice(), [Replacement::Oversized { .. }]));
    }

    #[test]
    fn a_line_with_both_agents_image_parts_replaces_each() {
        let text = format!("[{},{}]", image_part(true, "QUJD"), pi_image_part(true, "QUJD"));
        let found = scanned(&text);
        assert!(matches!(found.replacements.as_slice(), [Replacement::Image { .. }, Replacement::Image { .. }]));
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
