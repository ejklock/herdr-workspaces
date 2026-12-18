//! `follow`: the whole new lines of transcripts, filtered by the reference rules, with their byte ranges.
//!
//! Output records, tab separated, one per line:
//! `L <index> <start> <end> <text>` a delivered line (`end` is the byte after its newline); a line dropped as
//! bookkeeping that has a string `uuid` is delivered as a stub of its `type`, `uuid`, `parentUuid` and `logicalParentUuid`;
//! `F <index> <next> <size> <more> <first> <identity>` where a file continues, the size seen, whether the budget
//! stopped it (1 or 0), where its first whole line starts (empty: none) and which file it is (`VOLUME:ID`, both hex);
//! `S <index> <size>` the file is shorter than the offset asked, or is not the file the offset was read from (the
//! identity given with the offset differs, or, while `follow` waits, another file was renamed over the path): the
//! reader starts again from the new file's start.

use crate::args::{Root, Transcript, Where};
use crate::elide;
use crate::failure::Failure;
use std::fmt;
use std::fs::File;
use std::io::{self, BufRead, BufReader, Read, Seek, SeekFrom, Write};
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

/// Which file an open handle is, apart from its name and its length: the volume it lives on and its id there. Wide
/// enough for a 128-bit file id (ReFS) and a volume serial; on Unix the device and the inode. Two files that exist at
/// the same time never share one, so a file renamed over a path is told from the one it replaces.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Identity {
    volume: u64,
    id: u128,
}

impl Identity {
    /// Reads an identity as it is written on the wire: `VOLUME:ID`, each part 1 to 16 (volume) or 1 to 32 (id)
    /// hexadecimal digits and nothing else.
    ///
    /// # Errors
    /// Exit 2 when the text is not in that form.
    pub fn parse(text: &str) -> Result<Self, Failure> {
        let refused = || Failure::refused(format!("identity refused: {text:?}"));
        let (volume, id) = text.split_once(':').ok_or_else(refused)?;
        let hex = |part: &str, most: usize| (1..=most).contains(&part.len()) && part.bytes().all(|byte| byte.is_ascii_hexdigit());
        if !hex(volume, 16) || !hex(id, 32) {
            return Err(refused());
        }
        Ok(Self { volume: u64::from_str_radix(volume, 16).map_err(|_| refused())?, id: u128::from_str_radix(id, 16).map_err(|_| refused())? })
    }
}

impl fmt::Display for Identity {
    fn fmt(&self, out: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(out, "{:x}:{:x}", self.volume, self.id)
    }
}

/// The identity of an open file: its device and inode, which stay the file's while it is open and are not given to
/// another file meanwhile.
///
/// # Errors
/// The I/O error of asking the system about the handle.
#[cfg(unix)]
fn identity_of(file: &File) -> io::Result<Identity> {
    use std::os::unix::fs::MetadataExt;
    let metadata = file.metadata()?;
    Ok(Identity { volume: metadata.dev(), id: u128::from(metadata.ino()) })
}

/// The identity of an open file: the serial number of its volume and its 128-bit file id, which stay the file's while
/// it is open and are not given to another file meanwhile.
///
/// # Errors
/// The I/O error of asking the system about the handle, which a file system without file ids (FAT) gives.
#[cfg(windows)]
fn identity_of(file: &File) -> io::Result<Identity> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::{FILE_ID_INFO, FileIdInfo, GetFileInformationByHandleEx};
    let mut info = FILE_ID_INFO::default();
    let size = u32::try_from(size_of::<FILE_ID_INFO>()).expect("a file id record is a few bytes");
    // SAFETY: the handle is open for as long as `file` is borrowed, and `info` is a writable FILE_ID_INFO of `size` bytes.
    let asked = unsafe { GetFileInformationByHandleEx(file.as_raw_handle(), FileIdInfo, std::ptr::from_mut(&mut info).cast(), size) };
    if asked == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(Identity { volume: info.VolumeSerialNumber, id: u128::from_le_bytes(info.FileId.Identifier) })
}

/// What one look at a wanted file saw: which file it was and how long.
#[derive(Clone, Copy, Debug)]
struct Seen {
    identity: Identity,
    size: u64,
}

impl Seen {
    fn of(file: &File) -> io::Result<Self> {
        Ok(Self { identity: identity_of(file)?, size: file.metadata()?.len() })
    }
}

/// The bytes to read for a wanted file: where from, where to, and whether the first record is only the tail of a line
/// that began before the window.
fn window(at: &Where, size: u64) -> Option<(u64, u64, bool)> {
    let (to, width) = match at {
        Where::From { offset, .. } => return (*offset <= size).then_some((*offset, size, false)),
        Where::Tail(width) => (size, *width),
        Where::Before { end, width } => ((*end).min(size), *width),
    };
    let start = to.saturating_sub(width);
    Some(if start > 0 { (start - 1, to, true) } else { (0, to, false) })
}

/// Looks at one open file, whose identity is `identity`, from `at` and writes the records for it: its whole lines that
/// pass the filter, where it continues, or that it is shorter than the offset asked. `replaced` says the file is not
/// the one the offset was read from, so the offset means nothing in it and the answer is that it is shorter, whatever
/// its size. Returns whether the call has an answer: a whole line was looked at, or the file was found shorter than
/// the offset or replaced.
fn look(index: usize, mut file: &File, identity: Identity, at: &Where, budget: u64, replaced: bool, out: &mut impl Write) -> Result<bool, Failure> {
    let size = file.metadata()?.len();
    let always = !matches!(at, Where::From { .. });
    let Some((from, to, align)) = window(at, size).filter(|_| !replaced) else {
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
        let Some(length) = deliver(out, index, &line, start, end)? else { continue };
        delivered += length as u64 + 1;
        if delivered >= budget {
            more = true;
            break;
        }
    }
    if always || looked > 0 {
        let first = first.map(|start| start.to_string()).unwrap_or_default();
        writeln!(out, "F\t{index}\t{next}\t{size}\t{}\t{first}\t{identity}", u8::from(more))?;
    }
    Ok(looked > 0)
}

/// Writes the record of one line: the line with its references, the stub of a bookkeeping line that has a `uuid`, or
/// nothing for a bookkeeping line that has none. Answers the length of what it wrote without the record's head and
/// newline, which the budget counts; none when nothing was written.
fn deliver(out: &mut impl Write, index: usize, line: &[u8], start: u64, end: u64) -> Result<Option<usize>, Failure> {
    let scan = elide::scan(line);
    if let Some(found) = scan.as_ref().filter(|found| elide::is_bookkeeping(line, found)) {
        return deliver_stub(out, index, elide::link_stub(line, found), start, end);
    }
    write!(out, "L\t{index}\t{start}\t{end}\t")?;
    match &scan {
        Some(found) => elide::write_elided(out, line, found, start)?,
        None => out.write_all(line)?,
    }
    out.write_all(b"\n")?;
    Ok(Some(elide::elided_len(line, scan.as_ref(), start)))
}

/// Writes the record of a stub, if the dropped line left one; answers its length.
fn deliver_stub(out: &mut impl Write, index: usize, stub: Option<Vec<u8>>, start: u64, end: u64) -> Result<Option<usize>, Failure> {
    let Some(stub) = stub else { return Ok(None) };
    write!(out, "L\t{index}\t{start}\t{end}\t")?;
    out.write_all(&stub)?;
    out.write_all(b"\n")?;
    Ok(Some(stub.len()))
}

/// Looks at every wanted file; when every position is a line start and nothing is new, waits up to `seconds` for a
/// file to change, looking every `tick`, and answers for the files that did. A file that was replaced while it waited
/// (another file now stands at its path) is answered as shorter, the same way a file that shrank is, so the reader
/// starts it again from the beginning. Every look opens the file again through the root, so a file or folder swapped
/// for a symlink that leaves the root ends the call with exit 3.
pub fn run(root: &Root, seconds: u64, budget: u64, wanted: &[Wanted], tick: Duration, out: &mut impl Write) -> Result<(), Failure> {
    let waits = wanted.iter().all(|file| matches!(file.at, Where::From { .. }));
    let mut first = first_look(root, budget, wanted, out)?;
    if first.advanced || !waits {
        return Ok(());
    }
    let steps = (u128::from(seconds) * 1000).div_ceil(tick.as_millis().max(1));
    for _ in 0..steps {
        thread::sleep(tick);
        if look_again(root, budget, wanted, &mut first.examined, out)? {
            return Ok(());
        }
    }
    Ok(())
}

/// What the first look at every wanted file left: whether it has an answer, what each file was seen to be, and the
/// open files themselves.
struct FirstLook {
    advanced: bool,
    examined: Vec<Seen>,
    /// The first look's files stay open to the end of the call, so that no new file at a path is given the inode of
    /// the one that was there.
    _held: Vec<File>,
}

/// The identity the offset of a wanted file was read from, when the caller gave one.
fn identity_given(at: &Where) -> Option<Identity> {
    if let Where::From { identity, .. } = at { *identity } else { None }
}

/// The first look at every wanted file: a file whose identity is not the one given with its offset is answered as
/// replaced.
fn first_look(root: &Root, budget: u64, wanted: &[Wanted], out: &mut impl Write) -> Result<FirstLook, Failure> {
    let mut first = FirstLook { advanced: false, examined: Vec::with_capacity(wanted.len()), _held: Vec::with_capacity(wanted.len()) };
    for (index, file) in wanted.iter().enumerate() {
        let open = root.open(&file.path)?;
        let seen = Seen::of(&open)?;
        let replaced = identity_given(&file.at).is_some_and(|given| given != seen.identity);
        first.advanced |= look(index, &open, seen.identity, &file.at, budget, replaced, out)?;
        first.examined.push(seen);
        first._held.push(open);
    }
    Ok(first)
}

/// One more look at every wanted file during the wait: a file that grew, shrank or is another file than the one first
/// seen is looked at again. Answers whether any of them gave an answer.
fn look_again(root: &Root, budget: u64, wanted: &[Wanted], examined: &mut [Seen], out: &mut impl Write) -> Result<bool, Failure> {
    let mut advanced = false;
    for (index, file) in wanted.iter().enumerate() {
        let open = root.open(&file.path)?;
        let seen = Seen::of(&open)?;
        let replaced = seen.identity != examined[index].identity;
        if replaced || seen.size != examined[index].size {
            advanced |= look(index, &open, seen.identity, &file.at, budget, replaced, out)?;
        }
        examined[index] = seen;
    }
    Ok(advanced)
}
