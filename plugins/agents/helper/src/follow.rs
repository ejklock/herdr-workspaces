//! `follow`: the whole new lines of transcripts, filtered by the reference rules, with their byte ranges.
//!
//! Output records, tab separated, one per line:
//! `L <index> <start> <end> <text>` a delivered line (`end` is the byte after its newline);
//! `F <index> <next> <size> <more> <first>` where a file continues, the size seen, whether the budget stopped it
//! (1 or 0) and where its first whole line starts (empty: none);
//! `S <index> <size>` the file is shorter than the offset asked.

use crate::args::{Root, Transcript, Where};
use crate::elide::{self, Scan};
use crate::failure::Failure;
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::thread;
use std::time::Duration;

/// How often `follow` looks at the files while it waits, unless `--tick` says otherwise.
pub const TICK: Duration = Duration::from_millis(20);
const READ_BUFFER: usize = 256 * 1024;

/// One wanted file.
#[derive(Debug)]
pub struct Wanted {
    pub path: Transcript,
    pub at: Where,
}

/// The bytes to read for a wanted file: where from, where to, and whether the first record is only the tail of a line
/// that began before the window.
fn window(at: &Where, size: u64) -> Option<(u64, u64, bool)> {
    let (to, width) = match at {
        Where::From(offset) => return (*offset <= size).then_some((*offset, size, false)),
        Where::Tail(width) => (size, *width),
        Where::Before { end, width } => ((*end).min(size), *width),
    };
    let start = to.saturating_sub(width);
    Some(if start > 0 { (start - 1, to, true) } else { (0, to, false) })
}

/// Looks at one open file from `at` and writes the records for it: its whole lines that pass the filter, where it
/// continues, or that it is shorter than the offset asked. Returns whether the call has an answer: a whole line was
/// looked at, or the file was found shorter than the offset.
fn look(index: usize, mut file: File, at: &Where, budget: u64, out: &mut impl Write) -> Result<bool, Failure> {
    let size = file.metadata()?.len();
    let always = !matches!(at, Where::From(_));
    let Some((from, to, align)) = window(at, size) else {
        writeln!(out, "S\t{index}\t{size}")?;
        return Ok(true);
    };
    file.seek(SeekFrom::Start(from))?;
    let mut reader = BufReader::with_capacity(READ_BUFFER, file.take(to.saturating_sub(from)));
    let mut line = Vec::new();
    let (mut position, mut next, mut records, mut looked, mut delivered) = (from, from, 0_u64, 0_u64, 0_u64);
    let mut first: Option<u64> = None;
    let mut more = false;
    loop {
        line.clear();
        let read = reader.read_until(b'\n', &mut line)?;
        if read == 0 || line.last() != Some(&b'\n') {
            break;
        }
        line.pop();
        let (start, end) = (position, position + read as u64);
        position = end;
        records += 1;
        next = end;
        if align && records == 1 {
            continue;
        }
        looked += 1;
        first.get_or_insert(start);
        let scan = elide::scan(&line);
        if scan.as_ref().is_some_and(|found| elide::is_bookkeeping(&line, found)) {
            continue;
        }
        deliver(out, index, &line, scan.as_ref(), start, end)?;
        delivered += elide::elided_len(&line, scan.as_ref(), start) as u64 + 1;
        if delivered >= budget {
            more = true;
            break;
        }
    }
    if always || looked > 0 {
        let first = first.map(|start| start.to_string()).unwrap_or_default();
        writeln!(out, "F\t{index}\t{next}\t{size}\t{}\t{first}", u8::from(more))?;
    }
    Ok(looked > 0)
}

fn deliver(out: &mut impl Write, index: usize, line: &[u8], scan: Option<&Scan>, start: u64, end: u64) -> Result<(), Failure> {
    write!(out, "L\t{index}\t{start}\t{end}\t")?;
    match scan {
        Some(found) => elide::write_elided(out, line, found, start)?,
        None => out.write_all(line)?,
    }
    out.write_all(b"\n")?;
    Ok(())
}

/// Looks at every wanted file; when every position is a line start and nothing is new, waits up to `seconds` for a
/// file to grow, looking every `tick`, and answers for the files that did. Every look opens the file again through
/// the root, so a file or folder swapped for a symlink that leaves the root ends the call with exit 3.
pub fn run(root: &Root, seconds: u64, budget: u64, wanted: &[Wanted], tick: Duration, out: &mut impl Write) -> Result<(), Failure> {
    let waits = wanted.iter().all(|file| matches!(file.at, Where::From(_)));
    let mut advanced = false;
    let mut examined = Vec::with_capacity(wanted.len());
    for (index, file) in wanted.iter().enumerate() {
        let open = root.open(&file.path)?;
        examined.push(open.metadata()?.len());
        advanced |= look(index, open, &file.at, budget, out)?;
    }
    if advanced || !waits {
        return Ok(());
    }
    let steps = (u128::from(seconds) * 1000).div_ceil(tick.as_millis().max(1));
    for _ in 0..steps {
        thread::sleep(tick);
        for (index, file) in wanted.iter().enumerate() {
            let open = root.open(&file.path)?;
            let size = open.metadata()?.len();
            if size != examined[index] {
                advanced |= look(index, open, &file.at, budget, out)?;
            }
            examined[index] = size;
        }
        if advanced {
            return Ok(());
        }
    }
    Ok(())
}
