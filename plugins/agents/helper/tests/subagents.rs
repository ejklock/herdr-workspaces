//! Drives `subagents` the way the chat does: a session's transcript in, one line per sub-agent out. Test design:
//!
//! | Case                    | Input                                                        | Asserts                              |
//! | lists the meta files    | two meta files, one finished, beside other files             | one line each, newest first, nothing else |
//! | keeps the newest 500    | 501 meta files, the newest last by name                      | 500 lines, the newest first          |
//! | skips what is not one   | a bad id, a bad toolUseId, no toolUseId, malformed JSON, a folder named like one, an oversized file | left out |
//! | no sub-agents yet       | no `<session>/subagents` folder                              | exit 0, nothing printed              |
//! | a sub-agent's own path  | `<session>/subagents/agent-<id>.jsonl` as the path           | exit 2, nothing printed              |
//! | a symlinked folder      | `subagents` a symlink to a folder outside the root           | exit 3, nothing printed              |
//! | a symlinked meta file   | a meta file that is a symlink to one outside the root        | left out                             |
//! | a missing transcript    | the session's transcript does not exist                      | exit 3, nothing printed              |

use std::fs;
#[cfg(unix)]
use std::os::unix::fs::symlink;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU32, Ordering};

const SESSION: &str = "11111111-2222-4333-8444-555555555555";
const BIN: &str = env!("CARGO_BIN_EXE_reader-helper");

struct Scratch(PathBuf);

impl Scratch {
    fn new() -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let path = std::env::temp_dir().join(format!("reader-helper-subagents-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::SeqCst)));
        fs::create_dir_all(&path).expect("the scratch folder is created under the temp folder");
        Self(path)
    }
    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// A projects folder in `scratch` with the session's transcript; returns the root, the transcript and its sub-agents folder.
fn session(scratch: &Scratch) -> (String, String, PathBuf) {
    let root = scratch.path().join("projects");
    let folder = root.join("-work");
    fs::create_dir_all(&folder).expect("the project folder is created");
    let transcript = folder.join(format!("{SESSION}.jsonl"));
    fs::write(&transcript, b"{}\n").expect("the transcript is written");
    (root.to_string_lossy().into_owned(), transcript.to_string_lossy().into_owned(), folder.join(SESSION).join("subagents"))
}

fn run(args: &[&str]) -> (i32, String) {
    let output = Command::new(BIN).args(args).output().expect("the binary starts");
    (output.status.code().expect("the binary exits by itself"), String::from_utf8_lossy(&output.stdout).into_owned())
}

fn meta(folder: &Path, id: &str, content: &str) {
    fs::create_dir_all(folder).expect("the sub-agents folder is created");
    fs::write(folder.join(format!("agent-{id}.meta.json")), content).expect("the meta file is written");
}

/// Sets a meta file's modification time to `seconds` after the Unix epoch.
fn written_at(folder: &Path, id: &str, seconds: u64) {
    let file = fs::File::options().write(true).open(folder.join(format!("agent-{id}.meta.json"))).expect("the meta file opens");
    file.set_modified(std::time::UNIX_EPOCH + std::time::Duration::from_secs(seconds)).expect("its time is set");
}

#[test]
fn subagents_prints_each_meta_file_as_one_line_newest_first_and_nothing_else() {
    let scratch = Scratch::new();
    let (root, transcript, folder) = session(&scratch);
    meta(&folder, "b2", r#"{"agentType":"Explore","description":"Wait","toolUseId":"toolu_2"}"#);
    meta(&folder, "a1", r#"{"agentType":"general-purpose","toolUseId":"toolu_1","finished":true}"#);
    written_at(&folder, "b2", 2_000_000_000);
    written_at(&folder, "a1", 1_000_000_000);
    fs::write(folder.join("agent-a1.jsonl"), b"{}\n").expect("a sub-agent transcript is written");
    fs::write(folder.join("notes.txt"), b"x").expect("another file is written");
    let (code, stdout) = run(&["subagents", &root, &transcript]);
    assert_eq!((code, stdout.as_str()), (0, "{\"agentId\":\"b2\",\"toolUseId\":\"toolu_2\",\"finished\":false}\n{\"agentId\":\"a1\",\"toolUseId\":\"toolu_1\",\"finished\":true}\n"));
}

#[test]
fn subagents_keeps_the_newest_500_when_the_session_has_more() {
    let scratch = Scratch::new();
    let (root, transcript, folder) = session(&scratch);
    for index in 0..500 {
        let id = format!("a{index:03}");
        meta(&folder, &id, &format!(r#"{{"toolUseId":"toolu_{index}"}}"#));
        written_at(&folder, &id, 1_000_000_000 + index);
    }
    meta(&folder, "z-newest", r#"{"toolUseId":"toolu_new"}"#);
    written_at(&folder, "z-newest", 2_000_000_000);
    let (code, stdout) = run(&["subagents", &root, &transcript]);
    let lines: Vec<&str> = stdout.lines().collect();
    assert_eq!((code, lines.len()), (0, 500));
    assert_eq!(lines[0], "{\"agentId\":\"z-newest\",\"toolUseId\":\"toolu_new\",\"finished\":false}");
    assert!(!stdout.contains("\"a000\""), "the oldest is left out");
}

#[test]
fn subagents_leaves_out_a_bad_id_a_bad_or_missing_call_id_malformed_json_a_folder_and_an_oversized_file() {
    let scratch = Scratch::new();
    let (root, transcript, folder) = session(&scratch);
    meta(&folder, "ok", r#"{"toolUseId":"toolu_ok"}"#);
    meta(&folder, "bad.id", r#"{"toolUseId":"toolu_x"}"#);
    meta(&folder, "badcall", r#"{"toolUseId":"toolu $(x)"}"#);
    meta(&folder, "nocall", r#"{"agentType":"x"}"#);
    meta(&folder, "broken", "{not json");
    meta(&folder, "big", &format!(r#"{{"toolUseId":"toolu_big","pad":"{}"}}"#, "x".repeat(70 * 1024)));
    fs::create_dir_all(folder.join("agent-dir.meta.json")).expect("a folder named like a meta file is made");
    let (code, stdout) = run(&["subagents", &root, &transcript]);
    assert_eq!((code, stdout.as_str()), (0, "{\"agentId\":\"ok\",\"toolUseId\":\"toolu_ok\",\"finished\":false}\n"));
}

#[test]
fn subagents_prints_nothing_and_exits_0_when_the_session_has_no_sub_agents_folder() {
    let scratch = Scratch::new();
    let (root, transcript, _) = session(&scratch);
    assert_eq!(run(&["subagents", &root, &transcript]), (0, String::new()));
}

#[test]
fn subagents_refuses_a_sub_agents_own_transcript_as_the_path() {
    let scratch = Scratch::new();
    let (root, _, folder) = session(&scratch);
    meta(&folder, "a1", r#"{"toolUseId":"toolu_1"}"#);
    let own = folder.join("agent-a1.jsonl");
    fs::write(&own, b"{}\n").expect("a sub-agent transcript is written");
    assert_eq!(run(&["subagents", &root, &own.to_string_lossy()]), (2, String::new()));
}

#[test]
fn subagents_exits_3_for_a_missing_transcript() {
    let scratch = Scratch::new();
    let (root, transcript, _) = session(&scratch);
    fs::remove_file(&transcript).expect("the transcript is removed");
    assert_eq!(run(&["subagents", &root, &transcript]), (3, String::new()));
}

#[cfg(unix)]
#[test]
fn subagents_exits_3_when_the_folder_is_a_symlink_out_of_the_root() {
    let scratch = Scratch::new();
    let (root, transcript, folder) = session(&scratch);
    let outside = scratch.path().join("outside");
    meta(&outside, "a1", r#"{"toolUseId":"toolu_1"}"#);
    fs::create_dir_all(folder.parent().expect("the session folder")).expect("the session folder is made");
    symlink(&outside, &folder).expect("the symlink is made");
    assert_eq!(run(&["subagents", &root, &transcript]), (3, String::new()));
}

#[cfg(unix)]
#[test]
fn subagents_leaves_out_a_meta_file_that_is_a_symlink() {
    let scratch = Scratch::new();
    let (root, transcript, folder) = session(&scratch);
    let outside = scratch.path().join("outside.json");
    fs::write(&outside, r#"{"toolUseId":"toolu_out"}"#).expect("a file outside is written");
    meta(&folder, "ok", r#"{"toolUseId":"toolu_ok"}"#);
    symlink(&outside, folder.join("agent-link.meta.json")).expect("the symlink is made");
    let (code, stdout) = run(&["subagents", &root, &transcript]);
    assert_eq!((code, stdout.as_str()), (0, "{\"agentId\":\"ok\",\"toolUseId\":\"toolu_ok\",\"finished\":false}\n"));
}
