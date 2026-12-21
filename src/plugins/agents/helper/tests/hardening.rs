//! Drives the binary against files that change under it and against counting edge cases. Test design:
//!
//! | Case                         | Input                                                          | Asserts                              |
//! | file swapped for a symlink   | the followed file replaced, while waiting, by a link outside   | exit 3, no byte of the target        |
//! | folder swapped for a symlink | the followed file's folder replaced by a link outside          | exit 3, no byte of the target        |
//! | escaping symlink             | `image` and `usage` given a link to a file outside the root    | exit 3, nothing printed              |
//! | link to a transcript inside  | a link to another transcript of the same root                  | read as the transcript it points to  |
//! | `..` in a path               | a path whose `..` resolves inside the root                     | exit 2, nothing printed              |
//! | folder link outside          | a folder that is a link to a folder outside the root           | exit 3, nothing printed              |
//! | folder junction outside      | a folder that is a Windows junction to a folder outside the root | exit 3, nothing printed            |
//! | link to a non-transcript     | a transcript path linked to `notes.txt` inside the root        | exit 3, nothing printed              |
//! | named pipe                   | a transcript path that is a FIFO                               | exit 3 within a second               |
//! | kill guard                   | a started child whose holder panics under `catch_unwind`       | the child's pid is gone afterwards   |
//! | missing / wrong name         | no such transcript; a name that is not `<uuid>.jsonl`          | exit 3; exit 2                       |
//! | count spellings              | `1.0`, `1e0`, `2.0`, `1.5`, `-3`                               | 1, 1, 2, not counted, not counted    |
//! | duplicated key               | `output_tokens` written twice                                  | the last value                       |
//! | usage that is not an object  | an array, a string, null                                       | nothing counted for the line         |
//! | dedupe                       | one pair twice in a file, in a second file, in `recent`        | counted once                         |
//! | no request id                | a message line without `requestId`                             | not counted                          |
//! | bind transcript link outside | `<id>.jsonl` a link to a file outside the config folder        | "can't tell"                         |
//! | bind folder link outside     | a project folder that is a link to a folder outside            | "can't tell"                         |
//! | bind transcript link inside  | `<id>.jsonl` a link to another transcript of the folder        | "can't tell"                         |
//! | bind environment cap         | the config folder's variable past 1 MiB of environment         | not read: "can't tell"               |

use std::fs;
#[cfg(unix)]
use std::os::unix::fs::symlink;
use std::path::{MAIN_SEPARATOR_STR, Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;

const SESSION: &str = "11111111-2222-4333-8444-555555555555";
const OTHER_SESSION: &str = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const BIN: &str = env!("CARGO_BIN_EXE_reader-helper");
const FIRST_LINE: &str = "{\"a\":1}\n";
const SECRET_LINE: &str = "{\"secret\":\"outside-the-root\"}\n";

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
        let path = std::env::temp_dir().join(format!("reader-helper-hardening-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::SeqCst)));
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

struct Run {
    code: i32,
    stdout: Vec<u8>,
}

impl Run {
    /// What the binary printed, without the identity of each file's `F` record (see `without_identity`).
    fn text(&self) -> String {
        without_identity(&String::from_utf8_lossy(&self.stdout))
    }
}

fn run(args: &[&str]) -> Run {
    let output = Command::new(BIN).args(args).output().expect("the binary starts");
    Run { code: output.status.code().expect("the binary exits by itself"), stdout: output.stdout }
}

/// A projects folder with `-work/<SESSION>.jsonl` holding `content`; returns the root and the transcript's path.
fn transcript(scratch: &Scratch, content: &str) -> (String, String) {
    let folder = scratch.path().join("-work");
    fs::create_dir_all(&folder).expect("the folder is created");
    let path = folder.join(format!("{SESSION}.jsonl"));
    fs::write(&path, content).expect("the transcript is written");
    (scratch.text(), path.to_string_lossy().into_owned())
}

/// A folder outside every root, with a transcript that starts like the followed one and goes on with a secret line.
fn outside_with_secret(outside: &Scratch) -> PathBuf {
    let file = outside.path().join(format!("{SESSION}.jsonl"));
    fs::write(&file, format!("{FIRST_LINE}{SECRET_LINE}")).expect("the outside transcript is written");
    file
}

fn replace_with_symlink(target: &Path, at: &Path) {
    let staging = at.with_extension("swap");
    symlink(target, &staging).expect("the symlink is created");
    fs::rename(&staging, at).expect("the symlink replaces the file in one step");
}

/// Starts `follow` waiting for growth past the first line, lets it settle, runs `swap`, and returns how it ended.
fn follow_while(root: &str, path: &str, swap: impl FnOnce()) -> Run {
    let child = Held::new(
        Command::new(BIN)
            .args(["follow", root, "5", "4194304", path, &FIRST_LINE.len().to_string()])
            .stdout(Stdio::piped())
            .spawn()
            .expect("the binary starts"),
    );
    std::thread::sleep(Duration::from_millis(150));
    swap();
    let output = child.release().wait_with_output().expect("the binary ends");
    Run { code: output.status.code().expect("the binary exits by itself"), stdout: output.stdout }
}

#[test]
fn paths_a_followed_file_replaced_by_a_symlink_outside_the_root_while_waiting_ends_with_exit_3_and_no_byte_of_the_target() {
    let (scratch, outside) = (Scratch::new(), Scratch::new());
    let (root, path) = transcript(&scratch, FIRST_LINE);
    let target = outside_with_secret(&outside);
    let result = follow_while(&root, &path, || replace_with_symlink(&target, Path::new(&path)));
    assert_eq!(result.code, 3, "{}", result.text());
    assert!(!result.text().contains("outside-the-root"), "the target was read: {}", result.text());
}

#[test]
fn paths_a_followed_files_folder_replaced_by_a_symlink_outside_the_root_while_waiting_ends_with_exit_3() {
    let (scratch, outside) = (Scratch::new(), Scratch::new());
    let (root, path) = transcript(&scratch, FIRST_LINE);
    outside_with_secret(&outside);
    let result = follow_while(&root, &path, || {
        let folder = scratch.path().join("-work");
        fs::remove_dir_all(&folder).expect("the folder is removed");
        symlink(outside.path(), &folder).expect("the folder becomes a symlink");
    });
    assert_eq!(result.code, 3, "{}", result.text());
    assert!(!result.text().contains("outside-the-root"), "the target was read: {}", result.text());
}

#[test]
fn paths_image_and_usage_given_a_symlink_that_escapes_the_root_exit_3_with_nothing_printed() {
    let (scratch, outside) = (Scratch::new(), Scratch::new());
    let (root, path) = transcript(&scratch, FIRST_LINE);
    let target = outside_with_secret(&outside);
    replace_with_symlink(&target, Path::new(&path));
    for args in [vec!["image", root.as_str(), path.as_str(), "0", "10"], vec!["usage", root.as_str(), path.as_str(), "0"], vec!["follow", root.as_str(), "0", "1000", path.as_str(), "0"]] {
        let result = run(&args);
        assert_eq!((result.code, result.stdout.len()), (3, 0), "{args:?}");
    }
}

#[test]
fn paths_a_symlink_to_another_transcript_inside_the_root_is_read_as_the_transcript_it_points_to() {
    let scratch = Scratch::new();
    let (root, path) = transcript(&scratch, FIRST_LINE);
    let other_folder = scratch.path().join("-other");
    fs::create_dir_all(&other_folder).expect("the folder is created");
    let linked = other_folder.join(format!("{OTHER_SESSION}.jsonl"));
    symlink(&path, &linked).expect("the symlink is created");
    let result = run(&["follow", &root, "0", "4194304", &linked.to_string_lossy(), "0"]);
    assert_eq!((result.code, result.text()), (0, "L\t0\t0\t8\t{\"a\":1}\nF\t0\t8\t8\t0\t0\n".to_string()));
}

#[test]
fn paths_a_path_with_dot_dot_that_resolves_inside_the_root_is_not_an_allowed_shape_and_exits_2() {
    let scratch = Scratch::new();
    let (root, _) = transcript(&scratch, FIRST_LINE);
    for path in [
        native(&format!("{root}/-work/../-work/{SESSION}.jsonl")),
        native(&format!("{root}/-work/{SESSION}/../{SESSION}.jsonl")),
        native(&format!("{root}/-work/../{SESSION}.jsonl")),
    ] {
        for args in [vec!["follow", root.as_str(), "0", "1000", path.as_str(), "0"], vec!["usage", root.as_str(), path.as_str(), "0"], vec!["image", root.as_str(), path.as_str(), "0", "4"]] {
            let result = run(&args);
            assert_eq!((result.code, result.stdout.len()), (2, 0), "{args:?}");
        }
    }
}

#[test]
fn paths_a_folder_that_is_a_symlink_outside_the_root_exits_3_with_nothing_printed() {
    let (scratch, outside) = (Scratch::new(), Scratch::new());
    let (root, _) = transcript(&scratch, FIRST_LINE);
    outside_with_secret(&outside);
    symlink(outside.path(), scratch.path().join("-link")).expect("the folder symlink is created");
    let path = native(&format!("{root}/-link/{SESSION}.jsonl"));
    for args in [vec!["follow", root.as_str(), "0", "1000", path.as_str(), "0"], vec!["usage", root.as_str(), path.as_str(), "0"], vec!["image", root.as_str(), path.as_str(), "0", "4"]] {
        let result = run(&args);
        assert_eq!((result.code, result.stdout.len()), (3, 0), "{args:?}");
    }
}

/// A junction needs no privilege on Windows, unlike a symlink: it is how a folder outside the root is reached through a
/// folder inside it there.
#[cfg(windows)]
#[test]
fn paths_a_folder_that_is_a_junction_outside_the_root_exits_3_with_nothing_printed() {
    let (scratch, outside) = (Scratch::new(), Scratch::new());
    let (root, _) = transcript(&scratch, FIRST_LINE);
    outside_with_secret(&outside);
    let made = Command::new("cmd").args(["/C", "mklink", "/J"]).arg(scratch.path().join("-link")).arg(outside.path()).stdout(Stdio::null()).status().expect("cmd starts");
    assert!(made.success(), "the junction is made");
    let path = native(&format!("{root}/-link/{SESSION}.jsonl"));
    for args in [vec!["follow", root.as_str(), "0", "1000", path.as_str(), "0"], vec!["usage", root.as_str(), path.as_str(), "0"], vec!["image", root.as_str(), path.as_str(), "0", "4"]] {
        let result = run(&args);
        assert_eq!((result.code, result.stdout.len()), (3, 0), "{args:?}");
    }
}

#[test]
fn paths_a_missing_transcript_exits_3_and_a_name_that_is_not_a_session_transcript_exits_2() {
    let scratch = Scratch::new();
    let (root, _) = transcript(&scratch, FIRST_LINE);
    let missing = native(&format!("{root}/-work/{OTHER_SESSION}.jsonl"));
    let misnamed = native(&format!("{root}/-work/notes.jsonl"));
    for (path, code) in [(&missing, 3), (&misnamed, 2)] {
        for args in [vec!["follow", root.as_str(), "0", "1000", path.as_str(), "0"], vec!["usage", root.as_str(), path.as_str(), "0"], vec!["image", root.as_str(), path.as_str(), "0", "4"]] {
            let result = run(&args);
            assert_eq!((result.code, result.stdout.len()), (code, 0), "{args:?}");
        }
    }
}

#[test]
fn paths_a_transcript_path_linked_to_a_file_inside_the_root_that_is_not_a_transcript_exits_3_with_nothing_printed() {
    let scratch = Scratch::new();
    let (root, _) = transcript(&scratch, FIRST_LINE);
    let notes_folder = scratch.path().join("-a");
    fs::create_dir_all(&notes_folder).expect("the folder is created");
    fs::write(notes_folder.join("notes.txt"), SECRET_LINE).expect("the notes are written");
    let linked_folder = scratch.path().join("-b");
    fs::create_dir_all(&linked_folder).expect("the folder is created");
    let linked = linked_folder.join(format!("{SESSION}.jsonl"));
    symlink(notes_folder.join("notes.txt"), &linked).expect("the symlink is created");
    let path = linked.to_string_lossy().into_owned();
    for args in [vec!["follow", root.as_str(), "0", "1000", path.as_str(), "0"], vec!["usage", root.as_str(), path.as_str(), "0"], vec!["image", root.as_str(), path.as_str(), "0", "4"]] {
        let result = run(&args);
        assert_eq!((result.code, result.stdout.len()), (3, 0), "{args:?}");
    }
}

/// Runs the binary and waits at most a second for it; a call still running then is killed and reported as `None`.
#[cfg(unix)]
fn run_within_a_second(args: &[&str]) -> Option<Run> {
    let mut child = Held::new(Command::new(BIN).args(args).stdout(Stdio::piped()).spawn().expect("the binary starts"));
    for _ in 0..100 {
        if child.child_mut().try_wait().expect("the binary is polled").is_some() {
            let output = child.release().wait_with_output().expect("the binary ends");
            return Some(Run { code: output.status.code().expect("the binary exits by itself"), stdout: output.stdout });
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    None
}

#[cfg(unix)]
#[test]
fn a_child_held_by_the_kill_guard_is_gone_and_reaped_after_the_check_that_held_it_panics() {
    let child = Command::new("sleep").arg("30").spawn().expect("sleep starts");
    let pid = child.id();
    let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(move || {
        let _guard = Held::new(child);
        panic!("the check that holds the child fails");
    }));
    assert!(outcome.is_err(), "the check panicked");
    let found = Command::new("kill").args(["-0", &pid.to_string()]).stderr(Stdio::null()).status().expect("kill starts").success();
    assert!(!found, "process {pid} still exists after the guard dropped, running or not yet reaped");
}

#[cfg(unix)]
#[test]
fn paths_a_transcript_path_that_is_a_named_pipe_exits_3_within_a_second() {
    let scratch = Scratch::new();
    let folder = scratch.path().join("-work");
    fs::create_dir_all(&folder).expect("the folder is created");
    let pipe = folder.join(format!("{SESSION}.jsonl"));
    let made = Command::new("mkfifo").arg(&pipe).status().expect("mkfifo starts");
    assert!(made.success(), "the named pipe is made");
    let (root, path) = (scratch.text(), pipe.to_string_lossy().into_owned());
    for args in [vec!["follow", root.as_str(), "0", "1000", path.as_str(), "0"], vec!["usage", root.as_str(), path.as_str(), "0"], vec!["image", root.as_str(), path.as_str(), "0", "4"]] {
        let result = run_within_a_second(&args).unwrap_or_else(|| panic!("{args:?} hung on the named pipe"));
        assert_eq!((result.code, result.stdout.len()), (3, 0), "{args:?}");
    }
}

// ---- usage counting --------------------------------------------------------------------------------------------

fn message(id: &str, request: Option<&str>, usage: &str) -> String {
    let request = request.map(|value| format!("\"requestId\":\"{value}\",")).unwrap_or_default();
    format!("{{\"type\":\"assistant\",{request}\"message\":{{\"id\":\"{id}\",\"usage\":{usage}}}}}\n")
}

fn scan(path: &str, root: &str, recent: &[&str]) -> String {
    let mut args = vec!["usage", root, path, "0"];
    args.extend_from_slice(recent);
    let result = run(&args);
    assert_eq!(result.code, 0, "{}", result.text());
    result.text()
}

fn field(text: &str, name: &str) -> u64 {
    let marker = format!("\"{name}\":");
    let start = text.find(&marker).unwrap_or_else(|| panic!("{name} is in {text}")) + marker.len();
    text[start..].chars().take_while(char::is_ascii_digit).collect::<String>().parse().expect("a number follows the name")
}

/// The four counts and the message total of the scan of one transcript holding `lines`.
fn totals(lines: &str) -> [u64; 5] {
    let scratch = Scratch::new();
    let (root, path) = transcript(&scratch, lines);
    let text = scan(&path, &root, &[]);
    ["messages", "input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"].map(|name| field(&text, name))
}

#[test]
fn usage_counts_an_integral_count_written_with_a_fraction_or_an_exponent_and_skips_the_rest() {
    let cases = [
        ("{\"input_tokens\":1.0}", 1),
        ("{\"input_tokens\":1e0}", 1),
        ("{\"input_tokens\":2.0}", 2),
        ("{\"input_tokens\":1.5}", 0),
        ("{\"input_tokens\":-3}", 0),
        ("{\"input_tokens\":-3.0}", 0),
        ("{\"input_tokens\":\"4\"}", 0),
    ];
    for (usage, input) in cases {
        assert_eq!(totals(&message("msg_a", Some("req_a"), usage))[..2], [1, input], "{usage}");
    }
}

#[test]
fn usage_counts_each_field_by_itself_so_a_bad_count_leaves_the_others() {
    let usage = "{\"input_tokens\":1.5,\"output_tokens\":2.0,\"cache_creation_input_tokens\":-1,\"cache_read_input_tokens\":1e1}";
    assert_eq!(totals(&message("msg_a", Some("req_a"), usage)), [1, 0, 2, 0, 10]);
}

#[test]
fn usage_takes_the_last_value_of_a_key_written_twice() {
    let usage = "{\"output_tokens\":5,\"input_tokens\":1,\"output_tokens\":9}";
    assert_eq!(totals(&message("msg_a", Some("req_a"), usage))[..3], [1, 1, 9]);
}

#[test]
fn usage_takes_the_last_message_and_the_last_usage_when_those_keys_are_written_twice() {
    let line = "{\"requestId\":\"req_a\",\"message\":{\"id\":\"msg_a\",\"usage\":{\"input_tokens\":1}},\"message\":{\"id\":\"msg_a\",\"usage\":{\"input_tokens\":7},\"usage\":{\"input_tokens\":8}}}\n";
    assert_eq!(totals(line)[..2], [1, 8]);
}

#[test]
fn usage_counts_nothing_for_a_line_whose_usage_is_an_array_a_string_or_null() {
    for usage in ["[1,2,3,4]", "[]", "\"x\"", "null", "7", "true"] {
        assert_eq!(totals(&message("msg_a", Some("req_a"), usage)), [0; 5], "usage {usage}");
    }
}

#[test]
fn usage_does_not_remember_a_line_it_counted_nothing_for_so_a_later_line_of_the_same_message_counts() {
    let lines = format!("{}{}", message("msg_a", Some("req_a"), "null"), message("msg_a", Some("req_a"), "{\"input_tokens\":3}"));
    assert_eq!(totals(&lines)[..2], [1, 3]);
}

#[test]
fn usage_counts_a_message_written_on_two_lines_of_one_file_once() {
    let lines = format!("{}{}", message("msg_a", Some("req_a"), "{\"input_tokens\":3}"), message("msg_a", Some("req_a"), "{\"input_tokens\":3}"));
    assert_eq!(totals(&lines)[..2], [1, 3]);
}

#[test]
fn usage_counts_a_message_once_when_a_resumed_transcript_repeats_it_and_the_first_scans_recent_keys_are_carried() {
    let scratch = Scratch::new();
    let (root, first) = transcript(&scratch, &message("msg_a", Some("req_a"), "{\"input_tokens\":3}"));
    let second_folder = scratch.path().join("-resumed");
    fs::create_dir_all(&second_folder).expect("the folder is created");
    let second = second_folder.join(format!("{OTHER_SESSION}.jsonl"));
    fs::write(&second, format!("{}{}", message("msg_a", Some("req_a"), "{\"input_tokens\":3}"), message("msg_b", Some("req_b"), "{\"input_tokens\":4}"))).expect("the resumed transcript is written");
    let before = scan(&first, &root, &[]);
    assert_eq!([field(&before, "messages"), field(&before, "input_tokens")], [1, 3]);
    assert!(before.contains("\"recent\":[\"msg_a:req_a\"]"), "{before}");
    let after = scan(&second.to_string_lossy(), &root, &["msg_a:req_a"]);
    assert_eq!([field(&after, "messages"), field(&after, "input_tokens")], [1, 4]);
    assert!(after.contains("\"recent\":[\"msg_a:req_a\",\"msg_b:req_b\"]"), "{after}");
}

#[test]
fn usage_does_not_count_again_a_message_whose_key_a_previous_scan_printed() {
    let scratch = Scratch::new();
    let (root, path) = transcript(&scratch, &message("msg_a", Some("req_a"), "{\"input_tokens\":3}"));
    let text = scan(&path, &root, &["msg_a:req_a"]);
    assert_eq!([field(&text, "messages"), field(&text, "input_tokens")], [0, 0]);
}

#[test]
fn usage_counts_no_message_on_a_line_without_a_request_id() {
    assert_eq!(totals(&message("msg_a", None, "{\"input_tokens\":3}")), [0; 5]);
}

// ---- bind -------------------------------------------------------------------------------------------------------

#[cfg(unix)]
const CANT_TELL: &str = "can't tell\n";

/// How the system tells when a process started, as Claude Code records it in `procStart`: field 22 of the process's
/// stat file on Linux.
#[cfg(target_os = "linux")]
fn start_of(pid: u32) -> String {
    let stat = fs::read_to_string(format!("/proc/{pid}/stat")).expect("the process has a stat file");
    stat.rsplit_once(") ").expect("the stat file names the command").1.split(' ').nth(19).expect("field 22 exists").to_string()
}

/// How the system tells when a process started, as Claude Code records it in `procStart`: the text of
/// `ps -o lstart=` in the system's time zone.
#[cfg(target_os = "macos")]
fn start_of(pid: u32) -> String {
    let output = Command::new("/bin/ps").args(["-o", "lstart=", "-p", &pid.to_string()]).env_clear().env("LC_ALL", "C").output().expect("ps starts");
    String::from_utf8(output.stdout).expect("ps prints text").trim().to_string()
}

/// The program that lives for the test: `sleep` on Linux. On macOS it is this test program run again to do nothing for a
/// while (see `hold_still`): a program of this build, which needs no binary outside it.
#[cfg(target_os = "linux")]
fn holder() -> Command {
    let mut command = Command::new("sleep");
    command.arg("30");
    command
}

#[cfg(target_os = "macos")]
fn holder() -> Command {
    let mut command = Command::new(std::env::current_exe().expect("the test program has a path"));
    command.args(["--ignored", "--exact", "hold_still"]).stdout(Stdio::null());
    command
}

/// Only run by `holder`: it does nothing for a while so that another process can be asked about.
#[cfg(target_os = "macos")]
#[test]
#[ignore = "a process for the bind tests; they start it, nobody runs it alone"]
fn hold_still() {
    std::thread::sleep(std::time::Duration::from_secs(30));
}

/// A process that lives for the test with only the environment given, and when the system says it started.
#[cfg(unix)]
fn sleeper_with(environment: &[(String, String)]) -> (Held, String) {
    let mut command = holder();
    command.stdin(Stdio::null()).env_clear().env("PATH", std::env::var_os("PATH").unwrap_or_default());
    command.envs(environment.iter().map(|(key, value)| (key, value)));
    let child = Held::new(command.spawn().expect("sleep starts"));
    let start = start_of(child.id());
    (child, start)
}

/// A process ended and reaped when it goes out of scope, so a failed assertion leaves none running.
struct Held(Option<Child>);

impl Held {
    fn new(child: Child) -> Self {
        Self(Some(child))
    }

    #[cfg(unix)]
    fn id(&self) -> u32 {
        self.0.as_ref().expect("the guard still holds its child").id()
    }

    #[cfg(unix)]
    fn child_mut(&mut self) -> &mut Child {
        self.0.as_mut().expect("the guard still holds its child")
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

/// A config folder holding the session file of `child`, which names `SESSION`.
#[cfg(unix)]
fn session_of(root: &Path, child: &Held, start: &str) {
    let folder = root.join("sessions");
    fs::create_dir_all(&folder).expect("the sessions folder is created");
    let json = format!("{{\"pid\":{},\"sessionId\":\"{SESSION}\",\"procStart\":\"{start}\"}}", child.id());
    fs::write(folder.join(format!("{}.json", child.id())), json).expect("the session file is written");
}

#[cfg(unix)]
fn config_dir(root: &Scratch) -> Vec<(String, String)> {
    vec![("CLAUDE_CONFIG_DIR".to_string(), root.text())]
}

#[cfg(unix)]
#[test]
fn bind_cant_tell_when_the_transcript_is_a_symlink_to_a_file_outside_the_config_folder() {
    let root = Scratch::new();
    let outside = Scratch::new();
    let target = outside.path().join("secret.jsonl");
    fs::write(&target, SECRET_LINE).expect("the outside file is written");
    let folder = root.path().join("projects/-work");
    fs::create_dir_all(&folder).expect("the project folder is created");
    symlink(&target, folder.join(format!("{SESSION}.jsonl"))).expect("the symlink is created");
    let (child, start) = sleeper_with(&config_dir(&root));
    session_of(root.path(), &child, &start);
    let result = run(&["bind", &child.id().to_string()]);
    stop(child);
    assert_eq!((result.code, result.text()), (0, CANT_TELL.to_string()));
}

#[cfg(unix)]
#[test]
fn bind_cant_tell_when_the_project_folder_is_a_symlink_to_a_folder_outside_the_config_folder() {
    let root = Scratch::new();
    let outside = Scratch::new();
    fs::write(outside.path().join(format!("{SESSION}.jsonl")), SECRET_LINE).expect("the outside transcript is written");
    fs::create_dir_all(root.path().join("projects")).expect("the projects folder is created");
    symlink(outside.path(), root.path().join("projects/-work")).expect("the symlink is created");
    let (child, start) = sleeper_with(&config_dir(&root));
    session_of(root.path(), &child, &start);
    let result = run(&["bind", &child.id().to_string()]);
    stop(child);
    assert_eq!((result.code, result.text()), (0, CANT_TELL.to_string()));
}

#[cfg(unix)]
#[test]
fn bind_cant_tell_when_the_transcript_is_a_symlink_to_another_transcript_inside_the_config_folder() {
    let root = Scratch::new();
    let real = root.path().join("projects/-real");
    let alias = root.path().join("projects/-work");
    fs::create_dir_all(&real).expect("the real folder is created");
    fs::create_dir_all(&alias).expect("the alias folder is created");
    fs::write(real.join(format!("{OTHER_SESSION}.jsonl")), FIRST_LINE).expect("the other transcript is written");
    symlink(real.join(format!("{OTHER_SESSION}.jsonl")), alias.join(format!("{SESSION}.jsonl"))).expect("the symlink is created");
    let (child, start) = sleeper_with(&config_dir(&root));
    session_of(root.path(), &child, &start);
    let result = run(&["bind", &child.id().to_string()]);
    stop(child);
    assert_eq!((result.code, result.text()), (0, CANT_TELL.to_string()));
}

/// Twelve variables of 100 KiB, which sort before `CLAUDE_CONFIG_DIR` and `HOME`, so the two names lie past 1 MiB.
#[cfg(target_os = "linux")]
fn padding() -> Vec<(String, String)> {
    (0..12).map(|index| (format!("A_PADDING_{index:02}"), "x".repeat(100 * 1024))).collect()
}

/// Linux only: it starts a process with twelve 100 KiB variables and `/proc/<pid>/environ` is read up to a 1 MiB cap.
/// Whether macOS starts such a process is not known; its cap is covered by the unit tests of `bind_macos`.
#[cfg(target_os = "linux")]
#[test]
fn bind_does_not_read_a_process_environment_past_one_mebibyte() {
    let root = Scratch::new();
    let projects = root.path().join("projects/-work");
    fs::create_dir_all(&projects).expect("the project folder is created");
    fs::write(projects.join(format!("{SESSION}.jsonl")), FIRST_LINE).expect("the transcript is written");
    let mut environment = padding();
    environment.extend(config_dir(&root));
    let (child, start) = sleeper_with(&environment);
    session_of(root.path(), &child, &start);
    let past_the_cap = run(&["bind", &child.id().to_string()]);
    stop(child);
    let (child, start) = sleeper_with(&config_dir(&root));
    session_of(root.path(), &child, &start);
    let within_the_cap = run(&["bind", &child.id().to_string()]);
    stop(child);
    assert_eq!(
        (past_the_cap.code, past_the_cap.text(), within_the_cap.code, within_the_cap.text().lines().count()),
        (0, CANT_TELL.to_string(), 0, 2),
        "the same config folder is found when the variable lies within the cap"
    );
}
