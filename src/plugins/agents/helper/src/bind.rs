//! `bind`: the session id and transcript of a Claude Code process, only when the facts agree. `sessions/<pid>.json` is
//! read by name (the folder is never listed: key files sit beside it), and its `procStart` must be how the system
//! says the process started, so a file that outlived its process cannot name a stranger's session. On Linux that is
//! field 22 of `/proc/<pid>/stat`; on macOS it is the text of `ps -o lstart=` (see `bind_macos`); on Windows it is the
//! process creation time as a `FILETIME` number (see `bind_windows`).
//!
//! The config folder is the caller's `ROOT`, or else the process's own: `CLAUDE_CONFIG_DIR` when its environment has
//! it, else `HOME` plus `/.claude`. Only those two variables (and on macOS `TZ`, `LC_ALL`, `LC_TIME` and `LANG`, which
//! the start text depends on) are read, only from a process of the helper's own user, and never printed. On Windows no
//! other process's environment is read: the folder is the helper's own `CLAUDE_CONFIG_DIR`, else `USERPROFILE` plus
//! `\.claude`. The transcript is `<root>/projects/<folder>/<id>.jsonl`, found by name in each project folder. When every
//! fact agrees and no project folder (or no `projects` folder) holds that file yet, the answer is
//! `no transcript yet <id>` instead.
//!
//! A process can show a background job instead of a session of its own: a Claude Code client parked on the job (its file
//! names a `parkedJobId`, and keeps the session it held before), or a `claude attach <job id>` process, which writes
//! no session file. The answer is then the session of the job's worker, never the client's own: the one process of the
//! helper's own user, taken from the process table, whose session file (read by name) has `kind` bg, that `jobId` and a
//! matching `procStart`. No worker, or more than one, is "can't tell". The table is read only when a process names a
//! job, and on Windows there is no scan, so such a process is "can't tell" there.

use crate::args::{self, is_uuid, number, plain_text};
use crate::failure::Failure;
use serde::Deserialize;
use serde_json::Value;
use std::fs;
use std::io::Write;
#[cfg(target_os = "linux")]
use std::io::Read;
#[cfg(target_os = "linux")]
use std::os::fd::AsRawFd;
#[cfg(target_os = "linux")]
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};

#[path = "bind_macos.rs"]
pub mod bind_macos;
#[path = "bind_windows.rs"]
pub mod bind_windows;

/// The largest process id asked about: Linux's `pid_max` is at most 4194304 and macOS's pids are smaller, and a
/// Windows one is a 32-bit number with no smaller limit.
#[cfg(not(windows))]
const LARGEST_PID: u64 = 4_194_304;
#[cfg(windows)]
const LARGEST_PID: u64 = u32::MAX as u64;
const LARGEST_SESSION_FILE: u64 = 1 << 20;
#[cfg(target_os = "linux")]
const LARGEST_ENVIRONMENT: u64 = 1 << 20;
#[cfg(target_os = "linux")]
const PROC_START_FIELD_AFTER_NAME: usize = 19;
const LARGEST_JOB_ID: usize = 64;
/// The most of a command line that is read: an `attach` command line is far shorter, and a longer one is no such command.
#[cfg(target_os = "linux")]
const LARGEST_COMMAND_LINE: u64 = 1 << 16;
const CANT_TELL: &str = "can't tell";
const NO_TRANSCRIPT_YET: &str = "no transcript yet";

/// Where the facts about a process are read from, and the user the helper runs as.
#[derive(Debug)]
pub struct Proc {
    #[cfg(target_os = "linux")]
    root: PathBuf,
    #[cfg(any(target_os = "linux", target_os = "macos"))]
    own_uid: u32,
    #[cfg(windows)]
    own_user: bind_windows::UserSid,
}

impl Proc {
    /// Where no system gives the facts about a process, there are none: `bind` then answers "can't tell".
    #[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
    pub fn system() -> Option<Self> {
        None
    }

    /// This machine's processes, asked through the Windows API, for the helper's own user; none when that user cannot
    /// be read.
    #[cfg(windows)]
    pub fn system() -> Option<Self> {
        Some(Self { own_user: bind_windows::own_user()? })
    }

    /// `/proc` of this machine, with the helper's own user read from `/proc/self`; none where `/proc` has no `self`.
    #[cfg(target_os = "linux")]
    pub fn system() -> Option<Self> {
        let own_uid = fs::metadata("/proc/self").ok()?.uid();
        Some(Self { root: PathBuf::from("/proc"), own_uid })
    }

    /// This machine's processes, asked through `ps` and `sysctl`, for the helper's own user.
    #[cfg(target_os = "macos")]
    pub fn system() -> Option<Self> {
        Some(Self { own_uid: bind_macos::own_uid() })
    }

    /// A folder laid out like `/proc`, for a user: how the tests stand in for another machine's processes.
    #[cfg(target_os = "linux")]
    pub fn at(root: impl Into<PathBuf>, own_uid: u32) -> Self {
        Self { root: root.into(), own_uid }
    }
}

/// The session a process is in and where its transcript is.
#[derive(Debug, PartialEq, Eq)]
pub struct Binding {
    pub session_id: String,
    pub transcript: PathBuf,
}

/// What `bind` tells of a process: its session and transcript, or its session when no transcript is written yet.
#[derive(Debug, PartialEq, Eq)]
pub enum Answer {
    Bound(Binding),
    NoTranscriptYet { session_id: String },
}

/// A background job's id as Claude Code names it: 1 to 64 ASCII letters, digits or dashes, so it cannot name a path.
fn job_id(text: &str) -> Option<String> {
    let plain = (1..=LARGEST_JOB_ID).contains(&text.len()) && text.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'-');
    plain.then(|| text.to_string())
}

/// A session file. `kind`, `jobId` and `parkedJobId` are read as any JSON value, so a file that holds one of another
/// type is still a session file, one that names no job.
#[derive(Deserialize)]
struct Session {
    pid: u64,
    #[serde(rename = "sessionId")]
    session_id: String,
    #[serde(rename = "procStart")]
    proc_start: Text,
    #[serde(default)]
    kind: Option<Value>,
    #[serde(default, rename = "jobId")]
    job_id: Option<Value>,
    #[serde(default, rename = "parkedJobId")]
    parked_job_id: Option<Value>,
}

impl Session {
    /// Whether the file is the one of a background worker running job `job`.
    fn is_worker_of(&self, job: &str) -> bool {
        self.kind.as_ref().and_then(Value::as_str) == Some("bg") && self.job_id.as_ref().and_then(Value::as_str) == Some(job)
    }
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
#[cfg(target_os = "linux")]
fn start_ticks(stat: &str) -> Option<&str> {
    stat.rsplit_once(") ")?.1.split(' ').nth(PROC_START_FIELD_AFTER_NAME)
}

/// `<root>/sessions/<pid>.json` read by name when the file is about `pid` and holds a UUID as its session id; its
/// `procStart` is not checked.
fn read_session(root: &Path, pid: u64) -> Option<Session> {
    let file = root.join("sessions").join(format!("{pid}.json"));
    if fs::metadata(&file).ok()?.len() > LARGEST_SESSION_FILE {
        return None;
    }
    let session: Session = serde_json::from_slice(&fs::read(&file).ok()?).ok()?;
    (session.pid == pid && is_uuid(&session.session_id)).then_some(session)
}

/// The session in `<root>/sessions/<pid>.json` when the file is about `pid`, its `procStart` is one `started_as`
/// accepts, and it holds a UUID.
fn session_in(root: &Path, pid: u64, started_as: impl Fn(&str) -> bool) -> Option<Session> {
    read_session(root, pid).filter(|session| started_as(&session.proc_start.text()))
}

/// Whether `<root>/sessions/<pid>.json` is there at all, whatever it holds.
fn has_session_file(root: &Path, pid: u64) -> bool {
    !matches!(fs::metadata(root.join("sessions").join(format!("{pid}.json"))), Err(error) if error.kind() == std::io::ErrorKind::NotFound)
}

/// A process's `/proc/<pid>` folder, opened once. Its files are read through that open folder (`/proc/self/fd/<n>`), so
/// the owner check and every read are about the one process: once it exits and its pid is given to another, the open
/// folder still names the first, whose files then fail to read.
#[cfg(target_os = "linux")]
struct Process {
    folder: fs::File,
}

#[cfg(target_os = "linux")]
impl Process {
    fn open(proc: &Proc, pid: u64) -> Option<Self> {
        Some(Self { folder: fs::File::open(proc.root.join(pid.to_string())).ok()? })
    }

    fn file(&self, name: &str) -> PathBuf {
        PathBuf::from(format!("/proc/self/fd/{}/{name}", self.folder.as_raw_fd()))
    }

    fn belongs_to(&self, uid: u32) -> bool {
        self.folder.metadata().is_ok_and(|metadata| metadata.uid() == uid)
    }
}

/// The start of a process's environment, at most `LARGEST_ENVIRONMENT` bytes and only whole entries, when the process
/// belongs to the helper's own user.
#[cfg(target_os = "linux")]
fn environment_of(process: &Process, own_uid: u32) -> Option<Vec<u8>> {
    if !process.belongs_to(own_uid) {
        return None;
    }
    let mut bytes = Vec::new();
    fs::File::open(process.file("environ")).ok()?.take(LARGEST_ENVIRONMENT).read_to_end(&mut bytes).ok()?;
    if bytes.len() as u64 == LARGEST_ENVIRONMENT {
        bytes.truncate(bytes.iter().rposition(|byte| *byte == 0).map_or(0, |last| last + 1));
    }
    Some(bytes)
}

/// A process's command line, whole, when the process belongs to the helper's own user; a longer one is none.
#[cfg(target_os = "linux")]
fn command_line_of(process: &Process, own_uid: u32) -> Option<Vec<u8>> {
    if !process.belongs_to(own_uid) {
        return None;
    }
    let mut bytes = Vec::new();
    fs::File::open(process.file("cmdline")).ok()?.take(LARGEST_COMMAND_LINE).read_to_end(&mut bytes).ok()?;
    (bytes.len() as u64 != LARGEST_COMMAND_LINE).then_some(bytes)
}

/// The job id of `<program> attach <job id>`, where the program is Claude Code (a path ending in `claude`): exactly
/// those three arguments, the id a plain one (see `job_id`).
#[cfg(any(target_os = "linux", target_os = "macos"))]
fn attached_job(arguments: &[&[u8]]) -> Option<String> {
    let [program, subcommand, id] = arguments else {
        return None;
    };
    let name = program.rsplit(|byte| *byte == b'/').next()?;
    if name != b"claude" || *subcommand != b"attach" {
        return None;
    }
    job_id(std::str::from_utf8(id).ok()?)
}

/// The job a process with no session file attaches to, from its command line.
#[cfg(target_os = "linux")]
fn attached_job_of(proc: &Proc, pid: u64) -> Option<String> {
    let bytes = command_line_of(&Process::open(proc, pid)?, proc.own_uid)?;
    let mut arguments: Vec<&[u8]> = bytes.split(|byte| *byte == 0).collect();
    if arguments.last().is_some_and(|last| last.is_empty()) {
        arguments.pop();
    }
    attached_job(&arguments)
}

#[cfg(target_os = "macos")]
fn attached_job_of(proc: &Proc, pid: u64) -> Option<String> {
    bind_macos::attached_job(proc.own_uid, pid)
}

/// Where no system gives a command line, no process is known to attach to a job.
#[cfg(not(any(target_os = "linux", target_os = "macos")))]
fn attached_job_of(_proc: &Proc, _pid: u64) -> Option<String> {
    None
}

/// The process table: the pids of the numbered folders of `/proc`. Their owner is not read here: `started_as_worker`
/// reads it, and the start, through each process's one open folder.
#[cfg(target_os = "linux")]
fn own_processes(proc: &Proc) -> Vec<u64> {
    let Ok(entries) = fs::read_dir(&proc.root) else {
        return Vec::new();
    };
    let named = entries.filter_map(|entry| entry.ok()?.file_name().into_string().ok());
    let pids = named.filter(|name| name.bytes().all(|byte| byte.is_ascii_digit())).filter_map(|name| name.parse::<u64>().ok());
    pids.filter(|pid| *pid != 0 && *pid <= LARGEST_PID).collect()
}

/// Whether `recorded` is how the system says process `pid` started, when the process belongs to the helper's own
/// user. The folder `/proc/<pid>` is opened once, and the owner and the `stat` are read through it.
#[cfg(target_os = "linux")]
fn started_as_worker(proc: &Proc, pid: u64, _root: &Path, recorded: &str) -> bool {
    let Some(process) = Process::open(proc, pid) else {
        return false;
    };
    process.belongs_to(proc.own_uid) && fs::read_to_string(process.file("stat")).ok().is_some_and(|stat| start_ticks(&stat) == Some(recorded))
}

/// Whether `recorded` is how the system says process `pid` started, when the process belongs to the helper's own
/// user (the owner and the start are checked by `start_and_root`).
#[cfg(not(target_os = "linux"))]
fn started_as_worker(proc: &Proc, pid: u64, root: &Path, recorded: &str) -> bool {
    start_and_root(proc, pid, Some(root)).is_some_and(|(started_as, _)| started_as(recorded))
}

#[cfg(target_os = "macos")]
fn own_processes(proc: &Proc) -> Vec<u64> {
    bind_macos::own_processes(proc.own_uid)
}

/// Where no system gives the process table, no worker is found, so a process that names a job is `can't tell`.
#[cfg(not(any(target_os = "linux", target_os = "macos")))]
fn own_processes(_proc: &Proc) -> Vec<u64> {
    Vec::new()
}

/// The value of the first variable called `name` in a NUL-separated environment.
fn variable<'a>(environment: &'a [u8], name: &str) -> Option<&'a str> {
    let value = environment.split(|byte| *byte == 0).find_map(|entry| entry.strip_prefix(name.as_bytes())?.strip_prefix(b"="))?;
    std::str::from_utf8(value).ok()
}

/// Claude Code's config folder as its environment names it: `CLAUDE_CONFIG_DIR` when set, else `.claude` under `HOME`.
/// A value that is not an absolute folder is refused later, by `args::root` on `<root>/projects`, before any file under
/// it is read.
#[cfg(any(target_os = "linux", target_os = "macos"))]
fn config_root(environment: &[u8]) -> Option<PathBuf> {
    match variable(environment, "CLAUDE_CONFIG_DIR") {
        Some(dir) => Some(PathBuf::from(dir)),
        None => variable(environment, "HOME").map(|home| Path::new(home).join(".claude")),
    }
}

/// Where a session's transcript is, when that is certain.
enum Transcript {
    /// The one `<id>.jsonl` there is.
    Found(PathBuf),
    /// No project folder holds an `<id>.jsonl` at all.
    Missing,
}

/// The one `<projects>/<folder>/<id>.jsonl` there is, read by name in each project folder. A symlink as the project
/// folder or as the transcript is never followed; two folders holding one are ambiguous. A symlink as `projects` or
/// among the project folders, a project folder that cannot be looked into, or a file of that name that is not an
/// acceptable transcript (a symlink, a folder, a path the checks refuse), may hide the transcript, so when none is
/// found the answer is not "missing": nothing is told.
fn transcript_of(projects: &Path, checked: &args::Root, session_id: &str) -> Option<Transcript> {
    let name = format!("{session_id}.jsonl");
    let mut found = None;
    let mut refused_one = fs::symlink_metadata(projects).is_ok_and(|metadata| metadata.is_symlink());
    for entry in fs::read_dir(projects).ok()? {
        match look_in(&entry.ok()?, &name, checked)? {
            Look::Nothing => {}
            Look::Refused => refused_one = true,
            Look::Transcript(path) => {
                if found.replace(path).is_some() {
                    return None;
                }
            }
        }
    }
    match found {
        Some(path) => Some(Transcript::Found(path)),
        None if refused_one => None,
        None => Some(Transcript::Missing),
    }
}

/// What one entry of `projects` shows of a transcript's file name.
enum Look {
    /// Not a project folder, or no file of that name in it.
    Nothing,
    /// Something that may hide the transcript and is not followed.
    Refused,
    /// An acceptable transcript.
    Transcript(PathBuf),
}

/// What `entry` shows of a file called `name`; none when the entry itself cannot be read.
fn look_in(entry: &fs::DirEntry, name: &str, checked: &args::Root) -> Option<Look> {
    let file_type = entry.file_type().ok()?;
    if file_type.is_symlink() {
        return Some(Look::Refused);
    }
    if !file_type.is_dir() {
        return Some(Look::Nothing);
    }
    Some(look_at(entry.path().join(name), checked))
}

/// What the file at `candidate` is: not there, a transcript the checks accept, or something else of that name.
fn look_at(candidate: PathBuf, checked: &args::Root) -> Look {
    match fs::symlink_metadata(&candidate) {
        Ok(metadata) if metadata.is_file() && candidate.to_str().is_some_and(|text| args::transcript(checked, text).is_ok()) => Look::Transcript(candidate),
        Ok(_) => Look::Refused,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Look::Nothing,
        Err(_) => Look::Refused,
    }
}

/// A test of a recorded `procStart` against when `pid` started, as the system writes it, and its config folder:
/// `root` when the caller knows it, else the one the process's own environment names.
#[cfg(target_os = "linux")]
fn start_and_root(proc: &Proc, pid: u64, root: Option<&Path>) -> Option<(impl Fn(&str) -> bool, PathBuf)> {
    let process = Process::open(proc, pid)?;
    let stat = fs::read_to_string(process.file("stat")).ok()?;
    let ticks = start_ticks(&stat)?.to_string();
    let root = match root {
        Some(root) => root.to_path_buf(),
        None => config_root(&environment_of(&process, proc.own_uid)?)?,
    };
    Some((move |recorded: &str| recorded == ticks, root))
}

#[cfg(target_os = "macos")]
fn start_and_root(proc: &Proc, pid: u64, root: Option<&Path>) -> Option<(impl Fn(&str) -> bool, PathBuf)> {
    bind_macos::start_and_root(proc.own_uid, pid, root)
}

#[cfg(windows)]
fn start_and_root(proc: &Proc, pid: u64, root: Option<&Path>) -> Option<(impl Fn(&str) -> bool, PathBuf)> {
    bind_windows::start_and_root(&proc.own_user, pid, root)
}

#[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
fn start_and_root(_proc: &Proc, _pid: u64, _root: Option<&Path>) -> Option<(impl Fn(&str) -> bool, PathBuf)> {
    None::<(fn(&str) -> bool, PathBuf)>
}

/// What a process shows of the session it is in.
enum Shown {
    /// Its own session, as its file names it.
    Own(String),
    /// A background job: the session is the one of the job's worker.
    Job(String),
}

/// What `pid` shows: with a session file, the `parkedJobId` it names (a client parked on a background job), else its
/// own session; with no session file, the job in its `claude attach <job id>` command line. A `parkedJobId` that is
/// no plain job id shows nothing, never the client's own session.
fn shown(proc: &Proc, pid: u64, root: &Path, started_as: impl Fn(&str) -> bool) -> Option<Shown> {
    if !has_session_file(root, pid) {
        return attached_job_of(proc, pid).map(Shown::Job);
    }
    let session = session_in(root, pid, started_as)?;
    match session.parked_job_id {
        None => Some(Shown::Own(session.session_id)),
        Some(parked) => job_id(parked.as_str()?).map(Shown::Job),
    }
}

/// The session of the one worker of `job` among the processes of the helper's own user: a process whose session file
/// (read by name, never listed) is `kind` bg with that `jobId`, and whose `procStart` is how the system says it
/// started. None when there is no such worker or more than one.
fn worker_session(proc: &Proc, root: &Path, job: &str) -> Option<String> {
    let mut found = None;
    for candidate in own_processes(proc) {
        let Some(session) = read_session(root, candidate).filter(|session| session.is_worker_of(job)) else {
            continue;
        };
        if started_as_worker(proc, candidate, root, &session.proc_start.text()) && found.replace(session.session_id).is_some() {
            return None;
        }
    }
    found
}

/// The session and transcript of `pid`, or none when any fact is missing, disagrees or is ambiguous. When every fact
/// agrees and the session has no transcript yet, the session alone; that includes a config folder with no `projects`
/// folder at all, which a fresh one does not have before its first transcript. Any other failure on `projects` is none.
/// `root` is the config folder when the caller knows it, else it comes from the process's environment.
pub fn bind(proc: &Proc, pid: u64, root: Option<&Path>) -> Option<Answer> {
    let (started_as, root) = start_and_root(proc, pid, root)?;
    let projects = root.join("projects");
    let text = projects.to_str()?;
    plain_text(text, "root").ok()?;
    if !projects.is_absolute() {
        return None;
    }
    let projects_exist = match fs::symlink_metadata(&projects) {
        Ok(_) => true,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => false,
        Err(_) => return None,
    };
    let session_id = match shown(proc, pid, &root, started_as)? {
        Shown::Own(session_id) => session_id,
        Shown::Job(job) => worker_session(proc, &root, &job)?,
    };
    if !projects_exist {
        return Some(Answer::NoTranscriptYet { session_id });
    }
    let checked = args::root(text).ok()?;
    Some(match transcript_of(&projects, &checked, &session_id)? {
        Transcript::Found(transcript) => Answer::Bound(Binding { session_id, transcript }),
        Transcript::Missing => Answer::NoTranscriptYet { session_id },
    })
}

/// Prints the session id and transcript path of `pid`, or `no transcript yet <session id>`, or "can't tell".
pub fn run(pid: &str, root: Option<&str>, out: &mut impl Write) -> Result<(), Failure> {
    let pid = number(pid, "pid")?;
    if pid == 0 || pid > LARGEST_PID {
        return Err(Failure::refused(format!("pid refused: {pid}")));
    }
    if let Some(root) = root {
        plain_text(root, "root")?;
        if !Path::new(root).is_absolute() {
            return Err(Failure::refused(format!("root is not absolute: {root}")));
        }
    }
    let answer = Proc::system().and_then(|proc| bind(&proc, pid, root.map(Path::new)));
    match answer {
        Some(Answer::Bound(found)) => writeln!(out, "{}\n{}", found.session_id, found.transcript.display())?,
        Some(Answer::NoTranscriptYet { session_id }) => writeln!(out, "{NO_TRANSCRIPT_YET} {session_id}")?,
        None => writeln!(out, "{CANT_TELL}")?,
    }
    Ok(())
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU32, Ordering};

    const SESSION: &str = "11111111-2222-4333-8444-555555555555";
    const PID: u64 = 4242;
    const START: &str = "987654";

    struct Scratch(PathBuf);

    impl Scratch {
        fn new() -> Self {
            static NEXT: AtomicU32 = AtomicU32::new(0);
            let path = std::env::temp_dir().join(format!("reader-helper-bind-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::SeqCst)));
            fs::create_dir_all(&path).expect("the scratch folder is created");
            Self(path)
        }
        fn child(&self, name: &str) -> PathBuf {
            self.0.join(name)
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    /// A stand-in `/proc` holding process `PID`, whose environment is `environment` as NUL-separated bytes. The files
    /// belong to the user running the test, whose number the helper is told, so a test asks as another user by passing
    /// another number.
    fn stand_in_proc(scratch: &Scratch, environment: &[u8]) -> PathBuf {
        let folder = scratch.child("proc").join(PID.to_string());
        fs::create_dir_all(&folder).expect("the process folder is created");
        let between = " 0".repeat(PROC_START_FIELD_AFTER_NAME - 1);
        fs::write(folder.join("stat"), format!("{PID} (claude code) S{between} {START} 1")).expect("the stat file is written");
        fs::write(folder.join("environ"), environment).expect("the environment is written");
        scratch.child("proc")
    }

    /// A config folder holding the session file of `PID` and an empty transcript in `-work`.
    fn config_folder(scratch: &Scratch, name: &str) -> PathBuf {
        let root = scratch.child(name);
        fs::create_dir_all(root.join("sessions")).expect("the sessions folder is created");
        let json = format!("{{\"pid\":{PID},\"sessionId\":\"{SESSION}\",\"procStart\":\"{START}\"}}");
        fs::write(root.join("sessions").join(format!("{PID}.json")), json).expect("the session file is written");
        fs::create_dir_all(root.join("projects/-work")).expect("the project folder is created");
        fs::write(root.join(format!("projects/-work/{SESSION}.jsonl")), "{}\n").expect("the transcript is written");
        root
    }

    fn transcript_of(root: &Path) -> PathBuf {
        root.join(format!("projects/-work/{SESSION}.jsonl"))
    }

    fn environ(entries: &[(&str, &str)]) -> Vec<u8> {
        entries.iter().flat_map(|(key, value)| format!("{key}={value}\0").into_bytes()).collect()
    }

    fn bound(root: &Path) -> Option<Answer> {
        Some(Answer::Bound(Binding { session_id: SESSION.to_string(), transcript: transcript_of(root) }))
    }

    #[test]
    fn a_session_with_no_transcript_is_told_only_to_the_helpers_own_user() {
        let scratch = Scratch::new();
        let root = config_folder(&scratch, "config");
        fs::remove_file(transcript_of(&root)).expect("the transcript is removed");
        let environment = environ(&[("CLAUDE_CONFIG_DIR", root.to_str().unwrap_or_default())]);
        let owner = fs::metadata(stand_in_proc(&scratch, &environment)).expect("the stand-in exists").uid();
        assert_eq!(bind(&Proc::at(scratch.child("proc"), owner + 1), PID, None), None);
        assert_eq!(bind(&Proc::at(scratch.child("proc"), owner), PID, None), Some(Answer::NoTranscriptYet { session_id: SESSION.to_string() }));
    }

    #[test]
    fn a_transcript_that_is_a_folder_is_not_a_missing_one() {
        let scratch = Scratch::new();
        let root = config_folder(&scratch, "config");
        fs::remove_file(transcript_of(&root)).expect("the transcript is removed");
        fs::create_dir(transcript_of(&root)).expect("a folder of the transcript's name is created");
        let proc = stand_in_proc(&scratch, b"");
        let owner = fs::metadata(&proc).expect("the stand-in exists").uid();
        assert_eq!(bind(&Proc::at(proc, owner), PID, Some(&root)), None);
    }

    #[test]
    fn a_process_of_the_helpers_own_user_is_bound_through_its_claude_config_dir() {
        let scratch = Scratch::new();
        let root = config_folder(&scratch, "config");
        let proc = Proc::at(stand_in_proc(&scratch, &environ(&[("A", "1"), ("CLAUDE_CONFIG_DIR", root.to_str().unwrap_or_default())])), fs::metadata(scratch.child("proc")).expect("the stand-in exists").uid());
        assert_eq!(bind(&proc, PID, None), bound(&root));
    }

    #[test]
    fn a_process_of_another_user_is_not_asked_for_its_environment() {
        let scratch = Scratch::new();
        let root = config_folder(&scratch, "config");
        let environment = environ(&[("CLAUDE_CONFIG_DIR", root.to_str().unwrap_or_default())]);
        let owner = fs::metadata(stand_in_proc(&scratch, &environment)).expect("the stand-in exists").uid();
        let proc = Proc::at(scratch.child("proc"), owner + 1);
        assert_eq!(bind(&proc, PID, None), None);
        assert_eq!(bind(&Proc::at(scratch.child("proc"), owner), PID, None), bound(&root), "the same process is bound for its own user");
    }

    #[test]
    fn an_environment_that_cannot_be_read_gives_no_root() {
        let scratch = Scratch::new();
        config_folder(&scratch, "config");
        let owner = fs::metadata(stand_in_proc(&scratch, b"")).expect("the stand-in exists").uid();
        fs::remove_file(scratch.child("proc").join(PID.to_string()).join("environ")).expect("the environment is removed");
        assert_eq!(bind(&Proc::at(scratch.child("proc"), owner), PID, None), None);
    }

    #[test]
    fn only_the_first_one_mebibyte_of_the_environment_is_read_and_an_entry_the_cap_cuts_is_dropped() {
        let scratch = Scratch::new();
        let home = scratch.child("home");
        let root = config_folder(&scratch, "home/.claude");
        let elsewhere = config_folder(&scratch, "elsewhere");
        // The cap falls three bytes into the value of CLAUDE_CONFIG_DIR ("/tm", itself an absolute path), straight after
        // HOME, so a cut entry that were kept would name another folder and one cut short of its own NUL would spoil HOME.
        let home_entry = environ(&[("HOME", home.to_str().unwrap_or_default())]);
        let kept_of_the_cut_entry = "CLAUDE_CONFIG_DIR=".len() + 3;
        let padding = usize::try_from(LARGEST_ENVIRONMENT).unwrap_or(usize::MAX) - home_entry.len() - kept_of_the_cut_entry - "A=".len() - 1;
        let mut entries = environ(&[("A", &"x".repeat(padding))]);
        entries.extend(home_entry);
        entries.extend(environ(&[("CLAUDE_CONFIG_DIR", elsewhere.to_str().unwrap_or_default())]));
        let owner = fs::metadata(stand_in_proc(&scratch, &entries)).expect("the stand-in exists").uid();
        assert_eq!(bind(&Proc::at(scratch.child("proc"), owner), PID, None), bound(&root));
    }

    #[test]
    fn the_variable_that_lies_wholly_within_the_cap_is_read() {
        let scratch = Scratch::new();
        let home = scratch.child("home");
        let root = config_folder(&scratch, "home/.claude");
        let mut entries = environ(&[("A", &"x".repeat(1000))]);
        entries.extend(environ(&[("HOME", home.to_str().unwrap_or_default())]));
        let owner = fs::metadata(stand_in_proc(&scratch, &entries)).expect("the stand-in exists").uid();
        assert_eq!(bind(&Proc::at(scratch.child("proc"), owner), PID, None), bound(&root));
    }

    #[test]
    fn a_relative_claude_config_dir_or_home_gives_no_root() {
        let scratch = Scratch::new();
        config_folder(&scratch, "config");
        for entries in [environ(&[("CLAUDE_CONFIG_DIR", "config")]), environ(&[("HOME", "home")]), environ(&[("CLAUDE_CONFIG_DIR", "")])] {
            let owner = fs::metadata(stand_in_proc(&scratch, &entries)).expect("the stand-in exists").uid();
            assert_eq!(bind(&Proc::at(scratch.child("proc"), owner), PID, None), None, "environment {:?}", String::from_utf8_lossy(&entries));
        }
    }

    #[test]
    fn a_start_time_one_tick_off_gives_no_binding() {
        let scratch = Scratch::new();
        let root = config_folder(&scratch, "config");
        let proc = stand_in_proc(&scratch, b"");
        let owner = fs::metadata(&proc).expect("the stand-in exists").uid();
        let stat = proc.join(PID.to_string()).join("stat");
        assert_eq!(bind(&Proc::at(&proc, owner), PID, Some(&root)), bound(&root), "the start time as the kernel reports it binds");
        let later = fs::read_to_string(&stat).expect("the stat file is read").replace(START, "987655");
        fs::write(&stat, later).expect("the stat file is written");
        assert_eq!(bind(&Proc::at(proc, owner), PID, Some(&root)), None);
    }

    const WORKER: u64 = 5151;
    const WORKER_SESSION: &str = "b85ff1ae-3585-479e-81b2-afbd2b84182a";
    const WORKER_START: &str = "5555";
    const JOB: &str = "b85ff1ae";
    const ATTACHED: u64 = 7000;

    /// A process folder in the stand-in `/proc` for `pid`, started at `start`, run as `arguments`, with no environment.
    fn add_process(scratch: &Scratch, pid: u64, start: &str, arguments: &[&str]) {
        let folder = scratch.child("proc").join(pid.to_string());
        fs::create_dir_all(&folder).expect("the process folder is created");
        let between = " 0".repeat(PROC_START_FIELD_AFTER_NAME - 1);
        fs::write(folder.join("stat"), format!("{pid} (claude) S{between} {start} 1")).expect("the stat file is written");
        fs::write(folder.join("environ"), b"").expect("the environment is written");
        let command_line: Vec<u8> = arguments.iter().flat_map(|argument| format!("{argument}\0").into_bytes()).collect();
        fs::write(folder.join("cmdline"), command_line).expect("the command line is written");
    }

    /// `sessions/<pid>.json` in `root`; `extra` is empty or starts with a comma and holds more fields.
    fn write_session(root: &Path, pid: u64, session: &str, start: &str, extra: &str) {
        fs::create_dir_all(root.join("sessions")).expect("the sessions folder is created");
        let json = format!("{{\"pid\":{pid},\"sessionId\":\"{session}\",\"procStart\":\"{start}\"{extra}}}");
        fs::write(root.join("sessions").join(format!("{pid}.json")), json).expect("the session file is written");
    }

    /// The worker of `JOB`: its process, its session file and the transcript of its session, unless `kind` or `job` says otherwise.
    fn add_worker(scratch: &Scratch, root: &Path, pid: u64, session: &str, kind: &str, job: &str) {
        add_process(scratch, pid, WORKER_START, &["claude", "worker"]);
        write_session(root, pid, session, WORKER_START, &format!(",\"kind\":\"{kind}\",\"jobId\":\"{job}\""));
        fs::write(root.join(format!("projects/-work/{session}.jsonl")), "{}\n").expect("the worker's transcript is written");
    }

    /// A config folder whose client of `PID` is parked on `JOB`, in a stand-in `/proc` that holds the client and also
    /// entries which are no process, and the helper's own user.
    fn parked_client(scratch: &Scratch) -> (PathBuf, u32) {
        let root = config_folder(scratch, "config");
        write_session(&root, PID, SESSION, START, &format!(",\"kind\":\"interactive\",\"parkedJobId\":\"{JOB}\""));
        add_process(scratch, PID, START, &["claude"]);
        fs::create_dir_all(scratch.child("proc/self")).expect("an entry that is no process is created");
        fs::write(scratch.child("proc/version"), "Linux").expect("a file that is no process is written");
        (root, fs::metadata(scratch.child("proc")).expect("the stand-in exists").uid())
    }

    fn worker_bound(root: &Path) -> Option<Answer> {
        Some(Answer::Bound(Binding { session_id: WORKER_SESSION.to_string(), transcript: root.join(format!("projects/-work/{WORKER_SESSION}.jsonl")) }))
    }

    #[test]
    fn a_client_that_names_no_parked_job_is_bound_to_its_own_session_whatever_else_its_file_holds() {
        let scratch = Scratch::new();
        let root = config_folder(&scratch, "config");
        write_session(&root, PID, SESSION, START, ",\"kind\":\"interactive\",\"jobId\":[1],\"parkedJobId\":null");
        add_process(&scratch, PID, START, &["claude"]);
        add_worker(&scratch, &root, WORKER, WORKER_SESSION, "bg", JOB);
        let owner = fs::metadata(scratch.child("proc")).expect("the stand-in exists").uid();
        assert_eq!(bind(&Proc::at(scratch.child("proc"), owner), PID, Some(&root)), bound(&root));
        write_session(&root, PID, SESSION, START, ",\"kind\":5");
        assert_eq!(bind(&Proc::at(scratch.child("proc"), owner), PID, Some(&root)), bound(&root));
    }

    #[test]
    fn a_client_parked_on_a_job_is_bound_to_the_session_and_transcript_of_the_jobs_worker() {
        let scratch = Scratch::new();
        let (root, owner) = parked_client(&scratch);
        add_worker(&scratch, &root, WORKER, WORKER_SESSION, "bg", JOB);
        assert_eq!(bind(&Proc::at(scratch.child("proc"), owner), PID, Some(&root)), worker_bound(&root));
    }

    #[test]
    fn a_client_parked_on_a_job_whose_worker_has_no_transcript_yet_is_told_the_workers_session() {
        let scratch = Scratch::new();
        let (root, owner) = parked_client(&scratch);
        add_worker(&scratch, &root, WORKER, WORKER_SESSION, "bg", JOB);
        fs::remove_file(root.join(format!("projects/-work/{WORKER_SESSION}.jsonl"))).expect("the transcript is removed");
        assert_eq!(bind(&Proc::at(scratch.child("proc"), owner), PID, Some(&root)), Some(Answer::NoTranscriptYet { session_id: WORKER_SESSION.to_string() }));
    }

    #[test]
    fn a_parked_client_is_bound_through_the_config_folder_of_its_own_environment() {
        let scratch = Scratch::new();
        let (root, owner) = parked_client(&scratch);
        add_worker(&scratch, &root, WORKER, WORKER_SESSION, "bg", JOB);
        fs::write(scratch.child("proc").join(PID.to_string()).join("environ"), environ(&[("CLAUDE_CONFIG_DIR", root.to_str().unwrap_or_default())])).expect("the environment is written");
        assert_eq!(bind(&Proc::at(scratch.child("proc"), owner), PID, None), worker_bound(&root));
    }

    #[test]
    fn a_process_with_no_session_file_running_claude_attach_is_bound_to_the_session_of_the_jobs_worker() {
        for program in ["claude", "/usr/local/bin/claude"] {
            let scratch = Scratch::new();
            let root = config_folder(&scratch, "config");
            add_worker(&scratch, &root, WORKER, WORKER_SESSION, "bg", JOB);
            add_process(&scratch, ATTACHED, "7777", &[program, "attach", JOB]);
            let owner = fs::metadata(scratch.child("proc")).expect("the stand-in exists").uid();
            assert_eq!(bind(&Proc::at(scratch.child("proc"), owner), ATTACHED, Some(&root)), worker_bound(&root), "program {program}");
        }
    }

    #[test]
    fn a_command_line_that_is_not_claude_attach_with_one_plain_job_id_names_no_job() {
        let too_long = "a".repeat(65);
        let cases: [&[&str]; 9] = [
            &["vim", "attach", JOB],
            &["claude", "attach"],
            &["claude", "attach", "a/b"],
            &["claude", "attach", &too_long],
            &["claude", "attach", ""],
            &["claude", "attach", JOB, "more"],
            &["claude", "resume", JOB],
            &["claude-helper", "attach", JOB],
            &[],
        ];
        for arguments in cases {
            let scratch = Scratch::new();
            let root = config_folder(&scratch, "config");
            add_worker(&scratch, &root, WORKER, WORKER_SESSION, "bg", JOB);
            add_process(&scratch, ATTACHED, "7777", arguments);
            let owner = fs::metadata(scratch.child("proc")).expect("the stand-in exists").uid();
            assert_eq!(bind(&Proc::at(scratch.child("proc"), owner), ATTACHED, Some(&root)), None, "arguments {arguments:?}");
        }
    }

    #[test]
    fn the_command_line_of_a_process_of_another_user_names_no_job() {
        let scratch = Scratch::new();
        let root = config_folder(&scratch, "config");
        add_worker(&scratch, &root, WORKER, WORKER_SESSION, "bg", JOB);
        add_process(&scratch, ATTACHED, "7777", &["claude", "attach", JOB]);
        let owner = fs::metadata(scratch.child("proc")).expect("the stand-in exists").uid();
        let proc = Proc::at(scratch.child("proc"), owner);
        let attached = Process::open(&proc, ATTACHED).expect("the attached process folder opens");
        assert_eq!(command_line_of(&attached, owner + 1), None, "a process that is not the asked user's has its command line left unread");
        assert_eq!(command_line_of(&attached, owner), Some(b"claude\0attach\0b85ff1ae\0".to_vec()), "the same process's command line is read for its own user");
        assert_eq!(bind(&Proc::at(scratch.child("proc"), owner + 1), ATTACHED, Some(&root)), None);
        assert_eq!(bind(&proc, ATTACHED, Some(&root)), worker_bound(&root), "the same process is bound for its own user");
    }

    #[test]
    fn a_process_that_has_a_session_file_is_not_read_for_an_attach_command() {
        let scratch = Scratch::new();
        let root = config_folder(&scratch, "config");
        add_worker(&scratch, &root, WORKER, WORKER_SESSION, "bg", JOB);
        add_process(&scratch, PID, START, &["claude", "attach", JOB]);
        let owner = fs::metadata(scratch.child("proc")).expect("the stand-in exists").uid();
        assert_eq!(bind(&Proc::at(scratch.child("proc"), owner), PID, Some(&root)), bound(&root));
    }

    #[test]
    fn a_job_id_is_one_to_sixty_four_ascii_letters_digits_or_dashes() {
        let longest = "a".repeat(64);
        for accepted in ["b85ff1ae", "A-9", "-", "0", longest.as_str()] {
            assert_eq!(job_id(accepted), Some(accepted.to_string()), "id {accepted:?}");
        }
        let too_long = "a".repeat(65);
        for refused in ["", "a/b", "a b", "a_b", "a.b", "..", "é", "a\n", too_long.as_str()] {
            assert_eq!(job_id(refused), None, "id {refused:?}");
        }
    }

    #[test]
    fn a_parked_job_id_that_is_not_a_plain_id_gives_no_answer_and_never_the_clients_session() {
        for parked in ["\"\"", "\"a/b\"", "\"..\"", "5", "[\"b85ff1ae\"]", "{}", "false"] {
            let scratch = Scratch::new();
            let (root, owner) = parked_client(&scratch);
            add_worker(&scratch, &root, WORKER, WORKER_SESSION, "bg", JOB);
            write_session(&root, PID, SESSION, START, &format!(",\"kind\":\"interactive\",\"parkedJobId\":{parked}"));
            assert_eq!(bind(&Proc::at(scratch.child("proc"), owner), PID, Some(&root)), None, "parkedJobId {parked}");
        }
    }

    #[test]
    fn a_job_with_no_worker_gives_no_answer_and_never_the_clients_session() {
        let scratch = Scratch::new();
        let (root, owner) = parked_client(&scratch);
        assert_eq!(bind(&Proc::at(scratch.child("proc"), owner), PID, Some(&root)), None);
        add_worker(&scratch, &root, WORKER, WORKER_SESSION, "bg", JOB);
        assert_eq!(bind(&Proc::at(scratch.child("proc"), owner), PID, Some(&root)), worker_bound(&root), "with the worker there, the same client is bound");
    }

    #[test]
    fn two_workers_of_one_job_give_no_answer() {
        let scratch = Scratch::new();
        let (root, owner) = parked_client(&scratch);
        add_worker(&scratch, &root, WORKER, WORKER_SESSION, "bg", JOB);
        add_worker(&scratch, &root, WORKER + 1, "22222222-2222-4222-8222-222222222222", "bg", JOB);
        assert_eq!(bind(&Proc::at(scratch.child("proc"), owner), PID, Some(&root)), None);
    }

    /// Adds to a config folder and its stand-in `/proc` a process that is not the worker of `JOB`.
    type AddCandidate = fn(&Scratch, &Path);

    #[test]
    fn a_candidate_that_is_not_the_jobs_worker_is_not_counted() {
        // Each way a candidate fails to be the worker: another job, a client's kind, a start that does not match.
        let ways: [(&str, AddCandidate); 3] = [
            ("another job", |scratch, root| add_worker(scratch, root, WORKER + 1, "22222222-2222-4222-8222-222222222222", "bg", "ffff0000")),
            ("kind interactive", |scratch, root| add_worker(scratch, root, WORKER + 1, "22222222-2222-4222-8222-222222222222", "interactive", JOB)),
            ("a start that does not match", |scratch, root| {
                add_worker(scratch, root, WORKER + 1, "22222222-2222-4222-8222-222222222222", "bg", JOB);
                write_session(root, WORKER + 1, "22222222-2222-4222-8222-222222222222", "1", ",\"kind\":\"bg\",\"jobId\":\"b85ff1ae\"");
            }),
        ];
        for (way, add_candidate) in ways {
            let scratch = Scratch::new();
            let (root, owner) = parked_client(&scratch);
            add_candidate(&scratch, &root);
            assert_eq!(bind(&Proc::at(scratch.child("proc"), owner), PID, Some(&root)), None, "only a candidate with {way}");
            add_worker(&scratch, &root, WORKER, WORKER_SESSION, "bg", JOB);
            assert_eq!(bind(&Proc::at(scratch.child("proc"), owner), PID, Some(&root)), worker_bound(&root), "a candidate with {way} beside the worker");
        }
    }

    #[test]
    fn a_worker_of_another_user_is_not_counted() {
        let scratch = Scratch::new();
        let (root, owner) = parked_client(&scratch);
        add_worker(&scratch, &root, WORKER, WORKER_SESSION, "bg", JOB);
        assert_eq!(bind(&Proc::at(scratch.child("proc"), owner + 1), PID, Some(&root)), None);
        assert_eq!(bind(&Proc::at(scratch.child("proc"), owner), PID, Some(&root)), worker_bound(&root), "the same worker counts for its own user");
    }

    #[test]
    fn a_worker_whose_file_names_another_pid_is_not_counted() {
        let scratch = Scratch::new();
        let (root, owner) = parked_client(&scratch);
        add_worker(&scratch, &root, WORKER, WORKER_SESSION, "bg", JOB);
        fs::write(root.join("sessions").join(format!("{WORKER}.json")), format!("{{\"pid\":{PID},\"sessionId\":\"{WORKER_SESSION}\",\"procStart\":\"{WORKER_START}\",\"kind\":\"bg\",\"jobId\":\"{JOB}\"}}")).expect("the file is written");
        assert_eq!(bind(&Proc::at(scratch.child("proc"), owner), PID, Some(&root)), None);
    }
}
