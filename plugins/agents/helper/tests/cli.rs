//! Drives the binary the way Herdr does: arguments in, stdout and an exit status out. Test design:
//!
//! | Case                        | Input                                              | Asserts                                  |
//! | bind matches                | live pid, sessions/<pid>.json with its procStart   | the session id, the transcript's path    |
//! | bind root from environment  | CLAUDE_CONFIG_DIR set; unset with HOME             | the root there, the same two lines       |
//! | bind relative config dir    | CLAUDE_CONFIG_DIR that is not absolute             | "can't tell"                             |
//! | bind stale                  | procStart of another process                       | "can't tell"                             |
//! | bind macOS start text       | procStart a second off; spaces differ; the process's TZ | "can't tell"; bound; bound only in its zone |
//! | bind missing / malformed    | no file, a file that is not JSON                   | "can't tell"                             |
//! | bind not a UUID / other pid | session id `../x`, pid of another process          | "can't tell"                             |
//! | bind no transcript yet      | a matching session file, no `<id>.jsonl`           | `no transcript yet <id>`                 |
//! | bind transcript appears     | the same process asked before and after the file   | `no transcript yet <id>`; the two lines  |
//! | bind no projects folder     | a matching session file, no `projects` folder      | `no transcript yet <id>`                 |
//! | bind projects odd           | `projects` a symlink, or a file                    | "can't tell"                             |
//! | bind unopenable sibling     | a project folder with mode 000 beside / without the transcript | the two lines; "can't tell" |
//! | bind no transcript, bad facts | no `<id>.jsonl` and a wrong start or a non-UUID id | "can't tell"                             |
//! | bind two transcripts        | `<id>.jsonl` in two project folders                | "can't tell"                             |
//! | bind hostile arguments      | pid `../x`, `1 2`, newline, 0; relative root       | exit 2, nothing printed                  |
//! | bind Windows creation time  | live pid, `procStart` its FILETIME; one tick off; text that is not that number | bound; "can't tell"; "can't tell" |
//! | bind Windows config folder  | the helper's CLAUDE_CONFIG_DIR; USERPROFILE; a root argument; neither; a relative one | the root there; "can't tell" when none or relative |
//! | bind Windows exited process | a process that ended while its handle is still open | "can't tell"                             |
//! | forward slashes on Windows  | a transcript path written with `/` under a `\` root | exit 2, nothing printed                  |
//! | usage repeated message      | one message on three lines                         | counted once                             |
//! | usage checkpoint            | scan split in two, recent keys carried             | totals equal one scan                    |
//! | usage partial last line     | a line without its newline                         | not counted, `next` stops before it      |
//! | usage no usage              | user lines, a malformed line                       | nothing added                            |
//! | follow whole lines          | two lines and a partial third                      | records with byte ranges, partial waits  |
//! | follow no growth            | an unchanged file, 1 s                             | nothing on stdout after the wait         |
//! | follow split line           | the line's second half arrives during the wait     | delivered once, whole                    |
//! | follow boundary             | strings of 64 KiB and 64 KiB + 1                   | kept / reference                         |
//! | follow image                | a base64 image part                                | reference with the exact byte range      |
//! | follow bookkeeping          | every listed type                                  | dropped                                  |
//! | follow tail / before        | windows that start inside a line                   | first record dropped, `first` reported   |
//! | follow shrunk               | an offset past the end                             | an `S` record                            |
//! | follow replaced             | the file renamed over by a longer / equal-length one | `S` with the new size; the next read from 0 |
//! | follow replaced between calls | the file renamed over after a call that printed its identity | `S` with the new size, whatever its length |
//! | follow identity             | the `F` record; an identity passed back that is bad | hex volume and file id, stable; exit 2   |
//! | follow rewritten shorter    | the same file truncated and rewritten while waiting | an `S` record                            |
//! | follow appended             | a line appended to the same file while waiting     | the line, no `S`                         |
//! | follow removed              | the file removed while waiting                     | exit 3, nothing printed                  |
//! | follow budget               | lines past the budget                              | stops after the line, `more` is 1        |
//! | hostile paths               | `../x`, `$(...)`, newline, `..`, symlinks          | exit non-zero, nothing printed, no command|
//! | follow tick                 | a file grown 50 ms into the call, --tick 200       | answered no sooner than 190 ms           |
//! | serve                       | a subcommand the helper does not have              | unknown command, exit 2                  |
//! | image range                 | a byte range                                       | those bytes; out of range refused        |

use std::fs;
use std::io::Write;
#[cfg(unix)]
use std::os::unix::fs::symlink;
use std::path::{MAIN_SEPARATOR_STR, Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};

const SESSION: &str = "11111111-2222-4333-8444-555555555555";
const OTHER_SESSION: &str = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const BIN: &str = env!("CARGO_BIN_EXE_reader-helper");

/// A symlink at `link` to `target`, which is a file or a folder: on Windows the kind of link follows what the target is.
#[cfg(windows)]
fn symlink(target: impl AsRef<Path>, link: impl AsRef<Path>) -> std::io::Result<()> {
    use std::os::windows::fs::{symlink_dir, symlink_file};
    if target.as_ref().is_dir() { symlink_dir(target, link) } else { symlink_file(target, link) }
}

/// `text` with each `/` written as the system's own separator, for a path built from parts.
fn native(text: &str) -> String {
    text.replace('/', MAIN_SEPARATOR_STR)
}

struct Scratch(PathBuf);

impl Scratch {
    fn new() -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let path = std::env::temp_dir().join(format!("reader-helper-test-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::SeqCst)));
        fs::create_dir_all(&path).expect("the scratch folder is created under the temp folder");
        Self(path)
    }
    fn path(&self) -> &Path {
        &self.0
    }
    fn text(&self) -> String {
        self.0.to_string_lossy().into_owned()
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// `text` with the identity field of every `F` record left out: it names the file's volume and file id, which no test
/// knows in advance.
fn without_identity(text: &str) -> String {
    text.split_inclusive('\n')
        .map(|record| {
            let fields: Vec<&str> = record.trim_end_matches('\n').split('\t').collect();
            if fields[0] == "F" && fields.len() == 7 { format!("{}\n", fields[..6].join("\t")) } else { record.to_string() }
        })
        .collect()
}

/// The identity field of the `F` record in `text`; empty when the record has none.
fn identity_in(text: &str) -> String {
    let record = text.lines().find(|record| record.starts_with("F\t")).unwrap_or_default();
    record.split('\t').nth(6).unwrap_or_default().to_string()
}

struct Run {
    code: i32,
    stdout: Vec<u8>,
}

impl Run {
    /// What the binary printed, without the identity of each file's `F` record (see `without_identity`).
    fn text(&self) -> String {
        without_identity(&String::from_utf8_lossy(&self.stdout))
    }

    /// What the binary printed, whole.
    fn raw(&self) -> String {
        String::from_utf8_lossy(&self.stdout).into_owned()
    }
}

fn run(args: &[&str]) -> Run {
    run_in(args, |_| {})
}

/// The binary run with `args` and whatever `setup` does to its command, such as setting the helper's own environment.
fn run_in(args: &[&str], setup: impl FnOnce(&mut Command)) -> Run {
    let mut command = Command::new(BIN);
    command.args(args);
    setup(&mut command);
    let output = command.output().expect("the binary starts");
    Run { code: output.status.code().expect("the binary exits by itself"), stdout: output.stdout }
}

/// A projects folder holding one transcript with `content`; returns the folder and the transcript's path.
fn transcript(scratch: &Scratch, content: &[u8]) -> (String, String) {
    let folder = scratch.path().join("-work");
    fs::create_dir_all(&folder).expect("the folder is created");
    let path = folder.join(format!("{SESSION}.jsonl"));
    fs::write(&path, content).expect("the transcript is written");
    (scratch.text(), path.to_string_lossy().into_owned())
}

fn assistant(id: &str, request: &str, usage: &str) -> String {
    format!("{{\"type\":\"assistant\",\"requestId\":\"{request}\",\"message\":{{\"id\":\"{id}\",\"role\":\"assistant\",\"content\":[],\"usage\":{usage}}}}}\n")
}

// ---- bind ------------------------------------------------------------------------------------------------------

/// How the system tells when a process started, as Claude Code records it in `procStart`: field 22 of the process's
/// stat file on Linux.
#[cfg(target_os = "linux")]
fn start_of(pid: u32) -> String {
    let stat = fs::read_to_string(format!("/proc/{pid}/stat")).expect("the process has a stat file");
    let after_name = stat.rsplit_once(") ").expect("the stat file names the command in parentheses").1;
    after_name.split(' ').nth(19).expect("field 22 exists").to_string()
}

/// How the system tells when a process started, as Claude Code may record it in `procStart`: the text of
/// `ps -o lstart=` run with only `environment`.
#[cfg(target_os = "macos")]
fn start_with(pid: u32, environment: &[(&str, &str)]) -> String {
    let output = Command::new("/bin/ps").args(["-o", "lstart=", "-p", &pid.to_string()]).env_clear().envs(environment.iter().copied()).output().expect("ps starts");
    String::from_utf8(output.stdout).expect("ps prints text").trim().to_string()
}

#[cfg(target_os = "macos")]
fn start_of(pid: u32) -> String {
    start_with(pid, &[("LC_ALL", "C")])
}

/// The program that lives for the test: `sleep` on Linux. On macOS and Windows it is this test program run again to do
/// nothing for a while (see `hold_still`): a program of this build, which needs no binary outside it.
#[cfg(target_os = "linux")]
fn holder() -> Command {
    let mut command = Command::new("sleep");
    command.arg("30");
    command
}

#[cfg(any(target_os = "macos", windows))]
fn holder() -> Command {
    let mut command = Command::new(std::env::current_exe().expect("the test program has a path"));
    command.args(["--ignored", "--exact", "hold_still"]).stdout(Stdio::null());
    command
}

/// Only run by `holder`: it does nothing for a while so that another process can be asked about.
#[cfg(any(target_os = "macos", windows))]
#[test]
#[ignore = "a process for the bind tests; they start it, nobody runs it alone"]
fn hold_still() {
    std::thread::sleep(std::time::Duration::from_secs(30));
}

/// A process that lives for the test, and when the system says it started (see `start_of`). It starts with the
/// environment `setup` leaves: the host's own is never inherited.
#[cfg(unix)]
fn sleeper_with(setup: impl FnOnce(&mut Command)) -> (Held, String) {
    let mut command = holder();
    command.stdin(Stdio::null()).env_clear().env("PATH", std::env::var_os("PATH").unwrap_or_default());
    setup(&mut command);
    let child = Held::new(command.spawn().expect("sleep starts"));
    let start = start_of(child.id());
    (child, start)
}

#[cfg(unix)]
fn sleeper() -> (Held, String) {
    sleeper_with(|_| {})
}

/// A process whose environment names `root` as its Claude Code config folder.
#[cfg(unix)]
fn sleeper_in(root: &Scratch) -> (Held, String) {
    sleeper_with(|command| {
        command.env("CLAUDE_CONFIG_DIR", root.path());
    })
}

/// When Windows says `child` was created, as Claude Code records it in `procStart`: the raw creation `FILETIME` as a
/// decimal number.
#[cfg(windows)]
fn creation_filetime(child: &Child) -> u64 {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Foundation::FILETIME;
    use windows_sys::Win32::System::Threading::GetProcessTimes;
    let (mut creation, mut exit, mut kernel, mut user) = (FILETIME::default(), FILETIME::default(), FILETIME::default(), FILETIME::default());
    // SAFETY: the child's process handle is open for as long as `child` is borrowed, and the four times are writable FILETIMEs.
    let asked = unsafe { GetProcessTimes(child.as_raw_handle(), &mut creation, &mut exit, &mut kernel, &mut user) };
    assert_ne!(asked, 0, "the creation time of the child is read");
    (u64::from(creation.dwHighDateTime) << 32) | u64::from(creation.dwLowDateTime)
}

/// A process that lives for the test, and its creation time as `procStart` holds it.
#[cfg(windows)]
fn sleeper() -> (Held, String) {
    let mut command = holder();
    command.stdin(Stdio::null());
    let child = Held::new(command.spawn().expect("the holder starts"));
    let start = creation_filetime(child.0.as_ref().expect("the guard holds its child")).to_string();
    (child, start)
}

/// A process ended and reaped when it goes out of scope, so a failed assertion leaves none running.
struct Held(Option<Child>);

impl Held {
    fn new(child: Child) -> Self {
        Self(Some(child))
    }

    fn id(&self) -> u32 {
        self.0.as_ref().expect("the guard still holds its child").id()
    }

    /// Hands the child back, so that the guard no longer ends it.
    fn release(mut self) -> Child {
        self.0.take().expect("the guard still holds its child")
    }
}

impl Drop for Held {
    fn drop(&mut self) {
        if let Some(mut child) = self.0.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

#[cfg(unix)]
fn stop(child: Held) {
    drop(child);
}

fn session_file(root: &Path, pid: u32, content: &str) {
    let folder = root.join("sessions");
    fs::create_dir_all(&folder).expect("the sessions folder is created");
    fs::write(folder.join(format!("{pid}.json")), content).expect("the session file is written");
}

fn session_json(pid: u32, session: &str, proc_start: &str) -> String {
    format!("{{\"pid\":{pid},\"sessionId\":\"{session}\",\"cwd\":\"/work\",\"procStart\":\"{proc_start}\",\"status\":\"idle\"}}")
}

/// An empty transcript `<root>/projects/<folder>/<session>.jsonl`; its path.
fn project_transcript(root: &Path, folder: &str, session: &str) -> PathBuf {
    let folder = root.join("projects").join(folder);
    fs::create_dir_all(&folder).expect("the project folder is created");
    let path = folder.join(format!("{session}.jsonl"));
    fs::write(&path, "{}\n").expect("the transcript is written");
    path
}

/// The two lines `bind` answers with: the session id, then the transcript's path.
fn bound(session: &str, transcript: &Path) -> String {
    format!("{session}\n{}\n", transcript.display())
}

const CANT_TELL: &str = "can't tell\n";

/// The single line `bind` answers with when the session is known and its transcript is not written yet.
#[cfg(unix)]
fn no_transcript_yet(session: &str) -> String {
    format!("no transcript yet {session}\n")
}

fn bind(pid: u32, root: &Scratch) -> Run {
    run(&["bind", &pid.to_string(), &root.text()])
}

#[cfg(unix)]
#[test]
fn bind_prints_the_session_id_and_the_transcript_path_when_proc_start_matches_and_the_id_is_a_uuid() {
    let root = Scratch::new();
    let (child, start) = sleeper();
    session_file(root.path(), child.id(), &session_json(child.id(), SESSION, &start));
    let transcript = project_transcript(root.path(), "-work", SESSION);
    let result = bind(child.id(), &root);
    stop(child);
    assert_eq!((result.code, result.text()), (0, bound(SESSION, &transcript)));
}

#[cfg(unix)]
#[test]
fn bind_without_a_root_takes_the_config_folder_from_the_processes_claude_config_dir() {
    let root = Scratch::new();
    let (child, start) = sleeper_in(&root);
    session_file(root.path(), child.id(), &session_json(child.id(), SESSION, &start));
    let transcript = project_transcript(root.path(), "-work", SESSION);
    let result = run(&["bind", &child.id().to_string()]);
    stop(child);
    assert_eq!((result.code, result.text()), (0, bound(SESSION, &transcript)));
}

#[cfg(unix)]
#[test]
fn bind_without_a_root_and_without_claude_config_dir_uses_dot_claude_under_the_processes_home() {
    let home = Scratch::new();
    let root = home.path().join(".claude");
    fs::create_dir_all(&root).expect("the config folder is created");
    let (child, start) = sleeper_with(|command| {
        command.env("HOME", home.path());
    });
    session_file(&root, child.id(), &session_json(child.id(), SESSION, &start));
    let transcript = project_transcript(&root, "-work", SESSION);
    let result = run(&["bind", &child.id().to_string()]);
    stop(child);
    assert_eq!((result.code, result.text()), (0, bound(SESSION, &transcript)));
}

#[cfg(unix)]
#[test]
fn bind_without_a_root_prefers_claude_config_dir_over_home() {
    let home = Scratch::new();
    let root = Scratch::new();
    let (child, start) = sleeper_with(|command| {
        command.env("HOME", home.path()).env("CLAUDE_CONFIG_DIR", root.path());
    });
    session_file(root.path(), child.id(), &session_json(child.id(), SESSION, &start));
    let transcript = project_transcript(root.path(), "-work", SESSION);
    let decoy = home.path().join(".claude");
    session_file(&decoy, child.id(), &session_json(child.id(), OTHER_SESSION, &start));
    project_transcript(&decoy, "-work", OTHER_SESSION);
    let result = run(&["bind", &child.id().to_string()]);
    stop(child);
    assert_eq!((result.code, result.text()), (0, bound(SESSION, &transcript)));
}

#[cfg(unix)]
#[test]
fn bind_without_a_root_cant_tell_for_a_claude_config_dir_that_is_not_absolute_even_with_a_home() {
    let home = Scratch::new();
    let config = home.path().join(".claude");
    let (child, start) = sleeper_with(|command| {
        command.env("HOME", home.path()).env("CLAUDE_CONFIG_DIR", ".claude");
    });
    session_file(&config, child.id(), &session_json(child.id(), SESSION, &start));
    project_transcript(&config, "-work", SESSION);
    let result = run(&["bind", &child.id().to_string()]);
    stop(child);
    assert_eq!((result.code, result.text()), (0, CANT_TELL.to_string()));
}

#[cfg(unix)]
#[test]
fn bind_without_a_root_cant_tell_when_the_process_has_neither_claude_config_dir_nor_home() {
    let (child, _) = sleeper();
    let result = run(&["bind", &child.id().to_string()]);
    stop(child);
    assert_eq!((result.code, result.text()), (0, CANT_TELL.to_string()));
}

#[cfg(unix)]
#[test]
fn bind_with_an_explicit_root_ignores_the_processes_environment() {
    let root = Scratch::new();
    let elsewhere = Scratch::new();
    let (child, start) = sleeper_in(&elsewhere);
    session_file(root.path(), child.id(), &session_json(child.id(), SESSION, &start));
    let transcript = project_transcript(root.path(), "-work", SESSION);
    let result = bind(child.id(), &root);
    stop(child);
    assert_eq!((result.code, result.text()), (0, bound(SESSION, &transcript)));
}

#[cfg(unix)]
#[test]
fn bind_names_the_session_and_says_there_is_no_transcript_yet_when_a_matching_session_has_none() {
    let root = Scratch::new();
    let (child, start) = sleeper_in(&root);
    session_file(root.path(), child.id(), &session_json(child.id(), SESSION, &start));
    fs::create_dir_all(root.path().join("projects/-work")).expect("the project folder is created");
    let result = run(&["bind", &child.id().to_string()]);
    stop(child);
    assert_eq!((result.code, result.text()), (0, no_transcript_yet(SESSION)));
}

#[cfg(unix)]
#[test]
fn bind_says_there_is_no_transcript_yet_when_only_other_sessions_have_one() {
    let root = Scratch::new();
    let (child, start) = sleeper_in(&root);
    session_file(root.path(), child.id(), &session_json(child.id(), SESSION, &start));
    project_transcript(root.path(), "-work", OTHER_SESSION);
    let result = run(&["bind", &child.id().to_string()]);
    stop(child);
    assert_eq!((result.code, result.text()), (0, no_transcript_yet(SESSION)));
}

#[cfg(unix)]
#[test]
fn bind_answers_the_two_lines_on_the_call_after_the_transcript_appears() {
    let root = Scratch::new();
    let (child, start) = sleeper_in(&root);
    session_file(root.path(), child.id(), &session_json(child.id(), SESSION, &start));
    fs::create_dir_all(root.path().join("projects/-work")).expect("the project folder is created");
    let before = run(&["bind", &child.id().to_string()]);
    let transcript = project_transcript(root.path(), "-work", SESSION);
    let after = run(&["bind", &child.id().to_string()]);
    stop(child);
    assert_eq!((before.text(), after.text()), (no_transcript_yet(SESSION), bound(SESSION, &transcript)));
}

#[cfg(unix)]
#[test]
fn bind_cant_tell_when_there_is_no_transcript_and_the_session_file_names_a_start_that_is_not_the_processs() {
    let root = Scratch::new();
    let (child, _) = sleeper_in(&root);
    session_file(root.path(), child.id(), &session_json(child.id(), SESSION, "1"));
    fs::create_dir_all(root.path().join("projects/-work")).expect("the project folder is created");
    let result = run(&["bind", &child.id().to_string()]);
    stop(child);
    assert_eq!((result.code, result.text()), (0, CANT_TELL.to_string()));
}

#[cfg(unix)]
#[test]
fn bind_cant_tell_when_there_is_no_transcript_and_the_session_id_is_not_a_uuid() {
    let root = Scratch::new();
    let (child, start) = sleeper_in(&root);
    fs::create_dir_all(root.path().join("projects/-work")).expect("the project folder is created");
    for session in ["../x", "1111111-2222-4333-8444-555555555555", ""] {
        session_file(root.path(), child.id(), &session_json(child.id(), session, &start));
        let result = run(&["bind", &child.id().to_string()]);
        assert_eq!((result.code, result.text()), (0, CANT_TELL.to_string()), "session {session:?}");
    }
    stop(child);
}

#[cfg(unix)]
#[test]
fn bind_cant_tell_when_the_transcript_is_in_two_project_folders() {
    let root = Scratch::new();
    let (child, start) = sleeper_in(&root);
    session_file(root.path(), child.id(), &session_json(child.id(), SESSION, &start));
    project_transcript(root.path(), "-work", SESSION);
    project_transcript(root.path(), "-elsewhere", SESSION);
    let result = run(&["bind", &child.id().to_string()]);
    stop(child);
    assert_eq!((result.code, result.text()), (0, CANT_TELL.to_string()));
}

/// An empty project folder nobody may open, put back as it was when dropped.
#[cfg(unix)]
struct Locked(PathBuf);

#[cfg(unix)]
impl Locked {
    /// `<root>/projects/<folder>` made unopenable; none when it can still be listed, as it can by the superuser, and
    /// the caller's test has nothing to prove then.
    fn project_folder(root: &Path, folder: &str) -> Option<Self> {
        use std::os::unix::fs::PermissionsExt;
        let path = root.join("projects").join(folder);
        fs::create_dir_all(&path).expect("the project folder is created");
        fs::set_permissions(&path, fs::Permissions::from_mode(0o000)).expect("the folder is locked");
        let locked = Self(path);
        fs::read_dir(&locked.0).is_err().then_some(locked)
    }
}

#[cfg(unix)]
impl Drop for Locked {
    fn drop(&mut self) {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&self.0, fs::Permissions::from_mode(0o755));
    }
}

#[cfg(unix)]
#[test]
fn bind_finds_the_transcript_when_another_project_folder_cannot_be_opened() {
    let root = Scratch::new();
    let (child, start) = sleeper_in(&root);
    session_file(root.path(), child.id(), &session_json(child.id(), SESSION, &start));
    let transcript = project_transcript(root.path(), "-work", SESSION);
    let Some(_locked) = Locked::project_folder(root.path(), "-locked") else {
        stop(child);
        return;
    };
    let result = run(&["bind", &child.id().to_string()]);
    stop(child);
    assert_eq!((result.code, result.text()), (0, bound(SESSION, &transcript)));
}

#[cfg(unix)]
#[test]
fn bind_cant_tell_when_there_is_no_transcript_and_another_project_folder_cannot_be_opened() {
    let root = Scratch::new();
    let (child, start) = sleeper_in(&root);
    session_file(root.path(), child.id(), &session_json(child.id(), SESSION, &start));
    project_transcript(root.path(), "-work", OTHER_SESSION);
    let Some(_locked) = Locked::project_folder(root.path(), "-locked") else {
        stop(child);
        return;
    };
    let result = run(&["bind", &child.id().to_string()]);
    stop(child);
    assert_eq!((result.code, result.text()), (0, CANT_TELL.to_string()));
}

#[cfg(unix)]
#[test]
fn bind_says_there_is_no_transcript_yet_when_the_config_folder_has_no_projects_folder() {
    let root = Scratch::new();
    let (child, start) = sleeper_in(&root);
    session_file(root.path(), child.id(), &session_json(child.id(), SESSION, &start));
    let result = run(&["bind", &child.id().to_string()]);
    stop(child);
    assert_eq!((result.code, result.text()), (0, no_transcript_yet(SESSION)));
}

#[cfg(unix)]
#[test]
fn bind_cant_tell_when_projects_is_a_symlink_to_a_folder_or_is_a_file() {
    for as_file in [false, true] {
        let root = Scratch::new();
        let (child, start) = sleeper_in(&root);
        session_file(root.path(), child.id(), &session_json(child.id(), SESSION, &start));
        let elsewhere = Scratch::new();
        if as_file {
            fs::write(root.path().join("projects"), "").expect("projects is written as a file");
        } else {
            symlink(elsewhere.path(), root.path().join("projects")).expect("the symlink is created");
        }
        let result = run(&["bind", &child.id().to_string()]);
        stop(child);
        assert_eq!((result.code, result.text()), (0, CANT_TELL.to_string()), "projects as a file: {as_file}");
    }
}

#[cfg(unix)]
#[test]
fn bind_names_the_one_project_folder_that_holds_the_transcript_among_others() {
    let root = Scratch::new();
    let (child, start) = sleeper_in(&root);
    session_file(root.path(), child.id(), &session_json(child.id(), SESSION, &start));
    project_transcript(root.path(), "-other", OTHER_SESSION);
    let transcript = project_transcript(root.path(), "-work", SESSION);
    let result = run(&["bind", &child.id().to_string()]);
    stop(child);
    assert_eq!((result.code, result.text()), (0, bound(SESSION, &transcript)));
}

#[cfg(target_os = "linux")]
#[test]
fn bind_cant_tell_when_the_file_is_stale_because_proc_start_differs() {
    let root = Scratch::new();
    let (child, start) = sleeper_in(&root);
    let other: u64 = start.parse::<u64>().expect("field 22 is a number") + 1;
    session_file(root.path(), child.id(), &session_json(child.id(), SESSION, &other.to_string()));
    project_transcript(root.path(), "-work", SESSION);
    let result = run(&["bind", &child.id().to_string()]);
    stop(child);
    assert_eq!((result.code, result.text()), (0, CANT_TELL.to_string()));
}

/// `lstart` with its clock one second on: `Mon Nov 23 05:12:03 2026` becomes `Mon Nov 23 05:12:04 2026`, whatever
/// order and language the other words are in.
#[cfg(target_os = "macos")]
fn one_second_later(lstart: &str) -> String {
    let mut words: Vec<String> = lstart.split_whitespace().map(str::to_string).collect();
    let clock = words.iter_mut().find(|word| word.len() == 8 && word.matches(':').count() == 2).expect("lstart has a clock");
    let seconds: u32 = clock[6..].parse().expect("the clock ends in seconds");
    *clock = format!("{}{:02}", &clock[..6], (seconds + 1) % 60);
    words.join(" ")
}

#[cfg(target_os = "macos")]
#[test]
fn bind_cant_tell_when_proc_start_is_one_second_off_the_text_ps_gives() {
    let root = Scratch::new();
    let (child, start) = sleeper_in(&root);
    project_transcript(root.path(), "-work", SESSION);
    session_file(root.path(), child.id(), &session_json(child.id(), SESSION, &one_second_later(&start)));
    let off_by_a_second = run(&["bind", &child.id().to_string()]);
    session_file(root.path(), child.id(), &session_json(child.id(), SESSION, &start));
    let exact = run(&["bind", &child.id().to_string()]);
    stop(child);
    assert_eq!((off_by_a_second.code, off_by_a_second.text(), exact.code, exact.text().lines().count()), (0, CANT_TELL.to_string(), 0, 2));
}

#[cfg(target_os = "macos")]
#[test]
fn bind_still_binds_when_proc_start_has_single_spaces_where_ps_pads_the_day_and_the_other_way_round() {
    let root = Scratch::new();
    let (child, start) = sleeper_in(&root);
    let transcript = project_transcript(root.path(), "-work", SESSION);
    let words: Vec<&str> = start.split_whitespace().collect();
    let single_spaced = words.join(" ");
    let day_padded = format!("{}  {}", words[..2].join(" "), words[2..].join(" "));
    let mut answers = Vec::new();
    for recorded in [&single_spaced, &day_padded] {
        session_file(root.path(), child.id(), &session_json(child.id(), SESSION, recorded));
        answers.push(run(&["bind", &child.id().to_string()]).text());
    }
    stop(child);
    assert_eq!(answers, vec![bound(SESSION, &transcript); 2]);
}

#[cfg(target_os = "macos")]
const OWN_ZONE: &str = "Asia/Kolkata";
#[cfg(target_os = "macos")]
const OWN_LOCALE: &str = "pt_BR.UTF-8";

/// A process with its own zone and locale and the config folder `root`, and the three environments its start text may
/// have been written in: C and UTC, C and its zone, and its own locale and zone.
#[cfg(target_os = "macos")]
fn sleeper_with_zone_and_locale(root: &Scratch) -> (Held, [Vec<(&'static str, &'static str)>; 3]) {
    let (child, _) = sleeper_with(|command| {
        command.env("CLAUDE_CONFIG_DIR", root.path()).env("TZ", OWN_ZONE).env("LC_ALL", OWN_LOCALE).env("LC_TIME", OWN_LOCALE).env("LANG", OWN_LOCALE);
    });
    let settings = [
        vec![("LC_ALL", "C"), ("TZ", "UTC")],
        vec![("LC_ALL", "C"), ("TZ", OWN_ZONE)],
        vec![("LC_ALL", OWN_LOCALE), ("LC_TIME", OWN_LOCALE), ("LANG", OWN_LOCALE), ("TZ", OWN_ZONE)],
    ];
    (child, settings)
}

#[cfg(target_os = "macos")]
#[test]
fn bind_accepts_proc_start_written_in_utc_in_the_processs_zone_or_in_the_processs_own_locale() {
    let root = Scratch::new();
    let (child, settings) = sleeper_with_zone_and_locale(&root);
    let transcript = project_transcript(root.path(), "-work", SESSION);
    let mut answers = Vec::new();
    for setting in &settings {
        session_file(root.path(), child.id(), &session_json(child.id(), SESSION, &start_with(child.id(), setting)));
        answers.push(run(&["bind", &child.id().to_string()]).text());
    }
    stop(child);
    assert_eq!(answers, vec![bound(SESSION, &transcript); 3], "settings {settings:?}");
}

#[cfg(target_os = "macos")]
#[test]
fn bind_cant_tell_when_proc_start_is_one_second_off_under_any_of_the_three_settings_or_in_another_zone() {
    let root = Scratch::new();
    let (child, settings) = sleeper_with_zone_and_locale(&root);
    project_transcript(root.path(), "-work", SESSION);
    let mut texts: Vec<String> = settings.iter().map(|setting| one_second_later(&start_with(child.id(), setting))).collect();
    texts.push(start_with(child.id(), &[("LC_ALL", "C"), ("TZ", "Pacific/Honolulu")]));
    let mut answers = Vec::new();
    for text in &texts {
        session_file(root.path(), child.id(), &session_json(child.id(), SESSION, text));
        answers.push(run(&["bind", &child.id().to_string()]).text());
    }
    stop(child);
    assert_eq!(answers, vec![CANT_TELL.to_string(); 4], "texts {texts:?}");
}

#[cfg(unix)]
#[test]
fn bind_cant_tell_when_there_is_no_session_file() {
    let root = Scratch::new();
    let (child, _) = sleeper_in(&root);
    project_transcript(root.path(), "-work", SESSION);
    let result = run(&["bind", &child.id().to_string()]);
    stop(child);
    assert_eq!((result.code, result.text()), (0, CANT_TELL.to_string()));
}

#[cfg(unix)]
#[test]
fn bind_cant_tell_when_the_file_is_not_json() {
    let root = Scratch::new();
    let (child, start) = sleeper_in(&root);
    project_transcript(root.path(), "-work", SESSION);
    for content in ["", "{", "not json", &format!("{{\"procStart\":\"{start}\",\"sessionId\":\"{SESSION}\"")] {
        session_file(root.path(), child.id(), content);
        let result = run(&["bind", &child.id().to_string()]);
        assert_eq!((result.code, result.text()), (0, CANT_TELL.to_string()), "content {content:?}");
    }
    stop(child);
}

#[cfg(unix)]
#[test]
fn bind_cant_tell_when_the_session_id_is_not_a_uuid() {
    let root = Scratch::new();
    let (child, start) = sleeper_in(&root);
    for session in ["../x", "1111111-2222-4333-8444-555555555555", "11111111-2222-4333-8444-55555555555g", "$(touch x)", ""] {
        session_file(root.path(), child.id(), &session_json(child.id(), session, &start));
        let result = run(&["bind", &child.id().to_string()]);
        assert_eq!((result.code, result.text()), (0, CANT_TELL.to_string()), "session {session:?}");
    }
    stop(child);
}

#[cfg(unix)]
#[test]
fn bind_cant_tell_when_the_file_names_another_pid() {
    let root = Scratch::new();
    let (child, start) = sleeper_in(&root);
    project_transcript(root.path(), "-work", SESSION);
    session_file(root.path(), child.id(), &session_json(child.id() + 1, SESSION, &start));
    let result = run(&["bind", &child.id().to_string()]);
    stop(child);
    assert_eq!((result.code, result.text()), (0, CANT_TELL.to_string()));
}

#[test]
fn bind_cant_tell_for_a_process_that_does_not_exist() {
    let root = Scratch::new();
    session_file(root.path(), 4_000_000, &session_json(4_000_000, SESSION, "1"));
    for args in [vec!["bind", "4000000", &root.text()], vec!["bind", "4000000"]] {
        let result = run(&args);
        assert_eq!((result.code, result.text()), (0, CANT_TELL.to_string()), "arguments {args:?}");
    }
}

#[cfg(unix)]
#[test]
fn bind_reads_the_session_file_by_name_and_never_the_key_files_beside_it() {
    let root = Scratch::new();
    let (child, start) = sleeper();
    session_file(root.path(), child.id(), &session_json(child.id(), SESSION, &start));
    let transcript = project_transcript(root.path(), "-work", SESSION);
    let key = root.path().join("sessions").join(format!("{}.abcdef.key", child.id()));
    fs::write(&key, "secret").expect("a key file is written");
    fs::set_permissions(&key, std::os::unix::fs::PermissionsExt::from_mode(0o000)).expect("the key file is made unreadable");
    let result = bind(child.id(), &root);
    stop(child);
    assert_eq!((result.code, result.text()), (0, bound(SESSION, &transcript)));
}

#[test]
fn bind_refuses_a_pid_that_is_not_a_plain_number_and_a_root_that_is_not_absolute() {
    let root = Scratch::new();
    for pid in ["../x", "1 2", "1\n2", "0", "-1", "", "99999999999999999999", "$(id)"] {
        for args in [vec!["bind", pid, &root.text()], vec!["bind", pid]] {
            let result = run(&args);
            assert_eq!((result.code, result.stdout.len()), (2, 0), "arguments {args:?}");
        }
    }
    for relative in ["sessions", "./x", "", "a\nb"] {
        let result = run(&["bind", "1", relative]);
        assert_eq!((result.code, result.stdout.len()), (2, 0), "root {relative:?}");
    }
    for args in [vec!["bind"], vec!["bind", "1", "/tmp", "/tmp"]] {
        let result = run(&args);
        assert_eq!((result.code, result.stdout.len()), (2, 0), "arguments {args:?}");
    }
}

/// Off Windows the limit is Linux's largest `pid_max`, 4194304, which also covers macOS: the largest is asked about, one more is refused.
#[cfg(not(windows))]
#[test]
fn bind_asks_about_the_largest_pid_the_system_has_and_refuses_one_more() {
    let asked = run(&["bind", "4194304"]);
    let refused = run(&["bind", "4194305"]);
    assert_eq!((asked.code, asked.text(), refused.code, refused.stdout.len()), (0, CANT_TELL.to_string(), 2, 0));
}

/// A Windows process id is 32 bits wide: every one is asked about, and one that does not fit is refused.
#[cfg(windows)]
#[test]
fn bind_on_windows_asks_about_every_pid_up_to_the_largest_32_bit_number_and_refuses_one_more() {
    let answers: Vec<(i32, String)> = ["4194305", "4294967295"].iter().map(|pid| run(&["bind", pid])).map(|result| (result.code, result.text())).collect();
    let refused = run(&["bind", "4294967296"]);
    assert_eq!((answers, refused.code, refused.stdout.len()), (vec![(0, CANT_TELL.to_string()); 2], 2, 0));
}

// ---- bind on Windows: the plain parts, tested on every system ------------------------------------------------------

/// A buffer of 64 bytes that starts at address 1000, and the answer for a SID of `length` bytes (as the system would
/// say it) that starts at `sid_start`; `read` says whether the length was asked for.
fn sid_in_buffer(sid_start: usize, length: usize) -> (Option<usize>, bool) {
    use reader_helper::bind::bind_windows::sid_length_within;
    let read = std::cell::Cell::new(false);
    let answer = sid_length_within(1000, 64, sid_start, || {
        read.set(true);
        length
    });
    (answer, read.get())
}

#[test]
fn a_sid_wholly_inside_the_buffer_or_ending_exactly_at_its_end_is_read_at_its_length() {
    assert_eq!(sid_in_buffer(1016, 12), (Some(12), true));
    assert_eq!(sid_in_buffer(1052, 12), (Some(12), true), "the SID ends at the last byte of the buffer");
    assert_eq!(sid_in_buffer(1000, 64), (Some(64), true), "the SID is the whole buffer");
}

#[test]
fn a_sid_that_ends_one_byte_past_the_buffer_is_refused() {
    assert_eq!(sid_in_buffer(1053, 12), (None, true));
    assert_eq!(sid_in_buffer(1000, 65), (None, true));
}

#[test]
fn a_sid_whose_header_does_not_fit_in_the_buffer_is_refused_before_its_length_is_read() {
    assert_eq!(sid_in_buffer(1056, 8), (Some(8), true), "a header that ends exactly at the end of the buffer fits");
    assert_eq!(sid_in_buffer(1057, 8), (None, false), "a header one byte over does not");
    assert_eq!(sid_in_buffer(1063, 8), (None, false));
    assert_eq!(sid_in_buffer(1064, 8), (None, false), "a pointer at the end of the buffer");
    assert_eq!(sid_in_buffer(usize::MAX, 8), (None, false), "a pointer far past the buffer");
}

#[test]
fn a_sid_that_starts_before_the_buffer_is_refused_before_its_length_is_read() {
    assert_eq!(sid_in_buffer(999, 12), (None, false));
    assert_eq!(sid_in_buffer(0, 12), (None, false));
}

#[test]
fn a_sid_shorter_than_its_header_or_longer_than_a_sid_can_be_is_refused_wherever_it_lies() {
    use reader_helper::bind::bind_windows::sid_length_within;
    for length in [0, 7, 69, usize::MAX] {
        assert_eq!(sid_length_within(0, 4096, 0, || length), None, "length {length}");
    }
    assert_eq!((sid_length_within(0, 4096, 0, || 8), sid_length_within(0, 4096, 0, || 68)), (Some(8), Some(68)));
}

/// A creation FILETIME as Windows reports it for a process: 100 ns ticks since 1601.
const CREATION: u64 = 133_800_000_000_000_001;

#[test]
fn a_creation_time_is_accepted_as_the_decimal_number_claude_code_writes() {
    use reader_helper::bind::bind_windows::same_start;
    assert!(same_start(&CREATION.to_string(), CREATION));
    assert!(same_start("0", 0));
    assert!(same_start(&u64::MAX.to_string(), u64::MAX));
}

#[test]
fn a_creation_time_one_tick_off_in_either_direction_is_refused() {
    use reader_helper::bind::bind_windows::same_start;
    assert!(!same_start(&(CREATION + 1).to_string(), CREATION));
    assert!(!same_start(&(CREATION - 1).to_string(), CREATION));
}

#[test]
fn a_recorded_start_that_is_not_one_plain_unsigned_decimal_number_is_refused() {
    use reader_helper::bind::bind_windows::same_start;
    let over_u64 = format!("{}0", u64::MAX);
    for recorded in ["", " ", "-1", "-133800000000000001", "+133800000000000001", "0133800000000000001", " 133800000000000001", "133800000000000001 ", "13380000000000000x", "Mon Nov 23 05:12:03 2026", "1.338e17", over_u64.as_str()] {
        assert!(!same_start(recorded, CREATION), "recorded {recorded:?}");
    }
    assert!(!same_start(&over_u64, u64::MAX), "a value over u64 is not read as the largest one");
}

#[test]
fn the_windows_config_folder_is_claude_config_dir_else_dot_claude_under_the_user_profile_else_none() {
    use reader_helper::bind::bind_windows::config_root;
    use std::ffi::OsString;
    let os = |text: &str| Some(OsString::from(text));
    assert_eq!(config_root(os("cfg"), os("profile")), Some(PathBuf::from("cfg")));
    assert_eq!(config_root(os("cfg"), None), Some(PathBuf::from("cfg")));
    assert_eq!(config_root(None, os("profile")), Some(PathBuf::from("profile").join(".claude")));
    assert_eq!(config_root(None, None), None);
}

#[test]
fn an_empty_claude_config_dir_is_not_replaced_by_the_user_profile() {
    use reader_helper::bind::bind_windows::config_root;
    use std::ffi::OsString;
    assert_eq!(config_root(Some(OsString::new()), Some(OsString::from("profile"))), Some(PathBuf::new()));
}

// ---- bind on Windows: a process of the helper's own user ---------------------------------------------------------

/// What `setup` does to the helper's command so that `CLAUDE_CONFIG_DIR` and `USERPROFILE` are the two given, or absent
/// when none is given: the helper's own environment is the only place Windows binding reads them from.
#[cfg(windows)]
fn helper_environment<'a>(config_dir: Option<&'a Path>, user_profile: Option<&'a Path>) -> impl FnOnce(&mut Command) + 'a {
    move |command| {
        for (name, value) in [("CLAUDE_CONFIG_DIR", config_dir), ("USERPROFILE", user_profile)] {
            match value {
                Some(value) => command.env(name, value),
                None => command.env_remove(name),
            };
        }
    }
}

#[cfg(windows)]
#[test]
fn bind_on_windows_takes_the_config_folder_from_the_helpers_claude_config_dir() {
    let root = Scratch::new();
    let (child, start) = sleeper();
    session_file(root.path(), child.id(), &session_json(child.id(), SESSION, &start));
    let transcript = project_transcript(root.path(), "-work", SESSION);
    let result = run_in(&["bind", &child.id().to_string()], helper_environment(Some(root.path()), None));
    assert_eq!((result.code, result.text()), (0, bound(SESSION, &transcript)));
}

#[cfg(windows)]
#[test]
fn bind_on_windows_uses_the_root_it_is_given_and_not_the_helpers_environment() {
    let root = Scratch::new();
    let elsewhere = Scratch::new();
    let (child, start) = sleeper();
    session_file(root.path(), child.id(), &session_json(child.id(), SESSION, &start));
    let transcript = project_transcript(root.path(), "-work", SESSION);
    let result = run_in(&["bind", &child.id().to_string(), &root.text()], helper_environment(Some(elsewhere.path()), None));
    assert_eq!((result.code, result.text()), (0, bound(SESSION, &transcript)));
}

#[cfg(windows)]
#[test]
fn bind_on_windows_without_claude_config_dir_uses_dot_claude_under_the_helpers_user_profile() {
    let profile = Scratch::new();
    let root = profile.path().join(".claude");
    let (child, start) = sleeper();
    session_file(&root, child.id(), &session_json(child.id(), SESSION, &start));
    let transcript = project_transcript(&root, "-work", SESSION);
    let result = run_in(&["bind", &child.id().to_string()], helper_environment(None, Some(profile.path())));
    assert_eq!((result.code, result.text()), (0, bound(SESSION, &transcript)));
}

#[cfg(windows)]
#[test]
fn bind_on_windows_prefers_claude_config_dir_over_the_user_profile() {
    let profile = Scratch::new();
    let root = Scratch::new();
    let (child, start) = sleeper();
    session_file(root.path(), child.id(), &session_json(child.id(), SESSION, &start));
    let transcript = project_transcript(root.path(), "-work", SESSION);
    let decoy = profile.path().join(".claude");
    session_file(&decoy, child.id(), &session_json(child.id(), OTHER_SESSION, &start));
    project_transcript(&decoy, "-work", OTHER_SESSION);
    let result = run_in(&["bind", &child.id().to_string()], helper_environment(Some(root.path()), Some(profile.path())));
    assert_eq!((result.code, result.text()), (0, bound(SESSION, &transcript)));
}

#[cfg(windows)]
#[test]
fn bind_on_windows_cant_tell_without_a_root_when_the_helper_has_neither_claude_config_dir_nor_user_profile() {
    let root = Scratch::new();
    let (child, start) = sleeper();
    session_file(root.path(), child.id(), &session_json(child.id(), SESSION, &start));
    project_transcript(root.path(), "-work", SESSION);
    let result = run_in(&["bind", &child.id().to_string()], helper_environment(None, None));
    assert_eq!((result.code, result.text()), (0, CANT_TELL.to_string()));
}

#[cfg(windows)]
#[test]
fn bind_on_windows_cant_tell_for_a_claude_config_dir_that_is_not_absolute_even_with_a_user_profile() {
    let profile = Scratch::new();
    let config = profile.path().join(".claude");
    let (child, start) = sleeper();
    session_file(&config, child.id(), &session_json(child.id(), SESSION, &start));
    project_transcript(&config, "-work", SESSION);
    let result = run_in(&["bind", &child.id().to_string()], helper_environment(Some(Path::new(".claude")), Some(profile.path())));
    assert_eq!((result.code, result.text()), (0, CANT_TELL.to_string()));
}

#[cfg(windows)]
#[test]
fn bind_on_windows_cant_tell_when_proc_start_is_one_tick_off_either_way_and_binds_when_it_is_exact() {
    let root = Scratch::new();
    let (child, start) = sleeper();
    let creation: u64 = start.parse().expect("the creation time is a number");
    let transcript = project_transcript(root.path(), "-work", SESSION);
    let mut answers = Vec::new();
    for recorded in [creation.to_string(), (creation + 1).to_string(), (creation - 1).to_string()] {
        session_file(root.path(), child.id(), &session_json(child.id(), SESSION, &recorded));
        answers.push(bind(child.id(), &root).text());
    }
    assert_eq!(answers, vec![bound(SESSION, &transcript), CANT_TELL.to_string(), CANT_TELL.to_string()]);
}

#[cfg(windows)]
#[test]
fn bind_on_windows_cant_tell_when_the_file_names_another_pid() {
    let root = Scratch::new();
    let (child, start) = sleeper();
    project_transcript(root.path(), "-work", SESSION);
    session_file(root.path(), child.id(), &session_json(child.id() + 4, SESSION, &start));
    let result = bind(child.id(), &root);
    assert_eq!((result.code, result.text()), (0, CANT_TELL.to_string()));
}

#[cfg(windows)]
#[test]
fn bind_on_windows_cant_tell_for_a_process_that_has_exited_while_a_handle_to_it_is_still_open() {
    let root = Scratch::new();
    let mut command = holder();
    let mut child = command.stdin(Stdio::null()).spawn().expect("the holder starts");
    let start = creation_filetime(&child).to_string();
    session_file(root.path(), child.id(), &session_json(child.id(), SESSION, &start));
    let transcript = project_transcript(root.path(), "-work", SESSION);
    let while_running = bind(child.id(), &root).text();
    child.kill().expect("the holder is ended");
    child.wait().expect("the holder is reaped");
    let after_exit = bind(child.id(), &root).text();
    assert_eq!((while_running, after_exit), (bound(SESSION, &transcript), CANT_TELL.to_string()));
}

#[cfg(windows)]
#[test]
fn a_transcript_path_written_with_forward_slashes_under_a_root_written_with_backslashes_is_refused_with_exit_2() {
    let scratch = Scratch::new();
    let (root, path) = transcript(&scratch, b"{\"a\":1}\n");
    let slashed = path.replace('\\', "/");
    for args in [vec!["follow", root.as_str(), "0", "1000", slashed.as_str(), "0"], vec!["usage", root.as_str(), slashed.as_str(), "0"], vec!["image", root.as_str(), slashed.as_str(), "0", "4"]] {
        let result = run(&args);
        assert_eq!((result.code, result.stdout.len()), (2, 0), "{args:?}");
    }
}

// ---- usage -----------------------------------------------------------------------------------------------------

fn usage(root: &str, path: &str, offset: u64, recent: &[&str]) -> Run {
    let offset = offset.to_string();
    let mut args = vec!["usage", root, path, offset.as_str()];
    args.extend_from_slice(recent);
    run(&args)
}

fn field(text: &str, name: &str) -> u64 {
    let marker = format!("\"{name}\":");
    let start = text.find(&marker).unwrap_or_else(|| panic!("{name} is in {text}")) + marker.len();
    text[start..].chars().take_while(char::is_ascii_digit).collect::<String>().parse().expect("a number follows the name")
}

#[test]
fn usage_counts_a_message_repeated_across_lines_once_with_the_numbers_of_its_first_line() {
    let scratch = Scratch::new();
    let mut data = String::new();
    data += &assistant("msg_a", "req_a", "{\"input_tokens\":10,\"output_tokens\":1,\"cache_creation_input_tokens\":5,\"cache_read_input_tokens\":7}");
    data += &assistant("msg_a", "req_a", "{\"input_tokens\":10,\"output_tokens\":99,\"cache_creation_input_tokens\":5,\"cache_read_input_tokens\":7}");
    data += &assistant("msg_a", "req_a", "{\"input_tokens\":10,\"output_tokens\":99}");
    data += &assistant("msg_b", "req_b", "{\"input_tokens\":2,\"output_tokens\":3}");
    data += "{\"type\":\"user\"}\n";
    let (root, path) = transcript(&scratch, data.as_bytes());
    let result = usage(&root, &path, 0, &[]);
    let text = result.text();
    assert_eq!(result.code, 0, "{text}");
    assert_eq!(
        [field(&text, "messages"), field(&text, "input_tokens"), field(&text, "output_tokens"), field(&text, "cache_creation_input_tokens"), field(&text, "cache_read_input_tokens")],
        [2, 12, 4, 5, 7]
    );
    assert_eq!(field(&text, "next"), data.len() as u64);
    assert!(text.contains("\"recent\":[\"msg_a:req_a\",\"msg_b:req_b\"]"), "{text}");
}

#[test]
fn usage_resumed_from_a_checkpoint_with_its_recent_keys_adds_only_what_is_new() {
    let scratch = Scratch::new();
    let first = assistant("msg_a", "req_a", "{\"input_tokens\":1,\"output_tokens\":1}");
    let second = assistant("msg_b", "req_b", "{\"input_tokens\":2,\"output_tokens\":2}");
    let again = assistant("msg_b", "req_b", "{\"input_tokens\":2,\"output_tokens\":2}");
    let third = assistant("msg_c", "req_c", "{\"input_tokens\":4,\"output_tokens\":4}");
    let head = format!("{first}{second}");
    let (root, path) = transcript(&scratch, format!("{head}{again}{third}").as_bytes());
    let all = usage(&root, &path, 0, &[]).text();
    let (root, path) = transcript(&scratch, head.as_bytes());
    let before = usage(&root, &path, 0, &[]).text();
    assert_eq!(field(&before, "next"), head.len() as u64);
    let (root, path) = transcript(&scratch, format!("{head}{again}{third}").as_bytes());
    let after = usage(&root, &path, head.len() as u64, &["msg_a:req_a", "msg_b:req_b"]).text();
    assert_eq!(field(&before, "messages") + field(&after, "messages"), field(&all, "messages"));
    assert_eq!(field(&before, "input_tokens") + field(&after, "input_tokens"), field(&all, "input_tokens"));
    assert_eq!(field(&all, "messages"), 3);
    assert_eq!(field(&after, "messages"), 1);
}

#[test]
fn usage_stops_before_a_last_line_that_has_no_newline() {
    let scratch = Scratch::new();
    let whole = assistant("msg_a", "req_a", "{\"input_tokens\":4}");
    let partial = assistant("msg_b", "req_b", "{\"input_tokens\":8}");
    let data = format!("{whole}{}", partial.trim_end());
    let (root, path) = transcript(&scratch, data.as_bytes());
    let text = usage(&root, &path, 0, &[]).text();
    assert_eq!([field(&text, "messages"), field(&text, "input_tokens"), field(&text, "next")], [1, 4, whole.len() as u64]);
}

#[test]
fn usage_adds_nothing_for_lines_without_usage_and_lines_that_are_not_json() {
    let scratch = Scratch::new();
    let data = "{\"type\":\"user\",\"message\":{\"role\":\"user\",\"content\":\"hi\"}}\nnot json at all \"usage\"\n{\"message\":{\"id\":\"msg_9\",\"usage\":{\"input_tokens\":3}}\n{\"requestId\":\"r\",\"message\":{\"id\":\"../x\",\"usage\":{\"input_tokens\":3}}}\n";
    let (root, path) = transcript(&scratch, data.as_bytes());
    let text = usage(&root, &path, 0, &[]).text();
    assert_eq!([field(&text, "messages"), field(&text, "input_tokens"), field(&text, "next")], [0, 0, data.len() as u64]);
}

#[test]
fn usage_ignores_numbers_that_are_not_plain_integers() {
    let scratch = Scratch::new();
    let data = assistant("msg_a", "req_a", "{\"input_tokens\":2.5,\"output_tokens\":\"7\",\"cache_read_input_tokens\":3}");
    let (root, path) = transcript(&scratch, data.as_bytes());
    let text = usage(&root, &path, 0, &[]).text();
    assert_eq!([field(&text, "messages"), field(&text, "input_tokens"), field(&text, "output_tokens"), field(&text, "cache_read_input_tokens")], [1, 0, 0, 3]);
}

// ---- follow ----------------------------------------------------------------------------------------------------

fn follow(root: &str, seconds: u32, budget: u64, wanted: &[(&str, &str)]) -> Run {
    let seconds = seconds.to_string();
    let budget = budget.to_string();
    let mut args = vec!["follow", root, seconds.as_str(), budget.as_str()];
    for (path, at) in wanted {
        args.push(path);
        args.push(at);
    }
    run(&args)
}

#[test]
fn follow_prints_whole_lines_with_their_byte_ranges_and_holds_a_partial_last_line() {
    let scratch = Scratch::new();
    let (root, path) = transcript(&scratch, b"{\"a\":1}\n{\"b\":2}\n{\"c\":");
    let result = follow(&root, 0, 4 << 20, &[(&path, "0")]);
    assert_eq!(
        result.text(),
        format!("L\t0\t0\t8\t{{\"a\":1}}\nL\t0\t8\t16\t{{\"b\":2}}\nF\t0\t16\t{}\t0\t0\n", 16 + 5)
    );
    assert_eq!(result.code, 0);
}

#[test]
fn follow_says_nothing_about_a_file_with_no_whole_line_after_the_offset() {
    let scratch = Scratch::new();
    let (root, path) = transcript(&scratch, b"{\"a\":1}\n{\"partial\":");
    let result = follow(&root, 0, 4 << 20, &[(&path, "8")]);
    assert_eq!((result.code, result.stdout.len()), (0, 0));
}

#[test]
fn follow_returns_nothing_once_the_wait_is_over_when_the_file_does_not_grow() {
    let scratch = Scratch::new();
    let (root, path) = transcript(&scratch, b"{\"a\":1}\n");
    let started = std::time::Instant::now();
    let result = follow(&root, 1, 4 << 20, &[(&path, "8")]);
    let elapsed = started.elapsed();
    assert_eq!((result.code, result.stdout.len()), (0, 0));
    assert!(elapsed.as_millis() >= 900 && elapsed.as_millis() < 4000, "waited {elapsed:?}");
}

#[test]
fn follow_delivers_a_line_written_in_two_halves_once_and_whole_after_the_second_half() {
    let scratch = Scratch::new();
    let (root, path) = transcript(&scratch, b"{\"a\":1}\n");
    let child = spawn_follow(&["follow", &root, "5", "4194304", &path, "8"]);
    std::thread::sleep(std::time::Duration::from_millis(400));
    let mut file = fs::OpenOptions::new().append(true).open(&path).expect("the transcript opens");
    file.write_all(b"{\"b\":").expect("the first half is written");
    std::thread::sleep(std::time::Duration::from_millis(700));
    file.write_all(b"2}\n").expect("the second half is written");
    assert_eq!(finish(child).text(), "L\t0\t8\t16\t{\"b\":2}\nF\t0\t16\t16\t0\t8\n");
}

#[test]
fn follow_keeps_a_string_of_64_kib_and_replaces_one_byte_more_with_a_reference() {
    let scratch = Scratch::new();
    let kept = "a".repeat(65536);
    let cut = "b".repeat(65537);
    let first = format!("{{\"stdout\":\"{kept}\"}}\n");
    let second = format!("{{\"a\":1,\"stdout\":\"{cut}\",\"z\":2}}\n");
    let (root, path) = transcript(&scratch, format!("{first}{second}").as_bytes());
    let text = follow(&root, 0, 4 << 20, &[(&path, "0")]).text();
    let start = first.len() + second.find(&cut).expect("the long string is in the line");
    assert!(text.contains(&format!("L\t0\t0\t{}\t{}", first.len(), first.trim_end())), "the 64 KiB line is kept");
    assert!(
        text.contains(&format!(
            "{{\"a\":1,\"stdout\":{{\"elided\":{{\"line\":{},\"start\":{start},\"end\":{},\"bytes\":65537}}}},\"z\":2}}\n",
            first.len(),
            start + 65537
        )),
        "{}",
        &text[text.len().saturating_sub(300)..]
    );
}

#[test]
fn follow_replaces_an_image_part_with_a_reference_holding_the_exact_byte_range_of_its_data() {
    let scratch = Scratch::new();
    let lead = "{\"type\":\"api-request\"}\n";
    let line = "{\"message\":{\"content\":[{\"type\":\"image\",\"source\":{\"type\":\"base64\",\"media_type\":\"image/png\",\"data\":\"QUJDRA==\"}}]},\"uuid\":\"u\"}\n";
    let (root, path) = transcript(&scratch, format!("{lead}{line}").as_bytes());
    let text = follow(&root, 0, 4 << 20, &[(&path, "0")]).text();
    let data = lead.len() + line.find("QUJDRA==").expect("the data is in the line");
    let expected = format!(
        "L\t0\t{}\t{}\t{{\"message\":{{\"content\":[{{\"image\":{{\"line\":{},\"start\":{data},\"end\":{},\"media_type\":\"image/png\",\"bytes\":4}}}}]}},\"uuid\":\"u\"}}\n",
        lead.len(),
        lead.len() + line.len(),
        lead.len(),
        data + 8
    );
    assert!(text.starts_with(&expected), "{text}");
}

#[test]
fn follow_drops_every_bookkeeping_type_and_keeps_the_conversation() {
    let scratch = Scratch::new();
    let mut data = String::new();
    for kind in ["api-request", "api-request-blob", "api-request-route", "api-request-shape", "atis-latch", "last-prompt", "queue-operation", "tools-used"] {
        data += &format!("{{\"sessionId\":\"s\",\"type\":\"{kind}\",\"extra\":{{\"type\":\"assistant\"}}}}\n");
    }
    for kind in ["agent_listing_delta", "date", "deferred_tools_delta", "environment", "model", "prompt_snapshot", "remote_session_change", "session_context", "skill_listing"] {
        data += &format!("{{\"type\":\"attachment\",\"attachment\":{{\"type\":\"{kind}\"}}}}\n");
    }
    data += "{\"type\":\"attachment\",\"attachment\":{\"type\":\"queued_command\"},\"uuid\":\"k1\"}\n";
    data += "{\"type\":\"assistant\",\"message\":{\"type\":\"api-request\"},\"uuid\":\"k2\"}\n";
    data += "{\"type\":\"user\",\"uuid\":\"k3\"}\n";
    let (root, path) = transcript(&scratch, data.as_bytes());
    let text = follow(&root, 0, 4 << 20, &[(&path, "0")]).text();
    assert_eq!(text.lines().filter(|line| line.starts_with("L\t")).count(), 3, "{text}");
    for keep in ["k1", "k2", "k3"] {
        assert!(text.contains(keep));
    }
    assert!(text.contains(&format!("F\t0\t{}\t{}\t0\t0\n", data.len(), data.len())), "{text}");
}

/// The delivered lines of an answer as `(start, end, text)`.
fn delivered(text: &str) -> Vec<(u64, u64, String)> {
    text.lines()
        .filter(|line| line.starts_with("L\t"))
        .map(|line| {
            let fields: Vec<&str> = line.splitn(5, '\t').collect();
            (fields[2].parse().expect("a start"), fields[3].parse().expect("an end"), fields[4].to_string())
        })
        .collect()
}

#[test]
fn follow_keeps_a_stub_of_each_dropped_line_that_has_a_uuid_and_drops_the_rest_whole() {
    let scratch = Scratch::new();
    let lines = [
        // dropped with a uuid: a stub with the line's own range, fields in a fixed order, whatever the order they were written in
        "{\"uuid\":\"a1\",\"parentUuid\":\"p1\",\"type\":\"attachment\",\"attachment\":{\"type\":\"environment\",\"uuid\":\"inner\"}}",
        // a null parent stays null
        "{\"type\":\"attachment\",\"uuid\":\"a2\",\"parentUuid\":null,\"attachment\":{\"type\":\"date\"}}",
        // the logical parent of a boundary is kept
        "{\"type\":\"queue-operation\",\"uuid\":\"a3\",\"parentUuid\":\"p3\",\"logicalParentUuid\":\"l3\"}",
        // a parent that is neither text nor null is not kept
        "{\"type\":\"attachment\",\"uuid\":\"a4\",\"parentUuid\":7,\"attachment\":{\"type\":\"model\"}}",
        // a uuid that is not text, and no uuid at the top level: dropped whole
        "{\"type\":\"attachment\",\"uuid\":42,\"parentUuid\":\"p5\",\"attachment\":{\"type\":\"model\"}}",
        "{\"type\":\"attachment\",\"attachment\":{\"type\":\"model\",\"uuid\":\"inner\"}}",
        "{\"type\":\"api-request\",\"sessionId\":\"s\"}",
        // a line that is kept is not stubbed
        "{\"type\":\"user\",\"uuid\":\"k1\",\"parentUuid\":\"a1\"}",
    ];
    let data: String = lines.iter().map(|line| format!("{line}\n")).collect();
    let (root, path) = transcript(&scratch, data.as_bytes());
    let text = follow(&root, 0, 4 << 20, &[(&path, "0")]).text();
    let got = delivered(&text);
    let expected = [
        "{\"type\":\"attachment\",\"uuid\":\"a1\",\"parentUuid\":\"p1\"}",
        "{\"type\":\"attachment\",\"uuid\":\"a2\",\"parentUuid\":null}",
        "{\"type\":\"queue-operation\",\"uuid\":\"a3\",\"parentUuid\":\"p3\",\"logicalParentUuid\":\"l3\"}",
        "{\"type\":\"attachment\",\"uuid\":\"a4\"}",
        lines[7],
    ];
    assert_eq!(got.iter().map(|(_, _, text)| text.as_str()).collect::<Vec<_>>(), expected, "{text}");
    let mut start = 0;
    let ranges: Vec<(u64, u64)> = lines.iter().map(|line| {
        let range = (start, start + line.len() as u64 + 1);
        start = range.1;
        range
    }).collect();
    assert_eq!(got.iter().map(|(from, to, _)| (*from, *to)).collect::<Vec<_>>(), [ranges[0], ranges[1], ranges[2], ranges[3], ranges[7]]);
}

#[test]
fn follow_keeps_an_id_of_128_bytes_in_a_stub_and_leaves_out_one_of_129() {
    let scratch = Scratch::new();
    let (kept, long) = ("k".repeat(128), "l".repeat(129));
    let attachment = "\"attachment\":{\"type\":\"date\"}";
    let lines = [
        format!("{{\"type\":\"attachment\",\"uuid\":\"{kept}\",\"parentUuid\":\"{kept}\",\"logicalParentUuid\":\"{kept}\",{attachment}}}"),
        format!("{{\"type\":\"attachment\",\"uuid\":\"{long}\",\"parentUuid\":\"p\",{attachment}}}"),
        format!("{{\"type\":\"attachment\",\"uuid\":\"u3\",\"parentUuid\":\"{long}\",\"logicalParentUuid\":\"{long}\",{attachment}}}"),
    ];
    let data: String = lines.iter().map(|line| format!("{line}\n")).collect();
    let (root, path) = transcript(&scratch, data.as_bytes());
    let text = follow(&root, 0, 4 << 20, &[(&path, "0")]).text();
    let got: Vec<String> = delivered(&text).into_iter().map(|(_, _, text)| text).collect();
    let expected = [
        format!("{{\"type\":\"attachment\",\"uuid\":\"{kept}\",\"parentUuid\":\"{kept}\",\"logicalParentUuid\":\"{kept}\"}}"),
        "{\"type\":\"attachment\",\"uuid\":\"u3\"}".to_string(),
    ];
    assert_eq!(got, expected, "a uuid of 129 bytes drops its line whole, and a longer parent is left out of the stub");
}

#[test]
fn follow_never_puts_the_content_of_a_dropped_line_in_its_stub() {
    let scratch = Scratch::new();
    let body = "x".repeat(300_000);
    let line = format!("{{\"type\":\"attachment\",\"uuid\":\"a1\",\"parentUuid\":\"p1\",\"attachment\":{{\"type\":\"prompt_snapshot\",\"systemPrompt\":\"{body}\"}}}}\n");
    let (root, path) = transcript(&scratch, line.as_bytes());
    let text = follow(&root, 0, 4 << 20, &[(&path, "0")]).text();
    let got = delivered(&text);
    assert_eq!(got.len(), 1, "{}", &text[..text.len().min(300)]);
    assert!(got[0].2.len() < 300, "the stub is {} bytes", got[0].2.len());
    assert!(!text.contains("xxxx") && !text.contains("systemPrompt"));
}

#[test]
fn follow_counts_a_stub_in_the_budget_and_stops_after_the_one_that_crosses_it() {
    let scratch = Scratch::new();
    let line = |n: u32| format!("{{\"type\":\"attachment\",\"uuid\":\"a{n}\",\"parentUuid\":\"p\",\"attachment\":{{\"type\":\"date\",\"note\":\"a longer text than the stub\"}}}}\n");
    let data: String = (1..=3).map(line).collect();
    let (root, path) = transcript(&scratch, data.as_bytes());
    let stub = "{\"type\":\"attachment\",\"uuid\":\"a1\",\"parentUuid\":\"p\"}".len() as u64 + 1;
    let crossing = follow(&root, 0, 2 * stub, &[(&path, "0")]).text();
    assert_eq!(delivered(&crossing).len(), 2, "{crossing}");
    assert!(crossing.ends_with(&format!("F\t0\t{}\t{}\t1\t0\n", 2 * line(1).len(), data.len())), "{crossing}");
    let one_byte_more = follow(&root, 0, 2 * stub + 1, &[(&path, "0")]).text();
    assert_eq!(delivered(&one_byte_more).len(), 3, "{one_byte_more}");
    assert!(one_byte_more.ends_with(&format!("F\t0\t{}\t{}\t1\t0\n", data.len(), data.len())), "{one_byte_more}");
}

#[test]
fn follow_answers_tail_and_before_windows_at_once_and_drops_the_record_the_window_began_inside() {
    let scratch = Scratch::new();
    let data = "{\"n\":1}\n{\"n\":2}\n{\"n\":3}\n{\"n\":4}\n";
    let (root, path) = transcript(&scratch, data.as_bytes());
    let tail = follow(&root, 30, 4 << 20, &[(&path, "tail:12")]).text();
    assert_eq!(tail, "L\t0\t24\t32\t{\"n\":4}\nF\t0\t32\t32\t0\t24\n");
    let before = follow(&root, 30, 4 << 20, &[(&path, "before:24:9")]).text();
    assert_eq!(before, "L\t0\t16\t24\t{\"n\":3}\nF\t0\t24\t32\t0\t16\n");
    let whole = follow(&root, 30, 4 << 20, &[(&path, "tail:1000")]).text();
    assert!(whole.starts_with("L\t0\t0\t8\t{\"n\":1}\n"), "{whole}");
}

#[test]
fn follow_reports_a_file_shorter_than_the_offset_as_shrunk() {
    let scratch = Scratch::new();
    let (root, path) = transcript(&scratch, b"{\"a\":1}\n");
    assert_eq!(follow(&root, 0, 4 << 20, &[(&path, "500")]).text(), "S\t0\t8\n");
}

/// Starts `follow` running with `args`, held so that a failing test leaves no process behind.
fn spawn_follow(args: &[&str]) -> Held {
    Held::new(Command::new(BIN).args(args).stdout(Stdio::piped()).spawn().expect("the binary starts"))
}

/// Waits for the `follow` that `spawn_follow` started and returns how it ended.
fn finish(child: Held) -> Run {
    let output = child.release().wait_with_output().expect("the binary ends");
    Run { code: output.status.code().expect("the binary exits by itself"), stdout: output.stdout }
}

/// Starts `follow` waiting at the end of a transcript holding `content`, lets it look once, runs `change` on the
/// transcript's path while it waits, and returns the scratch folder, the path and what it answered. The look is given
/// 400 ms, far more than starting the binary takes.
fn follow_while_the_file_changes(content: &[u8], change: impl FnOnce(&Scratch, &Path)) -> (Scratch, String, Run) {
    let scratch = Scratch::new();
    let (root, path) = transcript(&scratch, content);
    let child = spawn_follow(&["follow", "--tick", "10", &root, "5", "4194304", &path, &content.len().to_string()]);
    std::thread::sleep(std::time::Duration::from_millis(400));
    change(&scratch, Path::new(&path));
    (scratch, path, finish(child))
}

/// Writes `content` to a new file beside the transcript's folder and renames it over `path`.
fn replace_by_rename(scratch: &Scratch, path: &Path, content: &[u8]) {
    let fresh = scratch.path().join("replacement");
    fs::write(&fresh, content).expect("the replacement is written");
    fs::rename(&fresh, path).expect("the replacement is renamed over the transcript");
}

#[test]
fn follow_reports_a_transcript_replaced_by_a_longer_file_as_reset_and_the_tail_is_read_from_its_start() {
    let longer = b"{\"new\":1}\n{\"new\":2}\n{\"new\":3}\n";
    let (scratch, path, result) = follow_while_the_file_changes(b"{\"a\":1}\n", |scratch, path| replace_by_rename(scratch, path, longer));
    assert_eq!((result.code, result.text()), (0, format!("S\t0\t{}\n", longer.len())));
    let tail = follow(&scratch.text(), 0, 4 << 20, &[(&path, "tail:1000")]).text();
    assert_eq!(tail, format!("L\t0\t0\t10\t{{\"new\":1}}\nL\t0\t10\t20\t{{\"new\":2}}\nL\t0\t20\t30\t{{\"new\":3}}\nF\t0\t30\t{}\t0\t0\n", longer.len()));
}

/// The identity of the transcript's file, as a first call to it prints it.
fn identity_of(root: &str, path: &str) -> String {
    identity_in(&follow(root, 0, 4 << 20, &[(path, "tail:1000")]).raw())
}

#[test]
fn follow_prints_the_identity_of_each_file_as_a_hex_volume_and_a_hex_file_id_that_stay_the_same_between_calls() {
    let scratch = Scratch::new();
    let (root, path) = transcript(&scratch, b"{\"a\":1}\n");
    let identity = identity_of(&root, &path);
    let (volume, id) = identity.split_once(':').expect("the identity holds a volume and a file id");
    for part in [volume, id] {
        assert!(!part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte)), "{identity}");
    }
    assert_eq!(identity_of(&root, &path), identity);
    let other_folder = scratch.path().join("-other");
    fs::create_dir_all(&other_folder).expect("the folder is created");
    let other = other_folder.join(format!("{OTHER_SESSION}.jsonl"));
    fs::write(&other, b"{\"a\":1}\n").expect("the other transcript is written");
    assert_ne!(identity_of(&root, &other.to_string_lossy()), identity);
}

#[test]
fn follow_reports_a_transcript_replaced_between_two_calls_as_reset_whatever_its_length() {
    for replacement in [&b"{\"new\":1}\n{\"new\":2}\n"[..], b"{\"b\":2}\n", b"{\"c\":3}\n{\"d\":4}\n{\"e\":5}\n"] {
        let scratch = Scratch::new();
        let (root, path) = transcript(&scratch, b"{\"a\":1}\n");
        let identity = identity_of(&root, &path);
        replace_by_rename(&scratch, Path::new(&path), replacement);
        let result = follow(&root, 0, 4 << 20, &[(&path, &format!("8@{identity}"))]);
        assert_eq!((result.code, result.text()), (0, format!("S\t0\t{}\n", replacement.len())), "{} bytes", replacement.len());
    }
}

#[test]
fn follow_reads_on_from_the_offset_when_the_identity_passed_back_is_the_files() {
    let scratch = Scratch::new();
    let (root, path) = transcript(&scratch, b"{\"a\":1}\n");
    let identity = identity_of(&root, &path);
    let mut file = fs::OpenOptions::new().append(true).open(&path).expect("the transcript opens");
    file.write_all(b"{\"b\":2}\n").expect("the line is written");
    let result = follow(&root, 0, 4 << 20, &[(&path, &format!("8@{identity}"))]);
    assert_eq!((result.code, result.text()), (0, GROWN_LINE_RECORDS.to_string()));
}

#[test]
fn follow_refuses_an_identity_that_is_not_a_hex_volume_and_a_hex_file_id_and_one_on_a_window_with_exit_2() {
    let scratch = Scratch::new();
    let (root, path) = transcript(&scratch, b"{\"a\":1}\n");
    let too_long_volume = format!("8@{}:1", "1".repeat(17));
    let too_long_id = format!("8@1:{}", "1".repeat(33));
    for at in ["8@", "8@1", "8@1:", "8@:1", "8@zz:1", "8@1:2:3", "8@+1:2", "8@-1:2", "8@ 1:2", "@1:2", "tail:5@1:2", too_long_volume.as_str(), too_long_id.as_str()] {
        let result = follow(&root, 0, 4 << 20, &[(&path, at)]);
        assert_eq!((result.code, result.stdout.len()), (2, 0), "{at}");
    }
}

#[test]
fn follow_reports_a_transcript_replaced_by_a_file_of_the_same_length_as_reset() {
    let (_, _, result) = follow_while_the_file_changes(b"{\"a\":1}\n", |scratch, path| replace_by_rename(scratch, path, b"{\"b\":2}\n"));
    assert_eq!((result.code, result.text()), (0, "S\t0\t8\n".to_string()));
}

#[test]
fn follow_reports_a_transcript_rewritten_in_place_shorter_as_shrunk() {
    let (_, _, result) = follow_while_the_file_changes(b"{\"a\":1}\n{\"b\":2}\n", |_, path| {
        let mut file = fs::OpenOptions::new().write(true).open(path).expect("the transcript opens without truncating");
        file.write_all(b"{\"c\":3}\n").expect("the transcript is rewritten");
        file.set_len(8).expect("the transcript is cut after its first line");
    });
    assert_eq!((result.code, result.text()), (0, "S\t0\t8\n".to_string()));
}

#[test]
fn follow_delivers_a_line_appended_to_the_same_file_without_a_reset() {
    let (_, _, result) = follow_while_the_file_changes(b"{\"a\":1}\n", |_, path| {
        let mut file = fs::OpenOptions::new().append(true).open(path).expect("the transcript opens");
        file.write_all(b"{\"b\":2}\n").expect("the line is written");
    });
    assert_eq!((result.code, result.text()), (0, GROWN_LINE_RECORDS.to_string()));
}

#[test]
fn follow_exits_3_with_nothing_written_when_the_transcript_is_removed_while_it_waits() {
    let (_, _, result) = follow_while_the_file_changes(b"{\"a\":1}\n", |_, path| fs::remove_file(path).expect("the transcript is removed"));
    assert_eq!((result.code, result.stdout.len()), (3, 0));
}

#[test]
fn follow_stops_after_the_line_that_crosses_the_budget_and_marks_the_file_as_having_more() {
    let scratch = Scratch::new();
    let (root, path) = transcript(&scratch, b"{\"n\":1}\n{\"n\":2}\n{\"n\":3}\n");
    let text = follow(&root, 0, 9, &[(&path, "0")]).text();
    assert_eq!(text, "L\t0\t0\t8\t{\"n\":1}\nL\t0\t8\t16\t{\"n\":2}\nF\t0\t16\t24\t1\t0\n");
}

#[test]
fn follow_leaves_a_line_with_an_unterminated_string_as_it_is() {
    let scratch = Scratch::new();
    let line = format!("{{\"type\":\"api-request\",\"note\":\"{}", "x".repeat(65600));
    let (root, path) = transcript(&scratch, format!("{line}\n").as_bytes());
    let text = follow(&root, 0, 4 << 20, &[(&path, "0")]).text();
    assert!(text.contains(&line), "the open line is delivered unchanged");
}

// ---- hostile arguments, for every command that takes a path ----------------------------------------------------

fn hostile_paths(scratch: &Scratch, outside: &Scratch) -> Vec<(String, String)> {
    let root = scratch.text();
    let folder = scratch.path().join("-work");
    fs::create_dir_all(&folder).expect("the folder is created");
    fs::write(outside.path().join("secret.jsonl"), "{\"type\":\"user\",\"uuid\":\"secret\"}\n").expect("the outside file is written");
    let escape = outside.path().join("pwned");
    let link = folder.join(format!("{SESSION}.jsonl"));
    symlink(outside.path().join("secret.jsonl"), &link).expect("the symlink is created");
    let link_folder = scratch.path().join("-link");
    symlink(outside.path(), &link_folder).expect("the folder symlink is created");
    fs::copy(outside.path().join("secret.jsonl"), outside.path().join(format!("{SESSION}.jsonl"))).expect("the outside transcript is copied");
    vec![
        (root.clone(), native(&format!("{root}/-work/../x.jsonl"))),
        (root.clone(), native(&format!("{root}/-work/$(touch {}).jsonl", escape.display()))),
        (root.clone(), native(&format!("{root}/-work/{SESSION}\n.jsonl"))),
        (root.clone(), native(&format!("{root}/-work/{SESSION}.jsonl/../../../../etc/passwd"))),
        (root.clone(), link.to_string_lossy().into_owned()),
        (root.clone(), native(&format!("{root}/-link/{SESSION}.jsonl"))),
        (root.clone(), native(&format!("{root}/-work/{OTHER_SESSION}.txt"))),
        (root.clone(), "/etc/passwd".to_string()),
        (root.clone(), native(&format!("{root}/../etc/passwd"))),
        (native(&format!("{root}/-work/..")), native(&format!("{root}/-work/../-work/{SESSION}.jsonl"))),
        ("relative".to_string(), "relative/-work/x".to_string()),
    ]
}

#[test]
fn follow_usage_and_image_refuse_hostile_paths_with_a_failure_status_nothing_printed_and_no_command_run() {
    let scratch = Scratch::new();
    let outside = Scratch::new();
    for (root, path) in hostile_paths(&scratch, &outside) {
        let attempts = [
            vec!["follow", root.as_str(), "1", "1000", path.as_str(), "0"],
            vec!["usage", root.as_str(), path.as_str(), "0"],
            vec!["image", root.as_str(), path.as_str(), "0", "10"],
        ];
        for args in attempts {
            let result = run(&args);
            assert_ne!(result.code, 0, "{args:?} is refused");
            assert_eq!(result.stdout.len(), 0, "{args:?} printed something");
        }
    }
    assert!(!outside.path().join("pwned").exists(), "no command ran");
}

#[test]
fn arguments_that_are_not_numbers_or_positions_and_unknown_commands_exit_2_with_nothing_printed() {
    let scratch = Scratch::new();
    let (root, path) = transcript(&scratch, b"{\"a\":1}\n");
    let attempts: Vec<Vec<&str>> = vec![
        vec!["follow", &root, "x", "1000", &path, "0"],
        vec!["follow", &root, "1", "0", &path, "0"],
        vec!["follow", &root, "1", "1000", &path, "tail:x"],
        vec!["follow", &root, "1", "1000", &path, "before:5"],
        vec!["follow", &root, "1", "1000", &path, "-1"],
        vec!["follow", &root, "1", "1000", &path],
        vec!["follow", "relative/root", "1", "1000", &path, "0"],
        vec!["usage", &root, &path, "-1"],
        vec!["usage", &root, &path, "0", "bad key"],
        vec!["usage", &root, &path, "9999"],
        vec!["image", &root, &path, "5", "5"],
        vec!["image", &root, &path, "0", "9999"],
        vec!["image", &root, &path, "x", "9"],
        vec!["frobnicate", &root],
        vec![],
    ];
    for args in attempts {
        let result = run(&args);
        assert_eq!((result.code, result.stdout.len()), (2, 0), "{args:?}");
    }
}

// ---- image -----------------------------------------------------------------------------------------------------

#[test]
fn image_prints_the_bytes_of_a_range_and_at_most_one_chunk_of_a_longer_one() {
    let scratch = Scratch::new();
    let data = "iVBORw0KGgo".repeat(500_000);
    let line = format!("{{\"data\":\"{data}\"}}\n");
    let (root, path) = transcript(&scratch, line.as_bytes());
    let result = run(&["image", &root, &path, "9", "29"]);
    assert_eq!((result.code, result.text()), (0, "iVBORw0KGgoiVBORw0KG".to_string()));
    let long = run(&["image", &root, &path, "9", &(9 + data.len()).to_string()]);
    assert_eq!(long.code, 0);
    assert_eq!(long.stdout.len(), 4 << 20);
    assert_eq!(&long.stdout[..11], b"iVBORw0KGgo");
}

// ---- the wait step of follow -----------------------------------------------------------------------------------

/// Runs `follow` with the given options after the command word, over a transcript that grows by one whole line
/// `after_ms` after the call starts; returns how long the call took and what it printed.
fn follow_grown_after(options: &[&str], after_ms: u64) -> (std::time::Duration, String) {
    let scratch = Scratch::new();
    let (root, path) = transcript(&scratch, b"{\"a\":1}\n");
    let started = std::time::Instant::now();
    let mut args = vec!["follow"];
    args.extend_from_slice(options);
    args.extend_from_slice(&[root.as_str(), "5", "4194304", path.as_str(), "8"]);
    let child = spawn_follow(&args);
    std::thread::sleep(std::time::Duration::from_millis(after_ms));
    let mut file = fs::OpenOptions::new().append(true).open(&path).expect("the transcript opens");
    file.write_all(b"{\"b\":2}\n").expect("the line is written");
    let result = finish(child);
    (started.elapsed(), result.text())
}

const GROWN_LINE_RECORDS: &str = "L\t0\t8\t16\t{\"b\":2}\nF\t0\t16\t16\t0\t8\n";

// That the default tick is 20 ms is a unit test of the crate (`follow_looks_every_20_ms_when_no_tick_is_given…`): a
// wall-clock comparison of ticks stops telling them apart once starting the helper takes as long as the file's growth.

/// A tick of 200 ms answers no sooner than its first look after the growth, 200 ms in. That holds while starting the
/// helper takes under 50 ms: a slower start sees the grown file at the look before the wait and answers at once.
#[test]
fn follow_with_a_tick_of_200_ms_looks_every_200_ms() {
    let (elapsed, text) = follow_grown_after(&["--tick", "200"], 50);
    assert_eq!(text, GROWN_LINE_RECORDS);
    assert!(elapsed.as_millis() >= 190 && elapsed.as_millis() < 600, "answered after {elapsed:?}");
}

#[test]
fn serve_is_an_unknown_command_with_exit_2_and_nothing_written() {
    let scratch = Scratch::new();
    let (root, path) = transcript(&scratch, b"{\"a\":1}\n");
    let result = run(&["serve", "--tick", "20", &root, "4194304", &path, "0"]);
    assert_eq!((result.code, result.stdout.len()), (2, 0));
}

#[test]
fn follow_accepts_the_smallest_and_the_largest_tick_and_writes_what_it_wrote_without_one() {
    let scratch = Scratch::new();
    let (root, path) = transcript(&scratch, b"{\"a\":1}\n{\"b\":2}\n");
    let plain = follow(&root, 0, 4 << 20, &[(&path, "0")]);
    for tick in ["10", "1000", "200"] {
        let result = run(&["follow", "--tick", tick, &root, "0", "4194304", &path, "0"]);
        assert_eq!((result.code, result.stdout.as_slice()), (0, plain.stdout.as_slice()), "--tick {tick}");
    }
}

#[test]
fn follow_refuses_a_tick_that_is_not_a_whole_number_of_milliseconds_from_10_to_1000_with_nothing_written() {
    let scratch = Scratch::new();
    let (root, path) = transcript(&scratch, b"{\"a\":1}\n{\"b\":2}\n");
    let attempts: Vec<Vec<&str>> = vec![
        vec!["follow", "--tick", "9", &root, "0", "4194304", &path, "0"],
        vec!["follow", "--tick", "1001", &root, "0", "4194304", &path, "0"],
        vec!["follow", "--tick", "0", &root, "0", "4194304", &path, "0"],
        vec!["follow", "--tick", "-5", &root, "0", "4194304", &path, "0"],
        vec!["follow", "--tick", "20ms", &root, "0", "4194304", &path, "0"],
        vec!["follow", "--tick", "", &root, "0", "4194304", &path, "0"],
        vec!["follow", "--tick", "2.5", &root, "0", "4194304", &path, "0"],
        vec!["follow", "--tick"],
        vec!["follow", "--tick", &root, "0", "4194304", &path, "0"],
    ];
    for args in attempts {
        let result = run(&args);
        assert_eq!((result.code, result.stdout.len()), (2, 0), "{args:?}");
    }
}
