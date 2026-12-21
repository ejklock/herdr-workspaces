//! `usage`: the token totals of a transcript from an offset on, each message counted once.
//!
//! The rules are those of JavaScript's `JSON.parse`, because the plugin reads the same lines in TypeScript. A line
//! counts when it holds `"usage"`, parses as JSON and carries `message.usage` as an object; a key written twice takes
//! its last value; `usage` that is an array, a string, a number or null counts nothing for the line. A count is a
//! number that is whole and not negative: `2`, `2.0` and `2e0` are 2; `1.5`, `-3` and a string count nothing for
//! that field, and the other fields of the line still count. A count past the largest 64-bit integer stops at it.
//!
//! A message is the pair `message.id` and `requestId`, each of letters, digits and `_.-`; a line without either is not
//! counted. The first line of a pair counts and later lines of it do not, in this file and, through the `recent` keys
//! a scan prints and the next one is given, in the files after it. A line that counted nothing leaves its pair free
//! for a later line.

use crate::args::{Root, Transcript};
use crate::failure::Failure;
use serde_json::Value;
use std::collections::HashSet;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};

const RECENT_KEYS: usize = 64;
const READ_BUFFER: usize = 256 * 1024;
const MARKER: &[u8] = b"\"usage\"";
const COUNTED_FIELDS: [&str; 4] = ["input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"];

/// A token count as `JSON.parse` would give it: a whole, non-negative number counts as itself, anything else as
/// nothing.
fn count(value: Option<&Value>) -> u64 {
    let Some(Value::Number(number)) = value else { return 0 };
    if let Some(whole) = number.as_u64() {
        return whole;
    }
    match number.as_f64() {
        // A float cast to an integer stops at the largest one, which is the rule for a count that is too large.
        Some(float) if float.is_finite() && float >= 0.0 && float.fract() == 0.0 => float as u64,
        _ => 0,
    }
}

#[derive(Default)]
struct Totals {
    messages: u64,
    input: u64,
    output: u64,
    creation: u64,
    read: u64,
}

fn is_id(text: &str) -> bool {
    !text.is_empty() && text.len() <= 128 && text.bytes().all(|byte| byte.is_ascii_alphanumeric() || b"_.-".contains(&byte))
}

fn mentions_usage(line: &[u8]) -> bool {
    line.windows(MARKER.len()).any(|window| window == MARKER)
}

/// The message key and the four counts of a line that counts.
fn counted(line: &[u8]) -> Option<(String, [u64; 4])> {
    if !mentions_usage(line) {
        return None;
    }
    let parsed: Value = serde_json::from_slice(line).ok()?;
    let request = parsed.get("requestId")?.as_str()?;
    let message = parsed.get("message")?;
    let id = message.get("id")?.as_str()?;
    let usage = message.get("usage")?.as_object()?;
    (is_id(id) && is_id(request)).then(|| (format!("{id}:{request}"), COUNTED_FIELDS.map(|field| count(usage.get(field)))))
}

/// Scans the transcript from `offset` to its end and prints one JSON line: the totals of the range, where the next
/// scan starts, and the last 64 keys seen, oldest first. `recent` are the keys a previous scan printed.
pub fn run(root: &Root, path: &Transcript, offset: u64, recent: &[String], out: &mut impl Write) -> Result<(), Failure> {
    let mut file = root.open(path)?;
    let size = file.metadata()?.len();
    if offset > size {
        return Err(Failure::refused("offset is past the end of the file"));
    }
    file.seek(SeekFrom::Start(offset))?;
    let mut reader = BufReader::with_capacity(READ_BUFFER, file.take(size - offset));
    let mut seen: HashSet<String> = recent.iter().cloned().collect();
    let mut order: Vec<String> = recent.to_vec();
    let mut totals = Totals::default();
    let mut next = offset;
    let mut line = Vec::new();
    loop {
        line.clear();
        let read = reader.read_until(b'\n', &mut line)?;
        if read == 0 || line.last() != Some(&b'\n') {
            break;
        }
        next += read as u64;
        line.pop();
        let Some((key, usage)) = counted(&line) else { continue };
        if !seen.insert(key.clone()) {
            continue;
        }
        order.push(key);
        totals.messages += 1;
        let [input, output, creation, read] = usage;
        totals.input = totals.input.saturating_add(input);
        totals.output = totals.output.saturating_add(output);
        totals.creation = totals.creation.saturating_add(creation);
        totals.read = totals.read.saturating_add(read);
    }
    let last: Vec<String> = order[order.len().saturating_sub(RECENT_KEYS)..].iter().map(|key| format!("\"{key}\"")).collect();
    writeln!(
        out,
        "{{\"messages\":{},\"input_tokens\":{},\"output_tokens\":{},\"cache_creation_input_tokens\":{},\"cache_read_input_tokens\":{},\"next\":{next},\"recent\":[{}]}}",
        totals.messages,
        totals.input,
        totals.output,
        totals.creation,
        totals.read,
        last.join(",")
    )?;
    Ok(())
}
