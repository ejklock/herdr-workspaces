//! Checks every argument before anything is read: numbers, positions, the root, and transcript paths. No value read
//! from a file is ever used as a path or a command; only these checked arguments are.
//!
//! A transcript path is checked again each time it is opened, not once: a file or a folder swapped for a symlink after
//! the call started is found at the next open. The open itself refuses a symlink as the last name, so nothing swaps
//! between the check and the open at that name.

use crate::failure::Failure;
use crate::follow::Identity;
use std::fs::{self, File, OpenOptions};
use std::io::ErrorKind;
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::time::Duration;

/// `O_NOFOLLOW` on Linux for x86, x86-64 and RISC-V (the generic value).
#[cfg(all(target_os = "linux", any(target_arch = "x86", target_arch = "x86_64", target_arch = "riscv64")))]
const O_NOFOLLOW: i32 = 0o400_000;
/// `O_NOFOLLOW` on Linux for 32-bit and 64-bit ARM.
#[cfg(all(target_os = "linux", any(target_arch = "arm", target_arch = "aarch64")))]
const O_NOFOLLOW: i32 = 0o100_000;
/// `O_NOFOLLOW` on macOS.
#[cfg(target_os = "macos")]
const O_NOFOLLOW: i32 = 0x100;
/// `O_NONBLOCK` on Linux: opening a named pipe for reading then returns at once instead of waiting for a writer.
#[cfg(target_os = "linux")]
const O_NONBLOCK: i32 = 0o4000;
/// `O_NONBLOCK` on macOS.
#[cfg(target_os = "macos")]
const O_NONBLOCK: i32 = 0x4;
/// The error a symlink at the last name gives under `O_NOFOLLOW`.
#[cfg(target_os = "linux")]
const ELOOP: i32 = 40;
#[cfg(target_os = "macos")]
const ELOOP: i32 = 62;
#[cfg(not(any(
    all(target_os = "linux", any(target_arch = "x86", target_arch = "x86_64", target_arch = "riscv64", target_arch = "arm", target_arch = "aarch64")),
    target_os = "macos"
)))]
compile_error!("O_NOFOLLOW is only known for Linux on x86, x86-64, RISC-V and ARM, and for macOS");

const MIN_TICK_MS: u64 = 10;
const MAX_TICK_MS: u64 = 1000;
const MAX_DIGITS: usize = 15;
const MAX_AGENT_ID: usize = 64;

/// A projects folder: the text it was given as, and where it really is once symlinks are resolved.
#[derive(Debug)]
pub struct Root {
    lexical: String,
    real: PathBuf,
}

/// Where in a transcript a wanted file is read from.
#[derive(Debug, PartialEq, Eq)]
pub enum Where {
    /// From this offset, which is the start of a line, to the end; the call may wait for growth. When the identity of
    /// the file the offset was read from is given and the file is another, the offset means nothing in it.
    From { offset: u64, identity: Option<Identity> },
    /// The last bytes (the number), from the first line start inside them.
    Tail(u64),
    /// The `width` bytes before the line start `end`, from the first line start inside them.
    Before { end: u64, width: u64 },
}

/// A plain decimal number of at most fifteen digits.
pub fn number(text: &str, what: &str) -> Result<u64, Failure> {
    if text.is_empty() || text.len() > MAX_DIGITS || !text.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err(Failure::refused(format!("{what} refused: {text:?}")));
    }
    text.parse().map_err(|_| Failure::refused(format!("{what} refused: {text:?}")))
}

/// How often a command that waits looks at its files: a plain number of milliseconds from 10 to 1000.
pub fn tick(text: &str) -> Result<Duration, Failure> {
    let milliseconds = number(text, "tick")?;
    if !(MIN_TICK_MS..=MAX_TICK_MS).contains(&milliseconds) {
        return Err(Failure::refused(format!("tick is not from {MIN_TICK_MS} to {MAX_TICK_MS} milliseconds: {text}")));
    }
    Ok(Duration::from_millis(milliseconds))
}

/// Text without control characters, for paths.
pub fn plain_text(text: &str, what: &str) -> Result<(), Failure> {
    if text.is_empty() || text.chars().any(char::is_control) {
        return Err(Failure::refused(format!("{what} is empty or holds a control character")));
    }
    Ok(())
}

/// A session id in UUID form: 8-4-4-4-12 hexadecimal digits.
pub fn is_uuid(text: &str) -> bool {
    let groups: Vec<&str> = text.split('-').collect();
    let lengths = [8, 4, 4, 4, 12];
    groups.len() == lengths.len()
        && groups.iter().zip(lengths).all(|(group, length)| group.len() == length && group.bytes().all(|byte| byte.is_ascii_hexdigit()))
}

/// A key a previous usage scan printed: letters, digits and `_.:-`, at most 257 bytes.
pub fn usage_key(text: &str) -> Result<(), Failure> {
    if text.is_empty() || text.len() > 257 || !text.bytes().all(|byte| byte.is_ascii_alphanumeric() || b"_.:-".contains(&byte)) {
        return Err(Failure::refused("key refused"));
    }
    Ok(())
}

/// An absolute folder that exists.
pub fn root(text: &str) -> Result<Root, Failure> {
    plain_text(text, "root")?;
    if !Path::new(text).is_absolute() {
        return Err(Failure::refused(format!("root is not absolute: {text}")));
    }
    let real = fs::canonicalize(text).map_err(|_| Failure::missing(format!("no such root: {text}")))?;
    Ok(Root { lexical: text.to_string(), real })
}

fn is_folder_name(name: &str) -> bool {
    !name.is_empty() && !name.starts_with('.') && name.bytes().all(|byte| byte.is_ascii_alphanumeric() || b"_.-".contains(&byte))
}

fn is_agent_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= MAX_AGENT_ID && id.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
}

fn layout_is_a_transcript(relative: &str) -> Result<(), Failure> {
    let parts: Vec<&str> = relative.split('/').collect();
    let refused = || Failure::refused(format!("path is neither a transcript nor a sub-agent's: {relative}"));
    match parts.as_slice() {
        [folder, file] if is_folder_name(folder) => {
            let stem = file.strip_suffix(".jsonl").ok_or_else(refused)?;
            if is_uuid(stem) { Ok(()) } else { Err(Failure::refused(format!("session id is not a UUID: {stem}"))) }
        }
        [folder, session, "subagents", file] if is_folder_name(folder) => {
            if !is_uuid(session) {
                return Err(Failure::refused(format!("session id is not a UUID: {session}")));
            }
            let id = file.strip_prefix("agent-").and_then(|rest| rest.strip_suffix(".jsonl")).ok_or_else(refused)?;
            if is_agent_id(id) { Ok(()) } else { Err(Failure::refused(format!("agent id refused: {id}"))) }
        }
        _ => Err(refused()),
    }
}

/// A transcript path that has the allowed shape under the root. It holds the text only: every open resolves it again.
#[derive(Debug, Clone)]
pub struct Transcript(String);

impl Transcript {
    /// The path as it was given.
    pub fn text(&self) -> &str {
        &self.0
    }
}

/// A transcript path under the root, in one of the two layouts, which opens as a regular file still under the root
/// once symlinks are resolved.
pub fn transcript(root: &Root, text: &str) -> Result<Transcript, Failure> {
    plain_text(text, "path")?;
    let relative = text
        .strip_prefix(root.lexical.as_str())
        .and_then(|rest| rest.strip_prefix('/'))
        .ok_or_else(|| Failure::refused(format!("path is not under the root: {text}")))?;
    layout_is_a_transcript(relative)?;
    let checked = Transcript(text.to_string());
    root.open(&checked)?;
    Ok(checked)
}

impl Root {
    /// Opens the transcript after resolving it again: the resolved path must lie under the root in one of the two
    /// transcript layouts and the opened file must be a regular file. Opening refuses a symlink as the last name and
    /// never waits on a named pipe.
    ///
    /// # Errors
    /// Exit 3 when the path is gone, leaves the root, resolves to something that is not a transcript's name, is a
    /// symlink at the last name or is not a regular file.
    pub fn open(&self, transcript: &Transcript) -> Result<File, Failure> {
        let text = transcript.text();
        let real = fs::canonicalize(text).map_err(|_| Failure::missing(format!("no such file: {text}")))?;
        if !real.starts_with(&self.real) {
            return Err(Failure::missing(format!("path leaves the root: {text}")));
        }
        let resolved = real.strip_prefix(&self.real).ok().and_then(Path::to_str);
        if resolved.is_none_or(|relative| layout_is_a_transcript(relative).is_err()) {
            return Err(Failure::missing(format!("path resolves to something that is not a transcript: {text}")));
        }
        let file = OpenOptions::new().read(true).custom_flags(O_NOFOLLOW | O_NONBLOCK).open(&real).map_err(|error| {
            if error.kind() == ErrorKind::NotFound || error.raw_os_error() == Some(ELOOP) {
                Failure::missing(format!("no such file: {text}"))
            } else {
                Failure::from(error)
            }
        })?;
        if !file.metadata()?.is_file() {
            return Err(Failure::missing(format!("not a regular file: {text}")));
        }
        Ok(file)
    }
}

/// Where in a file to read: an offset, optionally followed by `@` and the identity of the file it was read from
/// (`OFFSET@VOLUME:ID`, both in hex), `tail:W` or `before:E:W`.
pub fn parse_where(text: &str) -> Result<Where, Failure> {
    if let Some(width) = text.strip_prefix("tail:") {
        return Ok(Where::Tail(number(width, "where")?));
    }
    if let Some(rest) = text.strip_prefix("before:") {
        let (end, width) = rest.split_once(':').ok_or_else(|| Failure::refused(format!("where refused: {text}")))?;
        return Ok(Where::Before { end: number(end, "where")?, width: number(width, "where")? });
    }
    let (offset, identity) = match text.split_once('@') {
        Some((offset, identity)) => (offset, Some(Identity::parse(identity)?)),
        None => (text, None),
    };
    Ok(Where::From { offset: number(offset, "where")?, identity })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    #[test]
    fn opening_with_the_no_follow_flag_refuses_a_symlink_with_the_error_the_open_maps_to_exit_3() {
        let folder = std::env::temp_dir().join(format!("reader-helper-args-{}", std::process::id()));
        fs::create_dir_all(&folder).expect("the folder is created");
        let (target, link) = (folder.join("target"), folder.join("link"));
        fs::write(&target, "x").expect("the target is written");
        symlink(&target, &link).expect("the symlink is created");
        let refused = OpenOptions::new().read(true).custom_flags(O_NOFOLLOW | O_NONBLOCK).open(&link);
        let plain = OpenOptions::new().read(true).custom_flags(O_NOFOLLOW | O_NONBLOCK).open(&target);
        fs::remove_dir_all(&folder).expect("the folder is removed");
        assert_eq!(refused.expect_err("a symlink is refused").raw_os_error(), Some(ELOOP));
        assert!(plain.is_ok(), "a plain file still opens");
    }
}
