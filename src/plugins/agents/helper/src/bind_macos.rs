//! The macOS side of `bind`. There is no `/proc`, so the facts come from two places, both open to a process of the
//! helper's own user:
//!
//! - `ps -o uid=,lstart=`: the owner and the start of the process as text, which is what Claude Code records in
//!   `procStart`. Which locale and time zone Claude Code's own `ps` runs in is not known, so a `procStart` is accepted
//!   when it matches, word by word, the text `ps` gives under any one of three settings, tried in this order (see
//!   `ps_environments`): `LC_ALL=C` and `TZ=UTC`; `LC_ALL=C` and the process's own `TZ`; the process's own `LC_ALL`,
//!   `LC_TIME`, `LANG` and `TZ`. `ps` runs by absolute path with an argument array and an environment of only those
//!   variables, so one the process does not have is absent, never inherited from the helper.
//! - `sysctl` `KERN_PROCARGS2`: the process's arguments and environment, of which only `CLAUDE_CONFIG_DIR`, `HOME`,
//!   `TZ`, `LC_ALL`, `LC_TIME` and `LANG` are kept, never printed; the arguments are read only to find
//!   `<program> attach <job id>`, for a process with no session file.
//! - `ps -A -o pid=,uid=`: the process table, whose lines of the helper's own user are the candidates for a background
//!   job's worker.
//!
//! The parsers are plain functions of bytes and text, so they are tested on every system.

use super::variable;
#[cfg(target_os = "macos")]
use super::config_root;
#[cfg(target_os = "macos")]
use std::path::{Path, PathBuf};

const WANTED: [&[u8]; 6] = [b"CLAUDE_CONFIG_DIR=", b"HOME=", b"TZ=", b"LC_ALL=", b"LC_TIME=", b"LANG="];
/// How much of the environment is read, as on Linux: the first 1 MiB, an entry the cap cuts being dropped.
const LARGEST_ENVIRONMENT: usize = 1 << 20;

/// `argc` and what follows the executable path and its NUL padding in a `KERN_PROCARGS2` buffer: the arguments, then the
/// environment. The buffer is `argc` as a native `i32`, the executable path, NUL padding, `argc` NUL-terminated
/// arguments, then the environment entries.
fn argument_count_and_strings(buffer: &[u8]) -> Option<(usize, &[u8])> {
    let (argc, rest) = buffer.split_first_chunk::<4>()?;
    let argc = usize::try_from(i32::from_ne_bytes(*argc)).ok()?;
    let after_path = &rest[rest.iter().position(|byte| *byte == 0)?..];
    Some((argc, &after_path[after_path.iter().position(|byte| *byte != 0)?..]))
}

/// What follows the argument strings in a `KERN_PROCARGS2` buffer: the environment.
fn environment_part(buffer: &[u8]) -> Option<&[u8]> {
    let (argc, mut strings) = argument_count_and_strings(buffer)?;
    for _ in 0..argc {
        strings = &strings[strings.iter().position(|byte| *byte == 0)? + 1..];
    }
    Some(strings)
}

/// The `argc` argument strings of a `KERN_PROCARGS2` buffer, without their NULs and never the environment; none when
/// the buffer is not laid out as the kernel lays it out. The same known limit as `wanted_entries` holds for an empty
/// `argv[0]`.
pub fn argument_strings(buffer: &[u8]) -> Option<Vec<&[u8]>> {
    let (argc, mut strings) = argument_count_and_strings(buffer)?;
    let mut arguments = Vec::new();
    for _ in 0..argc {
        let end = strings.iter().position(|byte| *byte == 0)?;
        arguments.push(&strings[..end]);
        strings = &strings[end + 1..];
    }
    Some(arguments)
}

/// The pids of the processes of `own_uid` in the text of `ps -A -o pid=,uid=`: one process per line, a line that is
/// not two whole numbers, or that names pid 0 or a pid above the largest asked about, is skipped.
pub fn parse_process_list(text: &str, own_uid: u32) -> Vec<u64> {
    let read = |line: &str| {
        let mut words = line.split_whitespace();
        let pid: u64 = words.next()?.parse().ok()?;
        let uid: u32 = words.next()?.parse().ok()?;
        (words.next().is_none() && uid == own_uid && pid != 0 && pid <= super::LARGEST_PID).then_some(pid)
    };
    text.lines().filter_map(read).collect()
}

/// The `CLAUDE_CONFIG_DIR`, `HOME`, `TZ`, `LC_ALL`, `LC_TIME` and `LANG` entries of the first 1 MiB of the
/// environment in a `KERN_PROCARGS2` buffer, as NUL-terminated `KEY=value` entries in their order, and nothing else. A
/// buffer that is not laid out as the kernel lays it out gives none, and an entry the buffer or the cap ends in the
/// middle of is dropped.
///
/// Known limit, which fails safe: the padding after the executable path and an empty first argument look alike, so a
/// process whose `argv[0]` is empty has its arguments counted from the second one and loses its first environment
/// entry. Claude Code's `argv[0]` is never empty.
pub fn wanted_entries(buffer: &[u8]) -> Vec<u8> {
    let environment = environment_part(buffer).unwrap_or_default();
    let mut entries = environment[..environment.len().min(LARGEST_ENVIRONMENT)].split(|byte| *byte == 0);
    entries.next_back();
    let mut kept = Vec::new();
    for entry in entries.filter(|entry| WANTED.iter().any(|name| entry.starts_with(name))) {
        kept.extend(entry);
        kept.push(0);
    }
    kept
}

/// The environments `ps` is run in, in the order to try them, so its start text is written the way the process's own
/// `ps` may have written it; each is the variables to set, every other one being removed. `environment` is the
/// process's, as `wanted_entries` gives it. A setting that repeats an earlier one is left out.
pub fn ps_environments(environment: &[u8]) -> Vec<Vec<(&'static str, String)>> {
    let own = |names: &[&'static str]| -> Vec<(&'static str, String)> {
        names.iter().filter_map(|name| Some((*name, variable(environment, name)?.to_string()))).collect()
    };
    let in_c = |zone: Option<(&'static str, String)>| std::iter::once(("LC_ALL", "C".to_string())).chain(zone).collect::<Vec<_>>();
    let utc = in_c(Some(("TZ", "UTC".to_string())));
    let in_own_zone = in_c(own(&["TZ"]).pop());
    let in_own_locale = own(&["LC_ALL", "LC_TIME", "LANG", "TZ"]);
    let mut tried = Vec::new();
    for setting in [utc, in_own_zone, in_own_locale] {
        if !tried.contains(&setting) {
            tried.push(setting);
        }
    }
    tried
}

/// The owner and the start of a process as one line of `ps -o uid=,lstart=` prints them, with the runs of spaces in
/// the start text made one space.
pub fn parse_ps(line: &str) -> Option<(u32, String)> {
    let mut words = line.split_whitespace();
    let uid = words.next()?.parse().ok()?;
    let start = words.collect::<Vec<_>>().join(" ");
    (!start.is_empty()).then_some((uid, start))
}

/// Whether the `procStart` Claude Code recorded and the start text `ps` gives are the same moment written alike: `ps`
/// pads a one-digit day with a second space, which a recorded text may or may not have kept.
pub fn same_start(recorded: &str, system: &str) -> bool {
    system.split_whitespace().next().is_some() && recorded.split_whitespace().eq(system.split_whitespace())
}

/// The pids of the processes of the helper's own user, from `/bin/ps -A -o pid=,uid=`, run by absolute path with an
/// argument array and an empty environment; none when `ps` fails.
#[cfg(target_os = "macos")]
pub fn own_processes(own_uid: u32) -> Vec<u64> {
    use std::process::{Command, Stdio};
    let output = Command::new("/bin/ps").args(["-A", "-o", "pid=,uid="]).env_clear().stdin(Stdio::null()).stderr(Stdio::null()).output();
    match output {
        Ok(output) if output.status.success() => String::from_utf8(output.stdout).map(|text| parse_process_list(&text, own_uid)).unwrap_or_default(),
        _ => Vec::new(),
    }
}

/// The job id in the arguments `<program> attach <job id>` of `pid`, when the process belongs to `own_uid`, checked
/// before its arguments are read; the environment that follows them is not looked at.
#[cfg(target_os = "macos")]
pub fn attached_job(own_uid: u32, pid: u64) -> Option<String> {
    if ps_line(pid, &[("LC_ALL", "C".to_string())])?.0 != own_uid {
        return None;
    }
    let buffer = process_arguments(pid)?;
    super::attached_job(&argument_strings(&buffer)?)
}

/// The user the helper runs as.
#[cfg(target_os = "macos")]
pub fn own_uid() -> u32 {
    // SAFETY: `getuid` takes no argument, reads no memory of ours and cannot fail.
    unsafe { system::getuid() }
}

/// Who owns `pid` and how `ps` writes its start in an environment of only `environment`; none when `pid` is not
/// running.
#[cfg(target_os = "macos")]
fn ps_line(pid: u64, environment: &[(&'static str, String)]) -> Option<(u32, String)> {
    parse_ps(&ps_output(pid, environment)?)
}

/// What `ps -o uid=,lstart= -p pid` prints in an environment of only `environment`; none when it fails, as it does for
/// a pid that is not running.
#[cfg(target_os = "macos")]
fn ps_output(pid: u64, environment: &[(&'static str, String)]) -> Option<String> {
    use std::process::{Command, Stdio};
    let mut command = Command::new("/bin/ps");
    command.args(["-o", "uid=,lstart=", "-p"]).arg(pid.to_string()).env_clear().envs(environment.iter().map(|(name, value)| (name, value)));
    let output = command.stdin(Stdio::null()).stderr(Stdio::null()).output().ok()?;
    if !output.status.success() {
        return None;
    }
    String::from_utf8(output.stdout).ok()
}

/// One `KERN_PROCARGS2` call for `pid`: with a `buffer`, the bytes it wrote there; with none, how many bytes it
/// would write.
#[cfg(target_os = "macos")]
fn call_procargs2(pid: u64, buffer: Option<&mut [u8]>) -> std::io::Result<usize> {
    let pid = i32::try_from(pid).map_err(|_| std::io::ErrorKind::InvalidInput)?;
    let mut name = [system::CTL_KERN, system::KERN_PROCARGS2, pid];
    let name_length = u32::try_from(name.len()).map_err(|_| std::io::ErrorKind::InvalidInput)?;
    let (old, mut length) = match buffer {
        Some(buffer) => (buffer.as_mut_ptr().cast(), buffer.len()),
        None => (std::ptr::null_mut(), 0),
    };
    // SAFETY: `name` holds the `name_length` integers the call reads. `old` is either null with `length` 0, or the
    // start of a buffer that is writable for `length` bytes, which the call lowers to what it wrote. No new value is
    // passed in (a null pointer and a length of 0), and nothing is read back after the call except what it wrote.
    let status = unsafe { system::sysctl(name.as_mut_ptr(), name_length, old, &mut length, std::ptr::null_mut(), 0) };
    if status != 0 {
        return Err(std::io::Error::last_os_error());
    }
    Ok(length)
}

/// The arguments and environment of `pid` as the kernel gives them, in a buffer of the size the kernel says they
/// take; an error when it refuses, or when they take more than `LARGEST_ARGUMENTS`.
#[cfg(target_os = "macos")]
fn process_arguments_checked(pid: u64) -> std::io::Result<Vec<u8>> {
    let size = call_procargs2(pid, None)?;
    if size > system::LARGEST_ARGUMENTS {
        return Err(std::io::ErrorKind::OutOfMemory.into());
    }
    let mut buffer = vec![0_u8; size];
    let length = call_procargs2(pid, Some(&mut buffer))?;
    buffer.truncate(length);
    Ok(buffer)
}

/// The arguments and environment of `pid`, when the kernel gives them (to its own user, whole or not at all).
#[cfg(target_os = "macos")]
fn process_arguments(pid: u64) -> Option<Vec<u8>> {
    process_arguments_checked(pid).ok()
}

/// How the system's own C library is called here: the two functions and the constants they take.
#[cfg(target_os = "macos")]
mod system {
    use std::ffi::{c_int, c_uint, c_void};

    pub const CTL_KERN: c_int = 1;
    pub const KERN_PROCARGS2: c_int = 49;
    /// The most read: `ARG_MAX`, which is 1 MiB and bounds the arguments and the environment together, plus the 4 bytes
    /// of the argument count. The kernel itself refuses a read of more than that (it answers `EINVAL`), and a process
    /// cannot hold more, so a larger size means the answer is not a process's arguments. Only the first 1 MiB of the
    /// environment is then read (see `wanted_entries`).
    pub const LARGEST_ARGUMENTS: usize = (1 << 20) + 4;

    unsafe extern "C" {
        pub fn sysctl(name: *mut c_int, name_length: c_uint, old: *mut c_void, old_length: *mut usize, new: *mut c_void, new_length: usize) -> c_int;
        pub fn getuid() -> c_uint;
    }
}

/// How `ps` writes the start of `pid` in `environment`, when the process still belongs to `own_uid`.
#[cfg(target_os = "macos")]
pub fn start_text(own_uid: u32, pid: u64, environment: &[(&'static str, String)]) -> Option<String> {
    let (owner, start) = ps_line(pid, environment)?;
    (owner == own_uid).then_some(start)
}

/// Whether a recorded `procStart` is how `ps` writes the start of `pid` under one of the settings of
/// `ps_environments` for `environment`; `ps` is run for a setting only when the ones before it did not match.
#[cfg(target_os = "macos")]
fn started_as(own_uid: u32, pid: u64, environment: &[u8], recorded: &str) -> bool {
    ps_environments(environment).iter().any(|setting| start_text(own_uid, pid, setting).is_some_and(|start| same_start(recorded, &start)))
}

/// A test of a recorded `procStart` against `pid`, and the config folder: `root` when the caller knows it, else the
/// one the process's environment names. None unless the process belongs to the helper's own user (`own_uid`), whose
/// environment is the only one read, and then only the variables of `wanted_entries`. The settings of the start text
/// depend on the process's locale and time zone, so they are read even when `root` is given.
#[cfg(target_os = "macos")]
pub fn start_and_root(own_uid: u32, pid: u64, root: Option<&Path>) -> Option<(impl Fn(&str) -> bool, PathBuf)> {
    if ps_line(pid, &[("LC_ALL", "C".to_string())])?.0 != own_uid {
        return None;
    }
    let environment = process_arguments(pid).map(|buffer| wanted_entries(&buffer)).unwrap_or_default();
    let root = match root {
        Some(root) => root.to_path_buf(),
        None => config_root(&environment)?,
    };
    Some((move |recorded: &str| started_as(own_uid, pid, &environment, recorded), root))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_owner_and_the_start_text_are_read_from_a_line_of_ps_with_the_start_spaces_collapsed() {
        assert_eq!(parse_ps("  501 Mon Nov 23 05:12:03 2026\n"), Some((501, "Mon Nov 23 05:12:03 2026".to_string())));
        assert_eq!(parse_ps("    0 Tue Dec  3 15:42:07 2026\n"), Some((0, "Tue Dec 3 15:42:07 2026".to_string())));
    }

    #[test]
    fn a_line_of_ps_without_a_numeric_owner_or_without_a_start_is_not_read() {
        for line in ["", "\n", "501\n", "  501  \n", "me Mon Nov 23 05:12:03 2026\n", "-1 Mon Nov 23 05:12:03 2026\n"] {
            assert_eq!(parse_ps(line), None, "line {line:?}");
        }
    }

    #[test]
    fn start_texts_are_the_same_when_they_differ_only_in_the_runs_of_spaces_between_words() {
        assert!(same_start("Tue Dec 3 15:42:07 2026", "Tue Dec  3 15:42:07 2026"));
        assert!(same_start("Tue Dec  3 15:42:07 2026", "Tue Dec 3 15:42:07 2026"));
        assert!(same_start("Mon Nov 23 05:12:03 2026", "Mon Nov 23 05:12:03 2026"));
    }

    #[test]
    fn start_texts_a_second_or_any_word_apart_or_empty_are_not_the_same() {
        assert!(!same_start("Mon Nov 23 05:12:04 2026", "Mon Nov 23 05:12:03 2026"));
        assert!(!same_start("Mon Nov 23 05:12:03 2025", "Mon Nov 23 05:12:03 2026"));
        assert!(!same_start("", ""));
        assert!(!same_start("987654", "Mon Nov 23 05:12:03 2026"));
    }

    /// A `KERN_PROCARGS2` buffer as the kernel lays it out: `argc`, the executable path, NUL padding, then the
    /// arguments and the environment entries, each NUL-terminated.
    fn buffer(argc: i32, executable: &str, padding: usize, arguments: &[&str], environment: &[&str]) -> Vec<u8> {
        let mut bytes = argc.to_ne_bytes().to_vec();
        bytes.extend(executable.bytes());
        bytes.extend(std::iter::repeat_n(0, 1 + padding));
        for entry in arguments.iter().chain(environment) {
            bytes.extend(entry.bytes());
            bytes.push(0);
        }
        bytes
    }

    fn well_formed() -> Vec<u8> {
        buffer(
            2,
            "/usr/local/bin/claude",
            6,
            &["claude", "CLAUDE_CONFIG_DIR=/from/an/argument"],
            &["A=1", "LANG=pt_BR.UTF-8", "CLAUDE_CONFIG_DIR=/config", "SECRET=hidden", "HOME=/home/me", "TZ=Asia/Kolkata", "LC_ALL=C", "LC_TIME=pt_BR", "LANGUAGE=pt", "LC_TIMEX=x", "ZZ=last"],
        )
    }

    #[test]
    fn only_the_wanted_variables_come_out_of_a_well_formed_buffer_and_never_an_argument() {
        assert_eq!(wanted_entries(&well_formed()), b"LANG=pt_BR.UTF-8\0CLAUDE_CONFIG_DIR=/config\0HOME=/home/me\0TZ=Asia/Kolkata\0LC_ALL=C\0LC_TIME=pt_BR\0");
    }

    #[test]
    fn the_locale_and_time_variables_are_taken_by_their_exact_names_only() {
        let environment = ["LC_ALL=C", "LC_TIME=pt_BR", "LANG=en_US.UTF-8", "TZ=UTC", "LANGUAGE=pt", "LC_TIMEX=x", "LC_ALLX=x", "LANGX=x", "LC_CTYPE=x"];
        assert_eq!(wanted_entries(&buffer(1, "/bin/x", 0, &["x"], &environment)), b"LC_ALL=C\0LC_TIME=pt_BR\0LANG=en_US.UTF-8\0TZ=UTC\0");
    }

    /// A buffer whose environment is `HOME`, a padding entry, and then the `tail` entries, the first of which starts
    /// `offset` bytes into the environment.
    fn environment_with_tail_at(offset: usize, tail: &[&str]) -> Vec<u8> {
        let padding = format!("A={}", "x".repeat(offset - "HOME=/h".len() - 1 - "A=".len() - 1));
        let mut entries = vec!["HOME=/h", padding.as_str()];
        entries.extend(tail);
        buffer(1, "/bin/x", 2, &["x"], &entries)
    }

    #[test]
    fn only_the_first_one_mebibyte_of_the_environment_is_read_and_an_entry_the_cap_cuts_is_dropped() {
        let cap = 1 << 20;
        assert_eq!(wanted_entries(&environment_with_tail_at(cap - 100, &["TZ=UTC"])), b"HOME=/h\0TZ=UTC\0", "an entry within the cap is kept");
        assert_eq!(wanted_entries(&environment_with_tail_at(cap - "TZ=UTC\0".len(), &["TZ=UTC"])), b"HOME=/h\0TZ=UTC\0", "an entry that ends at the cap is kept");
        assert_eq!(wanted_entries(&environment_with_tail_at(cap - 3, &["LC_ALL=C", "TZ=UTC"])), b"HOME=/h\0", "an entry the cap cuts, and what follows it, are dropped");
    }

    /// The test program itself, started again to do nothing for a while: a process of this build to read from the tests
    /// that read another process, needing no program outside the build. It does nothing when run on its own.
    #[cfg(target_os = "macos")]
    #[test]
    #[ignore = "a process for the tests that read another process; they start it, nobody runs it alone"]
    fn hold_still() {
        std::thread::sleep(std::time::Duration::from_secs(30));
    }

    /// A process that is ended when it goes out of scope, and its pid.
    #[cfg(target_os = "macos")]
    struct Live(std::process::Child);

    #[cfg(target_os = "macos")]
    impl Live {
        fn pid(&self) -> u64 {
            u64::from(self.0.id())
        }
    }

    #[cfg(target_os = "macos")]
    impl Drop for Live {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }

    #[cfg(target_os = "macos")]
    const CONFIG: &str = "/marker/config";
    #[cfg(target_os = "macos")]
    const HOME: &str = "/marker/home";
    #[cfg(target_os = "macos")]
    const ZONE: &str = "Asia/Kolkata";
    #[cfg(target_os = "macos")]
    const LOCALE: &str = "pt_BR.UTF-8";
    /// The variables a process in these tests has, and nothing else.
    #[cfg(target_os = "macos")]
    const OWN_VARIABLES: [(&str, &str); 6] = [("CLAUDE_CONFIG_DIR", CONFIG), ("HOME", HOME), ("TZ", ZONE), ("LC_ALL", LOCALE), ("LC_TIME", LOCALE), ("LANG", LOCALE)];

    /// A process of this build (see `hold_still`), holding still, with only `OWN_VARIABLES`, and the number of its arguments.
    #[cfg(target_os = "macos")]
    fn own_program() -> (Live, i32) {
        let arguments = ["--ignored", "--exact", "bind::bind_macos::tests::hold_still"];
        let child = std::process::Command::new(std::env::current_exe().expect("the test program has a path"))
            .args(arguments)
            .env_clear()
            .envs(OWN_VARIABLES)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .spawn()
            .expect("the test program starts");
        (Live(child), i32::try_from(arguments.len() + 1).expect("a few arguments"))
    }

    /// A system binary, `/bin/sleep`, holding still, with only `OWN_VARIABLES`, and the number of its arguments.
    #[cfg(target_os = "macos")]
    fn system_program() -> (Live, i32) {
        let child = std::process::Command::new("/bin/sleep").arg("30").env_clear().envs(OWN_VARIABLES).stdin(std::process::Stdio::null()).spawn().expect("sleep starts");
        (Live(child), 2)
    }

    /// The names (never the values) of the entries of the environment of a `KERN_PROCARGS2` buffer, to say what was there.
    #[cfg(target_os = "macos")]
    fn names_in(buffer: &[u8]) -> Vec<String> {
        let environment = environment_part(buffer).unwrap_or_default();
        environment.split(|byte| *byte == 0).map(|entry| String::from_utf8_lossy(entry.split(|byte| *byte == b'=').next().unwrap_or_default()).into_owned()).collect()
    }

    #[cfg(target_os = "macos")]
    fn wanted_text() -> String {
        OWN_VARIABLES.iter().map(|(name, value)| format!("{name}={value}\0")).collect()
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn ps_prints_a_line_for_a_running_process_of_ours() {
        let (child, _) = own_program();
        let printed = ps_output(child.pid(), &settings(&[("LC_ALL", "C")]));
        assert!(printed.as_deref().is_some_and(|text| !text.trim().is_empty()), "ps printed {printed:?}");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn the_line_ps_prints_for_a_process_of_ours_is_read_as_our_user_and_a_start_text_of_words() {
        let (child, _) = own_program();
        let printed = ps_output(child.pid(), &settings(&[("LC_ALL", "C")])).unwrap_or_default();
        let read = parse_ps(&printed);
        assert_eq!(read.as_ref().map(|(owner, start)| (*owner, start.split(' ').count())), Some((own_uid(), 5)), "ps printed {printed:?}, read as {read:?}");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn ps_prints_nothing_for_a_pid_that_is_not_running() {
        assert_eq!(ps_line(4_000_000, &settings(&[("LC_ALL", "C")])), None);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn kern_procargs2_answers_for_a_process_of_ours_that_is_not_a_system_binary() {
        let (child, _) = own_program();
        let answer = process_arguments_checked(child.pid());
        assert!(answer.as_ref().is_ok_and(|buffer| buffer.len() > 4), "the kernel answered {:?}", answer.map(|buffer| buffer.len()));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn kern_procargs2_answers_for_a_system_binary_of_ours() {
        let (child, _) = system_program();
        let answer = process_arguments_checked(child.pid());
        assert!(answer.as_ref().is_ok_and(|buffer| buffer.len() > 4), "the kernel answered {:?}", answer.map(|buffer| buffer.len()));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn the_buffer_of_a_process_that_is_not_a_system_binary_starts_with_its_argument_count_and_its_path() {
        let (child, arguments) = own_program();
        let buffer = process_arguments_checked(child.pid()).unwrap_or_default();
        let argc = buffer.first_chunk::<4>().map(|bytes| i32::from_ne_bytes(*bytes));
        let program = std::env::current_exe().expect("the test program has a path");
        let name = program.file_name().expect("the test program has a name").to_string_lossy().into_owned();
        let head = String::from_utf8_lossy(&buffer[..buffer.len().min(200)]).into_owned();
        assert_eq!(argc, Some(arguments), "the buffer begins {head:?}");
        assert!(head.contains(&name), "the name {name} is not at the start of the buffer, which begins {head:?}");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn the_buffer_of_a_system_binary_starts_with_its_argument_count_and_its_path() {
        let (child, arguments) = system_program();
        let buffer = process_arguments_checked(child.pid()).unwrap_or_default();
        let argc = buffer.first_chunk::<4>().map(|bytes| i32::from_ne_bytes(*bytes));
        assert_eq!(argc, Some(arguments), "the buffer begins {:?}", String::from_utf8_lossy(&buffer[..buffer.len().min(120)]));
        assert!(buffer.get(4..).is_some_and(|rest| rest.starts_with(b"/bin/sleep")), "the buffer begins {:?}", String::from_utf8_lossy(&buffer[..buffer.len().min(120)]));
    }

    /// Seen on a macOS runner: a system binary hands over its environment like any other process of the same user.
    #[cfg(target_os = "macos")]
    #[test]
    fn a_system_binarys_environment_is_handed_over_so_its_buffer_names_every_variable_it_was_given() {
        let (child, _) = system_program();
        let buffer = process_arguments_checked(child.pid()).unwrap_or_default();
        let names = names_in(&buffer);
        let wanted: Vec<String> = OWN_VARIABLES.iter().map(|(name, _)| name.to_string()).collect();
        assert!(wanted.iter().all(|name| names.contains(name)), "the environment of /bin/sleep holds the names {names:?}");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn the_environment_part_of_that_buffer_names_the_variables_the_process_was_given() {
        let (child, _) = own_program();
        let buffer = process_arguments_checked(child.pid()).unwrap_or_default();
        let names = names_in(&buffer);
        let wanted: Vec<String> = OWN_VARIABLES.iter().map(|(name, _)| name.to_string()).collect();
        assert!(wanted.iter().all(|name| names.contains(name)), "the environment holds the names {names:?}");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn the_wanted_entries_of_the_buffer_are_the_variables_the_process_was_given() {
        let (child, _) = own_program();
        let buffer = process_arguments_checked(child.pid()).unwrap_or_default();
        let kept = wanted_entries(&buffer);
        let mut got: Vec<&[u8]> = kept.split(|byte| *byte == 0).filter(|entry| !entry.is_empty()).collect();
        let text = wanted_text();
        let mut expected: Vec<&[u8]> = text.as_bytes().split(|byte| *byte == 0).filter(|entry| !entry.is_empty()).collect();
        got.sort_unstable();
        expected.sort_unstable();
        assert_eq!(got, expected, "the names in the environment were {:?}", names_in(&buffer));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn the_config_folder_and_the_start_texts_are_taken_from_a_process_of_ours_with_no_root_given() {
        let (child, _) = own_program();
        let own = own_uid();
        let found = start_and_root(own, child.pid(), None);
        let root = found.as_ref().map(|(_, root)| root.clone());
        assert_eq!(root, Some(PathBuf::from(CONFIG)), "start_and_root gave a root: {root:?}");
        let environment = wanted_entries(&process_arguments_checked(child.pid()).unwrap_or_default());
        let texts: Vec<Option<String>> = ps_environments(&environment).iter().map(|setting| start_text(own, child.pid(), setting)).collect();
        assert!(texts.iter().all(Option::is_some), "the start texts under the three settings were {texts:?}");
        let (started_as, _) = found.expect("the root was found");
        assert!(texts.iter().flatten().all(|text| started_as(text)), "a start text ps gave was not accepted: {texts:?}");
        assert!(!started_as("Mon Jan 1 00:00:00 1990"), "a start text that is not the process's was accepted");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_process_that_does_not_belong_to_the_asked_user_is_refused_before_its_environment_is_read_and_again_at_every_start_text() {
        let (child, _) = own_program();
        let (pid, own) = (child.pid(), own_uid());
        let refused_first = start_and_root(own + 1, pid, Some(Path::new("/tmp"))).is_none();
        let accepted_first = start_and_root(own, pid, Some(Path::new("/tmp"))).is_some();
        let refused_at_the_text = start_text(own + 1, pid, &settings(&[("LC_ALL", "C")]));
        let given_at_the_text = start_text(own, pid, &settings(&[("LC_ALL", "C")]));
        assert_eq!((refused_first, accepted_first, refused_at_the_text, given_at_the_text.is_some()), (true, true, None, true));
    }

    fn settings(pairs: &[(&'static str, &str)]) -> Vec<(&'static str, String)> {
        pairs.iter().map(|(name, value)| (*name, value.to_string())).collect()
    }

    #[test]
    fn ps_is_run_in_c_and_utc_then_in_c_and_the_process_time_zone_then_in_the_process_own_locale_and_zone() {
        let environment = b"HOME=/h\0LC_ALL=pt_BR.UTF-8\0LC_TIME=pt_BR\0LANG=pt_BR.UTF-8\0TZ=Asia/Kolkata\0";
        assert_eq!(
            ps_environments(environment),
            vec![
                settings(&[("LC_ALL", "C"), ("TZ", "UTC")]),
                settings(&[("LC_ALL", "C"), ("TZ", "Asia/Kolkata")]),
                settings(&[("LC_ALL", "pt_BR.UTF-8"), ("LC_TIME", "pt_BR"), ("LANG", "pt_BR.UTF-8"), ("TZ", "Asia/Kolkata")]),
            ]
        );
    }

    #[test]
    fn a_variable_the_process_does_not_have_is_removed_from_the_environment_of_ps_never_inherited() {
        assert_eq!(ps_environments(b"HOME=/h\0"), vec![settings(&[("LC_ALL", "C"), ("TZ", "UTC")]), settings(&[("LC_ALL", "C")]), settings(&[])]);
        assert_eq!(ps_environments(b"LANG=pt_BR\0"), vec![settings(&[("LC_ALL", "C"), ("TZ", "UTC")]), settings(&[("LC_ALL", "C")]), settings(&[("LANG", "pt_BR")])]);
    }

    #[test]
    fn a_setting_that_repeats_an_earlier_one_is_not_tried_again() {
        assert_eq!(ps_environments(b"TZ=UTC\0"), vec![settings(&[("LC_ALL", "C"), ("TZ", "UTC")]), settings(&[("TZ", "UTC")])]);
    }

    #[test]
    fn an_empty_value_is_kept_as_an_empty_value() {
        assert_eq!(wanted_entries(&buffer(1, "/bin/x", 0, &["x"], &["CLAUDE_CONFIG_DIR="])), b"CLAUDE_CONFIG_DIR=\0");
    }

    #[test]
    fn an_argc_larger_than_the_strings_there_are_gives_nothing() {
        assert_eq!(wanted_entries(&buffer(9, "/bin/x", 3, &["x", "y"], &["HOME=/h", "TZ=UTC"])), b"");
    }

    #[test]
    fn an_argc_that_is_negative_gives_nothing() {
        assert_eq!(wanted_entries(&buffer(-1, "/bin/x", 3, &["x"], &["HOME=/h"])), b"");
    }

    #[test]
    fn a_buffer_with_no_nul_after_the_executable_path_gives_nothing() {
        let mut bytes = 1_i32.to_ne_bytes().to_vec();
        bytes.extend(b"/bin/x");
        assert_eq!(wanted_entries(&bytes), b"");
    }

    #[test]
    fn a_last_entry_cut_short_of_its_nul_is_dropped_and_the_whole_ones_before_it_are_kept() {
        let mut bytes = buffer(1, "/bin/x", 2, &["x"], &["HOME=/h", "CLAUDE_CONFIG_DIR=/tm"]);
        bytes.pop();
        assert_eq!(wanted_entries(&bytes), b"HOME=/h\0");
    }

    #[test]
    fn a_buffer_shorter_than_its_argc_gives_nothing() {
        for length in 0..4 {
            assert_eq!(wanted_entries(&vec![1; length]), b"", "length {length}");
        }
    }

    #[test]
    fn a_name_that_only_starts_with_a_wanted_one_or_has_no_equals_sign_is_not_taken() {
        let environment = ["CLAUDE_CONFIG_DIRX=/x", "XCLAUDE_CONFIG_DIR=/x", "HOMEDIR=/x", "HOME", "TZ", "TZX=/x", "XTZ=/x", "home=/x"];
        assert_eq!(wanted_entries(&buffer(1, "/bin/x", 1, &["x"], &environment)), b"");
    }

    #[test]
    fn the_arguments_of_a_buffer_are_its_argc_strings_after_the_path_and_never_the_environment() {
        let attach = buffer(3, "/usr/local/bin/claude", 4, &["claude", "attach", "b85ff1ae"], &["HOME=/home/me", "A=1"]);
        assert_eq!(argument_strings(&attach), Some(vec![b"claude".as_slice(), b"attach", b"b85ff1ae"]));
        assert_eq!(argument_strings(&buffer(1, "/bin/x", 0, &["x"], &[])), Some(vec![b"x".as_slice()]));
        assert_eq!(argument_strings(&buffer(0, "/bin/x", 0, &[], &["A=1"])), Some(vec![]));
    }

    #[test]
    fn the_arguments_of_a_buffer_that_is_not_laid_out_as_the_kernel_lays_it_out_are_none() {
        assert_eq!(argument_strings(&buffer(5, "/bin/x", 1, &["x", "y"], &[])), None, "an argc larger than the strings there are");
        assert_eq!(argument_strings(&(-1_i32).to_ne_bytes()), None, "a negative argc");
        for length in 0..4 {
            assert_eq!(argument_strings(&vec![1; length]), None, "length {length}");
        }
        let whole = buffer(3, "/bin/x", 2, &["claude", "attach", "id"], &["A=1"]);
        for length in 0..whole.len() {
            if let Some(arguments) = argument_strings(&whole[..length]) {
                assert!(arguments.len() <= 3, "cut at {length}");
            }
        }
    }

    #[test]
    fn the_process_table_gives_the_pids_of_the_asked_user_only_and_skips_a_line_it_cannot_read() {
        let table = "    1     0\n  501   501\n  502   501\n  503   502\n\nabc 501\n  504\n  505   x\n -7   501\n  0   501\n";
        assert_eq!(parse_process_list(table, 501), vec![501, 502]);
        assert_eq!(parse_process_list(table, 0), vec![1]);
        assert_eq!(parse_process_list("", 501), Vec::<u64>::new());
    }

    #[test]
    fn a_buffer_cut_at_any_length_never_panics_and_never_gives_more_than_the_whole_buffer_does() {
        let whole = well_formed();
        let all = wanted_entries(&whole);
        for length in 0..=whole.len() {
            let some = wanted_entries(&whole[..length]);
            assert!(all.starts_with(&some), "cut at {length} gave {:?}", String::from_utf8_lossy(&some));
        }
    }
}
