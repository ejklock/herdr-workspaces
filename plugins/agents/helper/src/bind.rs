//! `bind`: the session id of a Claude Code process, only when two facts agree. `sessions/<pid>.json` is read by name
//! (the folder is never listed: key files sit beside it), and its `procStart` must equal field 22 of
//! `/proc/<pid>/stat`, so a file that outlived its process cannot name a stranger's session.

use crate::args::{is_uuid, number, plain_text};
use crate::failure::Failure;
use serde::Deserialize;
use std::fs;
use std::io::Write;
use std::path::Path;

const LARGEST_PID: u64 = 4_194_304;
const LARGEST_SESSION_FILE: u64 = 1 << 20;
const PROC_START_FIELD_AFTER_NAME: usize = 19;
const CANT_TELL: &str = "can't tell";

#[derive(Deserialize)]
struct Session {
    pid: u64,
    #[serde(rename = "sessionId")]
    session_id: String,
    #[serde(rename = "procStart")]
    proc_start: Text,
}

/// `procStart` as Claude Code writes it, a string; a number is read the same.
#[derive(Deserialize)]
#[serde(untagged)]
enum Text {
    Text(String),
    Number(u64),
}

impl Text {
    fn text(&self) -> String {
        match self {
            Self::Text(text) => text.clone(),
            Self::Number(number) => number.to_string(),
        }
    }
}

/// Field 22 of a stat file: the start time in clock ticks. The command name is in parentheses and may hold spaces and
/// parentheses, so fields count from the last `) `.
fn start_ticks(stat: &str) -> Option<&str> {
    stat.rsplit_once(") ")?.1.split(' ').nth(PROC_START_FIELD_AFTER_NAME)
}

fn session_of(pid: u64, root: &Path) -> Option<String> {
    let stat = fs::read_to_string(format!("/proc/{pid}/stat")).ok()?;
    let ticks = start_ticks(&stat)?;
    let file = root.join("sessions").join(format!("{pid}.json"));
    if fs::metadata(&file).ok()?.len() > LARGEST_SESSION_FILE {
        return None;
    }
    let session: Session = serde_json::from_slice(&fs::read(&file).ok()?).ok()?;
    (session.pid == pid && session.proc_start.text() == ticks && is_uuid(&session.session_id)).then_some(session.session_id)
}

/// Prints the session id of `pid` under the config root, or "can't tell".
pub fn run(pid: &str, root: &str, out: &mut impl Write) -> Result<(), Failure> {
    let pid = number(pid, "pid")?;
    if pid == 0 || pid > LARGEST_PID {
        return Err(Failure::refused(format!("pid refused: {pid}")));
    }
    plain_text(root, "root")?;
    if !Path::new(root).is_absolute() {
        return Err(Failure::refused(format!("root is not absolute: {root}")));
    }
    let answer = session_of(pid, Path::new(root)).unwrap_or_else(|| CANT_TELL.to_string());
    writeln!(out, "{answer}")?;
    Ok(())
}
