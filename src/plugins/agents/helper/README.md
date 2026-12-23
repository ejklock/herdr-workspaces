# reader-helper

A small Rust binary that reads Claude Code transcripts on the machine where they live. Herdr's agents plugin sends it
to the agent's machine and runs it once per call (ADR 0011). It uses `std`, plus `serde` and `serde_json` (pinned) for
the two commands that read values, `usage` and `bind`; `follow` and `image` keep the file's bytes as they are. It runs on
Linux, macOS and Windows (x86-64); on Windows it also uses `windows-sys` (pinned; its file-system, process, security and
foundation parts only) to ask for a file's identity and for a process's creation time, state and user.

## Commands

Every argument is checked before anything is read. No value read from a file is used as a path or a command.

| Command | Does |
| --- | --- |
| `follow [--tick MS] ROOT SECONDS BUDGET (PATH WHERE)...` | The whole new lines of the transcripts, filtered, with their byte ranges. Waits for growth when every `WHERE` is an offset. |
| `usage ROOT PATH OFFSET [KEY...]` | The token totals of a transcript from an offset on, each message once, with where to resume. |
| `bind PID [ROOT]` | The session id and transcript path of a Claude Code process, or `no transcript yet <session id>`, or `can't tell`. |
| `image ROOT PATH START END` | The bytes of a range of a transcript, at most 4 MiB a call. |
| `subagents ROOT PATH` | One JSON line per sub-agent of a session, `{"agentId","toolUseId","finished"}`, read from its `<session>/subagents/agent-<id>.meta.json` files, newest first (at most the 500 newest, each a regular file of at most 64 KiB with a plain `toolUseId`); nothing when the session has no such folder. |

Any other command, including `serve`, is unknown: exit 2.

### follow

`WHERE` is an offset (a line start), optionally followed by `@` and the identity of the file the offset was read from
(`OFFSET@VOLUME:ID`, below), `tail:W` (the last `W` bytes) or `before:E:W` (the `W` bytes before the line
start `E`). `tail` and `before` answer at once and drop the first record when the window began inside a line. `SECONDS`
is at most 600; `BUDGET` (bytes of delivered text) is per file and stops the file after the line that crosses it.

`--tick MS`, a whole number from 10 to 1000 before the other arguments, is how often `follow` looks at its files while
it waits. The default is 20. Anything else (`9`, `1001`, `0`, `-5`, `20ms`, no value) is exit 2 with nothing written.

The answer is tab-separated records, one per line:

- `L idx start end text`: a delivered line; `end` is the byte after its newline;
- `F idx next size more first identity`: where the file continues, the size seen, whether the budget stopped it (1 or 0),
  where its first whole line starts (empty: none) and which file it is (`VOLUME:ID`, below);
- `S idx size`: the file is shorter than the offset asked, or is not the file the offset was read from.

The identity names the open file apart from its path and length: `VOLUME:ID`, each in hexadecimal (the helper writes it in lowercase and reads either case), the volume
up to 16 digits and the id up to 32 (wide enough for a 128-bit file id and a volume serial). On Unix they are the
device and the inode; on Windows they are the volume serial number and the 128-bit file id that
`GetFileInformationByHandleEx` gives (`FileIdInfo`), and a file system that has no file ids (FAT) makes `follow` exit 4. The reader keeps the identity of each `F` record and passes it back with the next offset. A
`WHERE` with an identity that is not that form is exit 2; `tail` and `before` take none, and an offset with no identity
(a first open) is not compared.

A file counts as replaced when its identity is not the one passed back with the offset, or, during the wait, is not the
one the call first looked at: another file was renamed over the transcript, between two calls or while one waited. The
first look's files stay open to the end of the call, so no new file at a path is given the old one's inode meanwhile.
`follow` then answers `S` with the new file's size, as it does for a file that shrank, whatever that size is, and the
reader starts again from the file's end (`tail`) rather than continuing the old offset in the new file. A file
rewritten in place shorter is `S` as before, and a file only appended to is read from the offset. A path removed during
the wait is exit 3. A file rewritten in place to a longer size keeps its identity and is read from the offset, which
yields wrong lines; Claude Code only appends to a transcript, so it does not do this. A file deleted and a new one
created may be given the inode number of the old when no call holds the old one open; between two calls that is not
told apart.

The filter reads text and never parses a value, so the bytes it keeps are the file's. It drops lines whose `type` is
bookkeeping (`api-request`, `api-request-blob`, `api-request-route`, `api-request-shape`, `atis-latch`, `last-prompt`,
`queue-operation`, `tools-used`) and `attachment` lines of nine known context kinds, but a dropped line whose top-level
`uuid` is a string leaves a stub with the line's byte range: `{"type":…,"uuid":…,"parentUuid":…,"logicalParentUuid":…}`,
each key only when the line has it (a null `parentUuid` or `logicalParentUuid` stays null; a value that is neither text nor
null, or text over 128 bytes, is left out, and a `uuid` that is not text or is over 128 bytes drops the line whole). The
lines after a dropped one name it as their parent, so the stub keeps them in their chain; it never holds the line's
content, and the budget counts its own size. A dropped line with no top-level `uuid` (`api-request`, `last-prompt`) leaves
nothing. It replaces a base64 image part, whatever the size of its data, by
`{"image":{"line","start","end","media_type","bytes"}}` with the byte range of the data (`image` reads it back). An image
part is Claude Code's compact `{"type":"image","source":{"type":"base64",…}}` with `media_type` then `data` (a person's
attachment) or `data` then `media_type` (the picture a tool returned), no other key and no other spacing. Pi's image
part is `{"type":"image","data":…,"mimeType":…}`: `type` first with the value `image`, then a non-empty base64 `data`
and a non-empty `mimeType` in either order, in any spacing and with any other keys (which the reference leaves out); the
reference's `media_type` is the `mimeType`. A part with either value missing, repeated or empty is not an image. It replaces any
other string over 64 KiB by `{"elided":{"line","start","end","bytes"}}`. A line with an unterminated string is
delivered unchanged.

### usage

Prints one JSON line: `messages`, `input_tokens`, `output_tokens`, `cache_creation_input_tokens`,
`cache_read_input_tokens`, `next` (where the next scan starts, after the last whole line) and `recent` (the last 64
message keys, oldest first, each `<message.id>:<requestId>`). A scan of the next file, or of the same file from `next`,
is given those keys (at most 64 as arguments) and never counts a key again.

The counting rules are those of JavaScript's `JSON.parse`, because the plugin reads the same lines in TypeScript:

- a count written `1.0` or `1e0` is 1; a count that is negative, fractional (`1.5`) or not a number counts nothing for
  that field, and the other fields of the line still count;
- a key written twice takes its last value;
- `usage` that is an array, a string, a number or null counts nothing for the line, and the line's key is not
  remembered, so a later line of the same message can count;
- a line without a `requestId` or a `message.id` of letters, digits and `_.-` is not counted;
- a count past the largest 64-bit integer stops at it.

### bind

Reads `<config folder>/sessions/<pid>.json` by name and answers only when every fact agrees. The answer is two lines,
the session id and then the transcript's path, or a single line, `no transcript yet <session id>` or `can't tell` (exit 0
in every case):

```
11111111-2222-4333-8444-555555555555
/home/me/.claude/projects/-work/11111111-2222-4333-8444-555555555555.jsonl
```

```
no transcript yet 11111111-2222-4333-8444-555555555555
```

The second form is printed only when every fact below agrees (the owner, the start time, the session file and a UUID
session id) and no project folder, or no `projects` folder at all, holds `<id>.jsonl` yet: a Claude Code started with a session id writes no transcript
before its first message. The caller asks again later and gets the two lines once the file exists.

- The config folder is `ROOT` when given (absolute, no control character). Without it, it comes from the process's own
  environment: `CLAUDE_CONFIG_DIR` when the process has it (it must be absolute; a relative or empty one is `can't
  tell`, never replaced by `HOME`), else `HOME` plus `/.claude`. Only those two variables are read, only from the first
  1 MiB of `/proc/<pid>/environ` (an entry the cap cuts is dropped; macOS reads them differently, below), only when `/proc/<pid>` belongs to the helper's own
  user, and they are never printed. `/proc/<pid>` is opened once and `stat` and `environ` are read through that open
  folder, so the owner check and the reads are about one process even if its pid is reused meanwhile. The config
  folder must be an absolute folder (no control character) with a `projects` folder, checked before any file under
  it is read.
- The session file's `pid` must be the asked one, its `procStart` must equal field 22 of `/proc/<pid>/stat` (on macOS,
  the `ps` start text, below; on Windows, the process's creation time, below), and its
  `sessionId` must be a UUID.
- A process can show a background job rather than a session of its own, and then the answer is the session of the
  job's worker, never the process's own. Two things show a job: a session file with a `parkedJobId` (a Claude Code
  client parked on the job keeps the `sessionId` it held before, with `kind` interactive), and no session file at all
  with the command line `<program> attach <job id>`, where the program's name is `claude` and the command line is
  those three arguments (a `claude attach` writes no session file; its command line is read from `/proc/<pid>/cmdline`,
  through the open folder, only for a process of the helper's own user, at most 64 KiB). A job id is 1 to 64 ASCII
  letters, digits or dashes; a `parkedJobId` that is anything else is `can't tell`. The worker is the one process of
  the helper's own user (each candidate's `/proc/<pid>` is opened once and its owner and `stat` read through it), among
  the pids of the process table (`/proc`'s numbered folders; on macOS `ps -A -o pid=,uid=`), whose `sessions/<pid>.json` (read by name, the folder never listed) has `kind` `bg`, that `jobId`,
  its own `pid` and a `procStart` that matches the process, and a UUID `sessionId`; its transcript is found as below,
  and `no transcript yet <worker's session id>` is told when it is not written yet. A job with no such process, or
  with more than one, is `can't tell`, and so is a candidate of another user, of another job, of `kind` interactive
  or whose start does not match (it is not counted). The table is read only when a process names a job; a plain Claude
  Code costs what it did before. On Windows there is no scan, so a parked or attached process is `can't tell`.
- The transcript is `<config folder>/projects/<folder>/<id>.jsonl`, read by name in each project folder of `projects`;
  a symlink as a project folder or as the transcript is not followed. A session with the file in two project folders,
  or with a file of that name that is not a plain transcript, or with a symlink among the project folders (which may
  hide it) or a project folder that cannot be opened, is `can't tell`; the caller asks again later. A session with no
  such file at all is `no transcript yet`, and so is one whose config folder has no `projects` folder, which a fresh
  config folder lacks until its first transcript. A `projects` that is a symlink or a file, or that cannot be read, is
  `can't tell`.
- A plugin that does not know the `no transcript yet` line reads it as an answer it did not expect, which it already
  treats as a temporary `can't tell` and asks again at its next ask, so a plugin and a helper of different versions
  still work together. The plugin of this version also asks again at its next ask, and tells the caller which session
  it is waiting for. (The older plugin answers a repeated ask from memory for up to 10 seconds first.)

#### On macOS

There is no `/proc`, so the same facts come from `ps` and `sysctl`, both for a process of the helper's own user only (any
other, or one that is not running, is `can't tell`):

- Owner and start: `/bin/ps -o uid=,lstart= -p PID`, run by absolute path with an argument array. The owner must be
  the helper's user, checked before the environment is read and again at every `ps` run. `procStart` must be the start
  text `ps` gives under any one of three settings, tried in this order until one matches: (1) `LC_ALL=C` and
  `TZ=UTC`; (2) `LC_ALL=C` and the process's own `TZ`; (3) the process's own `LC_ALL`, `LC_TIME`, `LANG` and `TZ`.
  `ps` runs with only the variables of the setting, so one the process does not have is absent, never inherited from
  the helper. The texts are compared word for word with runs of spaces counted as one (`ps` pads a one-digit day with
  two spaces); a second off is `can't tell` under every setting. The owner is read through `ps` and the start time as
  text, rather than from `sysctl`'s `kinfo_proc`, because that structure's offsets cannot be checked without a Mac.
- Environment: `sysctl` `KERN_PROCARGS2` (`{CTL_KERN, 49, pid}`) is first asked how many bytes the process's arguments
  and environment take, then read in a buffer of exactly that size. The most it will read is `ARG_MAX` (1 MiB) plus the
  4 bytes of the argument count. The kernel refuses a `KERN_PROCARGS2` read of more than that with `EINVAL` (xnu
  `bsd/kern/kern_sysctl.c`, `sysctl_procargsx`), which is why the size is asked first and a buffer larger than it is
  never offered; a process with more is `can't tell`. The arguments are skipped and only the
  first 1 MiB of the environment is read, as on Linux (an entry the cap cuts is dropped), keeping only
  `CLAUDE_CONFIG_DIR`, `HOME`, `TZ`, `LC_ALL`, `LC_TIME` and `LANG` (a name that only starts with one of them, such as
  `LANGUAGE`, is not), never printed. The last four are read even when `ROOT` is given, because the start text depends
  on them. A process whose `argv[0]` is empty loses its first environment entry, which fails safe; Claude Code's is never
  empty. The two calls into the system's C library (`sysctl` and `getuid`) are the crate's only `unsafe` code, declared
  by hand because the crate has no `libc` dependency.
- The process table is `/bin/ps -A -o pid=,uid=` (absolute path, argument array, empty environment), keeping the helper's own
  user's lines; the arguments of a process with no session file are read with the same `KERN_PROCARGS2` call, owner
  checked first, for `<program> attach <job id>` only. Each worker candidate then goes through the owner and start
  checks above.
- The config folder and everything after it work as on Linux.

A system binary such as `/bin/sleep` hands over its environment like any other process of the same user (a step test
of `bind_macos` asserts it on a macOS runner).

Not tested: whether the shipped Claude Code binary is restricted. The XNU reading is that the kernel leaves the
environment of a restricted (`CS_RESTRICT`) process out of the buffer, and then binding without a `ROOT` would answer
`can't tell` for it. To check on a Mac, run `codesign -dv --verbose=4 "$(command -v claude)"` and look at the `flags`
line: `0x800` is restrict.

Premise, not yet checked against a real macOS session file: Claude Code writes `procStart` there as the text of
`ps -o lstart=` for its own pid (for example `Mon Nov 23 05:12:03 2026`), written under one of the three settings above.
That it is this text is taken from two third-party projects that read the same file (kt81/banto issue 6,
minchenlee/flockbook pull request 34); which locale and zone it is written in is not known (banto's issue guesses
`LC_ALL=C TZ=UTC` from strings in the Linux and Windows binaries, while a Mac's own `ps` prints in the inherited locale
and zone), hence the three. If a real file matches none of them, macOS binding answers `can't tell` for every process
until the settings are changed.

Where the tests run: the parsers (the `KERN_PROCARGS2` buffer, the `ps` line, the start comparison) are plain unit tests
that run everywhere. The macOS code is also tested one step at a time on a real process (in `bind_macos`): what `ps` prints and how it is read,
the owner, what `sysctl` answers, the argument count and path at the start of its buffer, the variables in it, and the
whole `start_and_root`, so a failing run names the step. The `bind` tests of `tests/cli.rs` and `tests/hardening.rs`
use a child (`sleep` on Linux, the test program run again to hold still on macOS, so that no binary outside the build is
needed) and its start as
the system reports it (field 22 of `stat` on Linux, `ps -o lstart=` on macOS); the `/proc` stand-in tests and the test
that starts a process with over 1 MiB of environment are Linux only (the macOS cap is a unit test). They run on `ubuntu-24.04` and `macos-15` in `.github/workflows/helper.yml` for every
pull request and push to `main` that touches the helper, and on all five targets in the release workflow. The same workflow runs
the tests on `windows-2025`, where the `bind` tests use a child (the test program run again to hold still) and its creation
time read with `GetProcessTimes` (the config folder from the helper's own `CLAUDE_CONFIG_DIR`, from `USERPROFILE`, and
from a `ROOT` argument; neither variable, a relative one, a creation time one tick off either way, another `pid` in the
file, a process that exited while its handle was open, and a process of another user, where the user SID is changed by a
bit, are `can't tell`); the comparison of the creation time and the choice of the config folder are plain unit tests that
run everywhere. The `/proc` stand-in tests and the macOS tests are skipped there; the symlink tests there
use real symlinks (the runner is an administrator) and a junction test uses `mklink /J`.

#### On Windows

The same facts come from the Windows API, for a process of the helper's own user only (any other, one that is not
running, or one the helper is not allowed to query, is `can't tell`):

- Process: `OpenProcess` with `PROCESS_QUERY_LIMITED_INFORMATION` and nothing more. The process must still be running
  (`GetExitCodeProcess` says `STILL_ACTIVE`, before and after its time is read: a handle keeps an exited process
  readable, so a process that exited while the handle was open is `can't tell`). Its token is opened with
  `OpenProcessToken`, its user SID read with `GetTokenInformation` (`TokenUser`) and compared with the helper's own
  with `EqualSid`. The SID is read only after its 8-byte header is checked to lie inside the buffer the call filled, and
  its length is checked to end inside it too (a plain function, tested on every system). Every handle is closed on every path. A call that fails, such as the access denied that an elevated
  Claude Code gives, is `can't tell`.
- Start: `procStart` must be the process's creation time as `GetProcessTimes` gives it: the raw `FILETIME` (100 ns ticks
  since 1601) as one unsigned decimal number, compared as text, so a value off by one tick, empty, signed, with a leading
  zero or a space, not a number, or over the largest 64-bit integer is `can't tell`.
- Config folder: `ROOT` when given. Without it, the helper's own environment: `CLAUDE_CONFIG_DIR` when it has it (it must
  be absolute; a relative or empty one is `can't tell`, never replaced by `USERPROFILE`), else `USERPROFILE` plus
  `\.claude`; neither set is `can't tell`. No other process's environment or memory is read, because no documented
  call returns it; so a Claude Code started with a `CLAUDE_CONFIG_DIR` that only its own shell had is `can't tell`
  unless the caller gives `ROOT`. The `\` is the system's own separator, as everywhere in the helper.
- The transcript and everything after it work as on Linux.

Premise, taken from another project that reads the same file and checked there on a real machine (kt81/banto,
`crates/banto-io/src/status/probe.rs`: the three live `sessions/<pid>.json` `procStart` values were bit-for-bit equal to
their processes' creation FILETIMEs), not yet checked against the shipped Claude Code here: if a real file does not
match, Windows binding answers `can't tell` for every process.

`PID` is a plain number from 1 to 4194304 (Linux's largest `pid_max`, which also covers macOS), or on Windows, where a process id is a
32-bit number, from 1 to 4294967295; anything else, or a `ROOT` that is not absolute, is exit 2.

## Paths

A transcript path must be `ROOT/<folder>/<uuid>.jsonl` or `ROOT/<folder>/<uuid>/subagents/agent-<id>.jsonl`, with no
control character, under an absolute `ROOT` that exists. A name that does not have that shape, including any path with
`..`, is exit 2. The parts are told apart by the system's own separator, `/` on Unix and `\` on Windows, so the same check
serves both: on Windows a path written with `/` is not under a root written with `\` and is exit 2, and a `\` on Unix is
part of a name.

The path is resolved again every time a file is opened, including every look while `follow` waits: it must still resolve
under the root to a path of one of those two shapes (relative to the root's real path) and be a regular file, and the
open refuses a symlink as the last name (`O_NOFOLLOW`) and never waits on a named pipe (`O_NONBLOCK`). On Windows the open
refuses a reparse point as the last name (`FILE_FLAG_OPEN_REPARSE_POINT`, then `FILE_ATTRIBUTE_REPARSE_POINT` on the opened
file), which covers a symlink and a junction, as exit 3; a folder on the way that is a reparse point is resolved first and
refused when it leaves the root. The refusal covers every reparse point, so a file that Windows marks as one for another
reason (a cloud-sync placeholder, for example) is refused too; a transcript under Claude Code's config folder is not expected
to be one, and this is a known limit. A file or a folder
swapped for a symlink that leaves the root after the call started ends the call with exit 3 and reads nothing from the
target. A symlink that stays under the root is followed only when it points to another transcript of the same shape; one that
points to any other file under the root is exit 3.

## Exit codes

- 0: answered;
- 2: an argument was refused before anything was read;
- 3: a path is missing, is not a regular file, is a symlink or (on Windows) a reparse point at its last name, or once
  symlinks are resolved leaves the root or is not a transcript's name;
- 4: an I/O error after the arguments were accepted.

## Build and test

```sh
cargo test --locked --manifest-path src/plugins/agents/helper/Cargo.toml
cargo clippy --locked --manifest-path src/plugins/agents/helper/Cargo.toml --all-targets -- -D warnings
cargo build --locked --release --manifest-path src/plugins/agents/helper/Cargo.toml
```

The tests drive the built binary with arguments in and output and exit status out (`tests/cli.rs`), and against files
that change under it and the usage counting rules (`tests/hardening.rs`). `target/` is not committed.

## What ships and where it is installed

A release builds the binary on a runner of each OS and CPU, after `cargo test --locked` passes there on the same target
(`.github/workflows/release.yml`, job `helper`, Rust 1.99.1):

| Target | Runner |
| --- | --- |
| `x86_64-unknown-linux-musl` | `ubuntu-24.04` |
| `aarch64-unknown-linux-musl` | `ubuntu-24.04-arm` |
| `x86_64-apple-darwin` | `macos-15-intel` |
| `aarch64-apple-darwin` | `macos-15` |
| `x86_64-pc-windows-msvc` | `windows-2025` |

The Linux targets and the Windows one are linked statically (`-C target-feature=+crt-static`, so the `.exe` needs no Visual C++
runtime); only x86-64 is built for Windows. The release places the binaries in
`build/agents/helper/<target>/reader-helper` (`reader-helper.exe` for Windows, with no mode set) at the repository root and
writes `build/agents/helper/manifest.json`, which names each binary by its target, the `.exe` under `x86_64-pc-windows-msvc`:

```json
{ "version": "0.1.0", "binaries": { "<target>": { "sha256": "…", "size": 436120 } } }
```

The npm package ships `build/agents/helper/` only, never the crate's sources or `target/`; `build/` is built and never committed.
`bin/install-files` of the agents plugin checks every binary against the manifest (sha256 and size), then copies them to

```
<app home>/helpers/reader-helper/<version>/<target>/reader-helper        (mode 0755)
<app home>/helpers/reader-helper/<version>/x86_64-pc-windows-msvc/reader-helper.exe    (no mode set)
<app home>/helpers/reader-helper/<version>/manifest.json
```

A target's folder holds `reader-helper` or, for the Windows target, `reader-helper.exe`; the install checks and copies whichever
is there under its own name, and the package ships both patterns (`build/agents/helper/*/reader-helper` and
`build/agents/helper/*/reader-helper.exe`).

A mismatch, a manifest that names a target `build/agents/helper/` lacks or a binary it does not list refuses the whole install before
anything is written, as does a symlink anywhere under `<app home>/helpers/`. The version folder is built beside its final
place and swapped in whole, so a failed copy leaves the earlier folder or none, never a mix. A `build/agents/helper/` with no binary installs the mods and says no helper was installed. `--without agents`
installs none. Nothing goes under `<app home>/mods/`, which Herdr loads.

For development, `sh bin/build` builds this machine's target with its own cargo into `build/agents/helper/<target>/` (cargo's own
files go to `build/agents/helper-target/`, so nothing built is written under `src/plugins/`) and writes the
manifest for the binaries `build/agents/helper/` holds: the musl target of the host's CPU when its standard library is installed
(`rustup target add x86_64-unknown-linux-musl`), otherwise the host's target. `bin/build --manifest` rewrites only the
manifest. `npm run install:files` in the agents plugin runs the build when cargo is on `PATH` and otherwise installs
without a helper, saying so.

## How the plugin runs it

The plugin's helper runner (`src/plugins/agents/src/helper/runner.ts`) runs the helper once per call. On this computer it
starts the binary the installer put in the app home, as a program of its own. On another machine it first checks the
copy in the user's own folder, and when there is none (or it differs) sends the binary for that machine's system and CPU
beside the terminal with `hc put`, checks its sha256 against the manifest, installs it and runs it. What the runner asks
a machine for its system and CPU, and how it installs there, depends on the system.

### On a Unix machine (Linux and macOS)

`uname -s -m` is started as a program of its own, and the install, check and run are `sh -c` scripts, which take every
value as an argument and never as text. The binary lives in `$HOME/.cache/herdr-workspaces/reader-helper/<version>-<first
16 digits of its sha256>/reader-helper`, in folders that only the user can open.

### On a Windows machine (x86-64)

Nothing is run through a shell: `exec` starts a program directly, so the runner starts `powershell.exe` and the helper
itself, never `cmd.exe` or `sh`.

- **System and CPU.** `uname` is tried first; where it cannot start, fails, or is the Unix shell that comes with Git for
  Windows (it answers `MINGW…`, `MSYS…` or `CYGWIN…`) or another Windows port (`Windows_NT`, `WindowsNT`), `powershell.exe` is asked for `$env:OS` and the operating
  system's architecture. `Windows_NT X64` has the `x86_64-pc-windows-msvc` binary; any other answer, ARM64 included, is "can't
  read conversations on this machine". Herdr's `hc` reports no system, which is why the runner asks.
- **Passing values.** The script of every PowerShell exec is a constant text, given after `-Command`. PowerShell reads
  everything after `-Command` as more script text, so a value (a path with a space or an apostrophe, a `$`, a backtick,
  a leading dash) is never given as itself: each arrives as `v` and the hexadecimal digits of its UTF-8 bytes, which the
  language reads as one plain word, and the script turns it back into text. A script prints a path the same way.
- **Where it lives.** `%LOCALAPPDATA%\herdr-workspaces\reader-helper\<version>-<first 16 digits of its sha256>\reader-helper.exe`.
  The install resets the access to the `reader-helper` folder and the version folder with `icacls /reset`, then gives each
  `/inheritance:r /grant:r` for the user and SYSTEM only, both with full control inherited by what is inside.
- **Check, one exec.** Prints the binary's path and exits 0 when none of the folders on the way or the file is a symlink or
  junction, the owner is the user, SYSTEM or the administrators, the two folders have no entry but the user's and SYSTEM's
  with inheritance off, the file has none but theirs, and `Get-FileHash` gives the sha256 the manifest lists. Otherwise it
  exits 97 (not installed) or 99 (it could not tell, saying why on standard error). It writes nothing.
- **Run, another exec.** The helper is started at the path the check printed, with the helper's arguments as they are. Later
  runs start it at once, with no check, until a start fails, which asks for a check again. The time between the check and
  the run is safe because only the user and SYSTEM can write the folder.
- **Install, one exec after the send.** The landed path from `hc put --json` has to be a drive path (`C:\…` or `C:/…`, not
  `C:name` or a UNC path). The script copies the landed file to a temporary name inside the restricted folder, checks the
  copy with `Get-FileHash`, and moves it into place; then the helper is started as above. It exits 96 for another hash and
  99 for a landed path that is no drive path, a link in the way, a folder of another user or a file it cannot write. The
  landed file and the temporary file are removed in every case, and nothing is placed after a failure.

The PowerShell and `icacls` commands are tested for real on `windows-2025` (job `windows-scripts` in
`.github/workflows/helper.yml`, file `src/plugins/agents/tests-heavy/helper/windows-scripts.test.ts`, which a Unix machine skips):
a matching hash installs and runs a stand-in program, a differing one is refused with nothing left, a folder or landing
path with a space and an apostrophe works, a copy whose bytes changed or a folder opened to another account is replaced and
closed again, a junction in the way is refused, and the folders list only the user and SYSTEM with no inherited entry.

The plugin sends a pid above Linux's largest (4194303) to the helper only when the terminal's machine is a Windows one.
