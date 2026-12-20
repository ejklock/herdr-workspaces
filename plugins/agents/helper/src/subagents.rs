//! `subagents`: the sub-agents a session has started, read from the meta files Claude Code writes beside their
//! transcripts (`<folder>/<session>/subagents/agent-<id>.meta.json`). Each prints as one JSON line: the agent id (from
//! the file's name), the id of the parent's tool call that started it (`toolUseId`) and whether it has finished.
//!
//! A meta file is left out when its name holds no plain agent id, it is not a regular file (a symlink at its name
//! included), it is over `MOST_META_BYTES`, it is not JSON, or its `toolUseId` is missing or not a plain id. Only the
//! checked id and the call id are printed; nothing else read from a file reaches the output.

use crate::args::{Root, Transcript, open_without_following, sub_agents_folder};
use crate::failure::Failure;
use serde::Serialize;
use serde_json::Value;
use std::fs;
use std::io::{Read, Write};
use std::path::Path;
use std::time::SystemTime;

/// The largest meta file read; Claude Code writes a few hundred bytes.
const MOST_META_BYTES: u64 = 64 * 1024;
/// The most sub-agents listed in one answer: the newest ones.
const MOST_AGENTS: usize = 500;
const MOST_ID: usize = 128;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Listed {
    agent_id: String,
    tool_use_id: String,
    finished: bool,
}

/// Letters, digits, `_` and `-`, at most 128 bytes: an agent id or a tool call id.
fn is_plain_id(text: &str) -> bool {
    !text.is_empty() && text.len() <= MOST_ID && text.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
}

/// The agent id a meta file's name holds; none for any other name.
fn agent_id(name: &str) -> Option<&str> {
    name.strip_prefix("agent-").and_then(|rest| rest.strip_suffix(".meta.json")).filter(|id| is_plain_id(id))
}

/// What one meta file says; none when it is not one this command reads.
fn read_meta(path: &Path, id: &str) -> Option<Listed> {
    let file = open_without_following(path).ok()?;
    let metadata = file.metadata().ok()?;
    if !metadata.is_file() || metadata.len() > MOST_META_BYTES {
        return None;
    }
    let mut text = String::new();
    file.take(MOST_META_BYTES + 1).read_to_string(&mut text).ok()?;
    let value: Value = serde_json::from_str(&text).ok()?;
    let call = value.get("toolUseId")?.as_str().filter(|call| is_plain_id(call))?;
    Some(Listed { agent_id: id.to_string(), tool_use_id: call.to_string(), finished: value.get("finished") == Some(&Value::Bool(true)) })
}

/// Prints the session's sub-agents, one JSON line each, newest meta file first (the name breaks a tie), at most
/// `MOST_AGENTS`; nothing while it has none. A running sub-agent's file is among the newest, so the cap drops old ones.
///
/// # Errors
/// Exit 2 for a sub-agent's own transcript; exit 3 when the transcript is missing or the folder resolves outside the
/// session; exit 4 when the folder cannot be listed or the output written.
pub fn run(root: &Root, transcript: &Transcript, out: &mut impl Write) -> Result<(), Failure> {
    let Some(folder) = sub_agents_folder(root, transcript)? else { return Ok(()) };
    let mut names: Vec<(SystemTime, String)> = fs::read_dir(&folder)?
        .filter_map(|entry| {
            let entry = entry.ok()?;
            let name = entry.file_name().into_string().ok().filter(|name| agent_id(name).is_some())?;
            Some((entry.metadata().and_then(|metadata| metadata.modified()).unwrap_or(SystemTime::UNIX_EPOCH), name))
        })
        .collect();
    names.sort_by(|(a_time, a_name), (b_time, b_name)| b_time.cmp(a_time).then_with(|| a_name.cmp(b_name)));
    for (_, name) in names.iter().take(MOST_AGENTS) {
        let Some(id) = agent_id(name) else { continue };
        if let Some(listed) = read_meta(&folder.join(name), id) {
            let line = serde_json::to_string(&listed).map_err(|error| Failure::Io(error.to_string()))?;
            writeln!(out, "{line}")?;
        }
    }
    Ok(())
}
