# reader-helper

A small Rust binary that reads Claude Code transcripts on the machine where they live. Herdr's agents plugin sends it
to the agent's machine and runs it once per call (ADR 0011). It uses `std`, plus `serde` and `serde_json` (pinned) for
the two commands that read values, `usage` and `bind`; `follow` and `image` keep the file's bytes as they are.

## Commands

Every argument is checked before anything is read. No value read from a file is used as a path or a command.

| Command | Does |
| --- | --- |
| `follow [--tick MS] ROOT SECONDS BUDGET (PATH WHERE)...` | The whole new lines of the transcripts, filtered, with their byte ranges. Waits for growth when every `WHERE` is an offset. |
| `usage ROOT PATH OFFSET [KEY...]` | The token totals of a transcript from an offset on, each message once, with where to resume. |
| `bind PID [ROOT]` | The session id and transcript path of a Claude Code process, or `can't tell`. |
| `image ROOT PATH START END` | The bytes of a range of a transcript, at most 4 MiB a call. |

Any other command, including `serve`, is unknown: exit 2.

### follow

`WHERE` is an offset (a line start), `tail:W` (the last `W` bytes) or `before:E:W` (the `W` bytes before the line
start `E`). `tail` and `before` answer at once and drop the first record when the window began inside a line. `SECONDS`
is at most 600; `BUDGET` (bytes of delivered text) is per file and stops the file after the line that crosses it.

`--tick MS`, a whole number from 10 to 1000 before the other arguments, is how often `follow` looks at its files while
it waits. The default is 20. Anything else (`9`, `1001`, `0`, `-5`, `20ms`, no value) is exit 2 with nothing written.

The answer is tab-separated records, one per line:

- `L idx start end text`: a delivered line; `end` is the byte after its newline;
- `F idx next size more first`: where the file continues, the size seen, whether the budget stopped it (1 or 0) and
  where its first whole line starts (empty: none);
- `S idx size`: the file is shorter than the offset asked.

The filter reads text and never parses a value, so the bytes it keeps are the file's. It drops lines whose `type` is
bookkeeping (`api-request`, `api-request-blob`, `api-request-route`, `api-request-shape`, `atis-latch`, `last-prompt`,
`queue-operation`, `tools-used`) and `attachment` lines of nine known context kinds; it replaces a base64 image part by
`{"image":{"line","start","end","media_type","bytes"}}` with the byte range of the data (`image` reads it back), and any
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
the session id and then the transcript's path, or the single line `can't tell` (exit 0 either way):

```
11111111-2222-4333-8444-555555555555
/home/me/.claude/projects/-work/11111111-2222-4333-8444-555555555555.jsonl
```

- The config folder is `ROOT` when given (absolute, no control character). Without it, it comes from the process's own
  environment: `CLAUDE_CONFIG_DIR` when the process has it (it must be absolute; a relative or empty one is `can't
  tell`, never replaced by `HOME`), else `HOME` plus `/.claude`. Only those two variables are read, only from the first
  1 MiB of `/proc/<pid>/environ` (an entry the cap cuts is dropped; macOS reads them differently, below), only when `/proc/<pid>` belongs to the helper's own
  user, and they are never printed. `/proc/<pid>` is opened once and `stat` and `environ` are read through that open
  folder, so the owner check and the reads are about one process even if its pid is reused meanwhile. The config
  folder must be an absolute folder (no control character) with a `projects` folder, checked before any file under
  it is read.
- The session file's `pid` must be the asked one, its `procStart` must equal field 22 of `/proc/<pid>/stat` (on macOS,
  the `ps` start text, below), and its
  `sessionId` must be a UUID.
- The transcript is `<config folder>/projects/<folder>/<id>.jsonl`, read by name in each project folder of `projects`;
  a symlink as a project folder or as the transcript is not followed. A session with no transcript yet, or with the
  file in two project folders, is `can't tell`; the caller asks again later.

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
  4 bytes of the argument count, which is also the most the kernel accepts; a process with more is `can't tell`. The arguments are skipped and only the
  first 1 MiB of the environment is read, as on Linux (an entry the cap cuts is dropped), keeping only
  `CLAUDE_CONFIG_DIR`, `HOME`, `TZ`, `LC_ALL`, `LC_TIME` and `LANG` (a name that only starts with one of them, such as
  `LANGUAGE`, is not), never printed. The last four are read even when `ROOT` is given, because the start text depends
  on them. A process whose `argv[0]` is empty loses its first environment entry, which fails safe; Claude Code's is never
  empty. The two calls into the system's C library (`sysctl` and `getuid`) are the crate's only `unsafe` code, declared
  by hand because the crate has no `libc` dependency.
- The config folder and everything after it work as on Linux.

The first run on a Mac answered `can't tell` whenever the config folder was not given. Two causes are recorded, both
from the review's reading of the XNU source, and the run that passed changed both at once:

- The read was first made with a buffer of 1 MiB plus 64 KiB. That is over `ARG_MAX` plus 4, which the kernel refuses
  with `EINVAL` for every process (the reading of the XNU source by the review of this slice).
- The kernel leaves the environment out of the buffer of a restricted process (`CS_RESTRICT`, a code-signing flag;
  `omit_env_vars` in XNU, again by that reading) and a system binary such as `/bin/sleep` is likely to be one. That is an
  inference, which a step test of `bind_macos` records: it names the variables a `/bin/sleep` child was given and
  asserts none is in its buffer. It is why the `bind` tests do not use a system binary as the stand-in for Claude Code.

Open risk: if the Claude Code binary that is shipped were `CS_RESTRICT`, binding without a `ROOT` would answer `can't
tell` for it, because its environment could not be read. To check on a Mac, run
`codesign -dv --verbose=4 "$(command -v claude)"` and look at the `flags` line: `0x800` is restrict. Binding with a
`ROOT` does not read the environment for the folder and is not affected, though it still reads `TZ` and the locale
variables for the start text (and finds them absent if they are withheld).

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
use a child (`sleep` on Linux, the test program run again to hold still on macOS, as Claude Code is not a system
binary) and its start as
the system reports it (field 22 of `stat` on Linux, `ps -o lstart=` on macOS); the `/proc` stand-in tests and the test
that starts a process with over 1 MiB of environment are Linux only (the macOS cap is a unit test). They run on `ubuntu-24.04` and `macos-15` in `.github/workflows/helper.yml` for every
pull request and push to `main` that touches the helper, and on all four targets in the release workflow.

`PID` is a plain number from 1 to 4194304; anything else, or a `ROOT` that is not absolute, is exit 2.

## Paths

A transcript path must be `ROOT/<folder>/<uuid>.jsonl` or `ROOT/<folder>/<uuid>/subagents/agent-<id>.jsonl`, with no
control character, under an absolute `ROOT` that exists. A name that does not have that shape, including any path with
`..`, is exit 2.

The path is resolved again every time a file is opened, including every look while `follow` waits: it must still resolve
under the root to a path of one of those two shapes (relative to the root's real path) and be a regular file, and the
open refuses a symlink as the last name (`O_NOFOLLOW`) and never waits on a named pipe (`O_NONBLOCK`). A file or a folder
swapped for a symlink that leaves the root after the call started ends the call with exit 3 and reads nothing from the
target. A symlink that stays under the root is followed only when it points to another transcript of the same shape; one that
points to any other file under the root is exit 3.

## Exit codes

- 0: answered;
- 2: an argument was refused before anything was read;
- 3: a path is missing, is not a regular file, or once symlinks are resolved leaves the root or is not a transcript's name;
- 4: an I/O error after the arguments were accepted.

## Build and test

```sh
cargo test --locked --manifest-path plugins/agents/helper/Cargo.toml
cargo clippy --locked --manifest-path plugins/agents/helper/Cargo.toml --all-targets -- -D warnings
cargo build --locked --release --manifest-path plugins/agents/helper/Cargo.toml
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

The Linux targets are linked statically (`-C target-feature=+crt-static`). The release places the four binaries in
`build/agents/helper/<target>/reader-helper` at the repository root and writes `build/agents/helper/manifest.json`:

```json
{ "version": "0.1.0", "binaries": { "<target>": { "sha256": "…", "size": 436120 } } }
```

The npm package ships `build/agents/helper/` only, never the crate's sources or `target/`; `build/` is built and never committed.
`bin/install-files` of the agents plugin checks every binary against the manifest (sha256 and size), then copies them to

```
<app home>/helpers/reader-helper/<version>/<target>/reader-helper    (mode 0755)
<app home>/helpers/reader-helper/<version>/manifest.json
```

A mismatch, a manifest that names a target `build/agents/helper/` lacks or a binary it does not list refuses the whole install before
anything is written, as does a symlink anywhere under `<app home>/helpers/`. The version folder is built beside its final
place and swapped in whole, so a failed copy leaves the earlier folder or none, never a mix. A `build/agents/helper/` with no binary installs the mods and says no helper was installed. `--without agents`
installs none. Nothing goes under `<app home>/mods/`, which Herdr loads.

For development, `sh bin/build` builds this machine's target with its own cargo into `build/agents/helper/<target>/` (cargo's own
files go to `build/agents/helper-target/`, so nothing built is written under `plugins/`) and writes the
manifest for the binaries `build/agents/helper/` holds: the musl target of the host's CPU when its standard library is installed
(`rustup target add x86_64-unknown-linux-musl`), otherwise the host's target. `bin/build --manifest` rewrites only the
manifest. `npm run install:files` in the agents plugin runs the build when cargo is on `PATH` and otherwise installs
without a helper, saying so.
