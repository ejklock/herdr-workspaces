# Conversation readers measured in Docker

Generated Claude Code and Pi transcripts, and a harness that measures any conversation reader against a control
reader, on this machine and on a machine reached over SSH with added latency. Every number comes with its run count,
its spread and what bounds it.

```sh
node --test test/perf                        # the generator's shapes and the follow arms' parity with the reference
sh test/perf/run.sh control tail-window      # measure both reference readers on every scenario
sh test/perf/run.sh control tail-window test/perf/arms/sh-follow.mjs test/perf/arms/rust-follow.mjs
sh test/perf/run.sh control test/perf/arms/rust-follow.mjs test/perf/arms/rust-follow.mjs#createReaderTick20 test/perf/arms/push.mjs
```

Results go to `$PERF_OUT/results-<date>.md`, with every run's raw numbers in `results-<date>.json` beside it (an object:
`runs`, `usage`, `send`, `parity`, `trips`); the
generated transcripts go to `$PERF_OUT/data`. `PERF_OUT` defaults to `/tmp/claude-<uid>/perf`, outside the repository.
Settings: `PERF_ROUNDS` (10), `PERF_SECONDS` (8 s of writing a run), `PERF_RATE` (8 lines a second to each file),
`PERF_DELAY` (50ms), `PERF_SCENARIOS` (`short,long,subagents`), `PERF_USAGE_ROUNDS` (5 first usage scans of the long
session per method and machine), `PERF_SEND_RUNS` (10 first sends of the binary per machine), `PERF_HELPER_CRATE`
(the Rust crate's folder, outside the repository), `PERF_CPUS_LOCAL` (4-7) and `PERF_CPUS_REMOTE` (8-11), the cores
the two containers are pinned to (`--cpuset-cpus`), and `PERF_LOAD_WAIT` (1800 s), the longest the run waits for the
host's one-minute load average to fall below half its cores. Docker does not keep other work off the pinned cores; the
results give the cores, what the wait found, and the load average at the start and end of every round.

## What runs where

- `Dockerfile` builds the image `herdr-perf`: `ubuntu:24.04` by tag and digest, apt from a dated snapshot.ubuntu.com
  snapshot, Node 22.11.0 and herdr-core 0.1.23 checked by sha256 (the agents harness's pins), an SSH server and
  client, and `tc` (iproute2).
- `run.sh` starts two containers on their own network `herdr-perf-net`: `herdr-perf-local`, the reading machine, and
  `herdr-perf-remote`, reached over SSH with a key made inside the reading container for that run alone. No key or
  login of the host enters either container. The remote container gets `NET_ADMIN` for its own interface only, and
  `tc qdisc add dev eth0 root netem delay 50ms` delays every packet it sends. The reading container adds it with
  `hc machine add herdr-perf-remote --name remote`. Both containers and the network are removed when the run ends.
- The Dockerfile's other stages build the artifacts the follow arms need, into `$PERF_OUT/artifacts` (`run.sh` builds
  it when an arm needs it and it is missing, its sha256 differs from the build file's `sha256:` line, or it was built from other crate sources than the crate holds now, by comparing
  the sources' hash with the build file's `crate:` line; `sh test/perf/run.sh build` builds it, and the evidence record
  says whether the binary was rebuilt or reused and whether the hashes match):
  `helper-artifact` compiles the Rust helper static for `x86_64-unknown-linux-musl` in `rust:1.99.1-alpine` pinned by
  digest (`--locked`, `crt-static`) and writes `reader-helper` and `reader-helper.build.txt` (command, image, tool
  versions, source hash, binary sha256). It is not committed; `test/perf` is not shipped. The tests and `measure.mjs` read it
  from `PERF_ARTIFACTS` (default `/tmp/claude-<uid>/perf/artifacts`).
- `measure.mjs` runs inside the reading container. Each run is a fresh worker process holding one reader. Its
  transport is the mod's `exec(cmd, args, {on, timeout})`, run as `hc exec [--on remote] --timeout s -- cmd args`,
  so "local" reads through the reading container's own herdr-core and "ssh" through the remote one.

## Scenarios

`generate.mjs` writes each scenario from a seed; the same seed always writes the same bytes (its own sfc32 generator,
and PNGs built from stored deflate blocks, so no zlib build changes them).

- `short`: one turn of Claude Code: the prompt, one tool call and its result, the reply, `cost-state`; about 30 lines.
- `long`: about 50,000 lines and 200 MB: about 1,250 turns of one to eight tool calls, a pasted PNG every 25th prompt
  (about 50, each 170 to 690 KB of PNG, a third more in base64), a tool output of 1.5 to 3 MB every 240th tool call
  (Claude Code keeps the output twice, in the tool result and in `toolUseResult`, so those lines are 3 to 6 MB), the
  other outputs 0.2 to 13 KB.
- `subagents`: a main transcript whose assistant launches ten background `Agent` calls (one message written as ten
  lines repeating its id and usage), and ten `<session>/subagents/agent-<id>.jsonl` files, each with a running
  `.meta.json` (no `finished` key yet).
- Pi `short` and `long` (`--agent pi`) are written too; the tests check Pi `short`'s key sets and chain, not Pi
  `long`, which is about 50,000 lines and 370 MB, larger than Claude Code's. The harness measures the Claude Code
  scenarios.

The line shapes follow the transcripts Claude Code 2.1.351 and Pi 0.73.1 wrote in the agents harness
(`test/agents`): each Claude Code line type carries the same keys as the real one (the tests compare them with the
key sets of the real `claude.jsonl` and `pi.jsonl`, kept in `fixtures/key-sets.json`; key names only, no transcript
text, id, path or value; `node test/perf/fixtures/extract-key-sets.mjs` rewrites it from fresh captures), the
conversation lines chain by `uuid`/`parentUuid` (Pi: `id`/`parentId`), and around every request sit the bookkeeping lines Claude Code writes for it (`api-request`, `atis-latch`,
`api-request-route`, `last-prompt`, `queue-operation`, `tools-used`, attachments). The sub-agent's first line and its
`.meta.json` carry the keys Claude Code 2.1.351 wrote for a background `Agent` call; that every later sub-agent line
carries `agentId` and `isSidechain: true` is an inference. Values are synthetic: text from a word list, tool output
shaped like a test log, noise PNGs.

`node generate.mjs append --dir <scenario folder> --seconds 8 --rate 8 --seed 2` appends to every file of a scenario
at once, continuing each chain from the leaf its manifest names, and prints each conversation line written with the
time it landed. The harness runs it on the files' machine (`hc exec`, with `--on remote` for ssh) and truncates the
files back to their generated size after each run.

## The readers

A reader is a module exporting `createReader({exec, put, files, on, interval, stats, root})` that returns:

- `open()`: the latest turns of every file;
- `follow()`: waits until the files grow and returns the new turns (an empty list once closed);
- `page(file)`: the turns just before the earliest one the file showed;
- `close()`: ends a pending `follow()`; it may return a promise, which the worker awaits before it reports.

A reader may also have `timings()`, whose figures the results report (the push arm's first connection), and a module may
export `ARMS` (`{kind, lookStepMs}` for each reader it exports), which the table of delays quotes as what bounds them.

`root` is the scenario's folder (the follow arms only read files under it) and `put(path, bytes, {on})` writes a file on the
machine (`hc file write`, since `hc put` needs a terminal). A turn is `{file, id, role}`. `stats.parseMs` is where a reader may add the time it spends turning bytes into turns,
so the table can tell parse from transfer.

A reader anywhere in the repository becomes an arm by its path from the repository root: `run.sh` mounts the whole
repository read-only in the containers, and `measure.mjs` loads the module's `createReader`. To take another export
of the module, add `#name`:

```sh
sh test/perf/run.sh control src/plugins/agents/src/follow/reader.mjs
sh test/perf/run.sh control test/perf/control-reader.mjs#createTailWindowReader
```

`control` and `tail-window` stay short names.

## The follow arms

Two arms follow a transcript the way a reader of an agent's machine would: one exec per machine that waits (at most
15 s, at most one exec every 100 ms) until a file grows, and answers with whole new lines and their byte ranges, so
a split line arrives once, whole. They share one filter, written once as the reference in `arms/elide-reference.mjs`
and reimplemented by each arm; `arms.test.mjs` holds each arm to it, byte for byte, on the short, sub-agents and
long scenarios and on an appended range.

- `arms/sh-follow.mjs` sends `arms/follow.sh`, POSIX sh and awk, as `sh -c` each time. It needs no install on the machine.
- `arms/rust-follow.mjs` sends a static binary once (`hc file write`, kept under
  `~/.cache/herdr-workspaces/reader-helper/<version>-<sha>/`) and runs it. Every call is one `sh -c` exec that resolves
  the path from `$HOME` and runs the binary with the arguments as positional parameters; a runner's first call also
  checks the binary's sha256 inside that exec, and when the copy is missing or differs it is sent and the call repeated. The crate (`reader-helper`, outside the
  repository) uses `serde` and `serde_json`, pinned, only for `usage` and `bind`, which read typed fields; `follow`
  and `image` use std alone because the filter must keep every byte it does not replace, which a re-serialised value
  would not.

An arm that wrote the shell arm's loop with Effect 4.2.0 was measured in Node against the others; it left the harness
because the agent's machine runs the Rust helper and the plugin does not use Effect now. The numbers and the reason are in
ADR 0011 of issue 0038's plugin decision,
`docs/adr/0011-the-agents-plugin-runs-a-rust-helper-on-the-agent-s-machine.md`, on the branch that holds the agents plugin.

The wire contract, `follow ROOT SECONDS BUDGET (PATH WHERE)...`: `WHERE` is an offset, `tail:W` or `before:E:W`. The
answer is tab-separated records: `L idx start end text`, `F idx next size more first`, `S idx size` (the file is shorter
than the offset). It waits only when every `WHERE` is an offset; `tail` and `before` answer at once. The budget is per
file. Exit codes: 0 answered; 2 refuses an argument before anything is read; 3 is a path outside the root or missing;
4 is an I/O error after the arguments were accepted. The sh arm exits 0, 2 or 3 on purpose, and any other failure exits with the failing command's own status (usually 1); the Rust
helper exits 0, 2, 3 or 4.
A path must be `ROOT/<folder>/<uuid>.jsonl` or `ROOT/<folder>/<uuid>/subagents/agent-<id>.jsonl`, with no control
character, and resolve (symlinks too) inside the root. The Rust helper also has `usage ROOT PATH OFFSET [KEY...]` (one JSON
line: the usage of each message once, keyed by message id and request id, with where to resume), `bind` (a session id
from a process's start time and `sessions/<pid>.json`, or "can't tell") and `image ROOT PATH START END` (a byte range).

The filter reads text only: it never parses a value, so the bytes it keeps are the file's. It drops lines whose
`type` is bookkeeping (`api-request`, `api-request-blob`, `api-request-route`, `api-request-shape`, `atis-latch`,
`last-prompt`, `queue-operation`, `tools-used`) and `attachment` lines of nine known context kinds; it replaces a base64
image part by `{"image":{"line","start","end","media_type","bytes"}}` with the byte range of the data, and any other
string value over 64 KiB by `{"elided":{"line","start","end","bytes"}}`. Limits: the image rule needs Claude Code's key
order, a huge value that is not a string is not elided, and a line with an unterminated string is delivered unchanged.

`rust-follow.mjs#createReaderTick20` is the Rust arm with `--tick 20` on every `follow`, so the helper looks every 20 ms
instead of every 200 ms while it waits: it measures the look step apart from the transport.

### The push arm

`arms/push.mjs` replaces the waiting exec by a connection. `open()` and `page()` are the Rust arm's (one exec of
`follow` each). The first `follow()` starts the helper's `serve` and reads the turns it pushes.

`serve [--tick MS] ROOT BUDGET (PATH OFFSET)...` takes the paths and numbers `follow` takes (a `WHERE` of `tail:` or
`before:` is refused: exit 2; a path `follow` refuses gets `follow`'s status, 2 or 3, before anything is made or
bound). It then makes `$HOME/.cache/herdr-workspaces/reader-helper/serve/` with mode 0700 (an existing folder that is
a symlink, belongs to another user or is open to anyone else is refused: exit 4), binds 127.0.0.1 on a port the system
picks, and writes `<port> <token>\n` to `serve/<pid>.ready`, created exclusively with mode 0600; the token is 32 bytes
from `/dev/urandom` in lower-case hexadecimal; a ready file left by a killed server of the same pid, older than this
process, is replaced once. It prints nothing. It serves one client at a time. Each connection is checked for its token on a
thread of its own before it can take that place: a connection must send the token alone on its first line within 2 s,
and any other line, a longer one, or silence is closed with no byte written; at most 8 connections wait to send their
token at once (a ninth is closed unread); the one place goes to the first connection that sent the right token, and a
second such client while it is taken is closed with no byte written. The client that sent the token receives the records `follow` writes (`L`,
`F`, `S`, the same filter) from each file's offset: what a file holds past its offset at once, then whatever each look
finds, until the client closes. It exits, removing its ready file, 30 s after the last client that sent the token left
(or after its start when none came), and on SIGTERM or SIGHUP. `READER_HELPER_SERVE_IDLE_MS` (a number below 30000)
shortens that time for tests and cannot lengthen it. It uses std threads and blocking I/O, and three libc calls
(`signal`, `unlink`, `_exit`) for its signal handler and `geteuid` for the folder check; no crate was added.

`--tick MS`, a whole number from 10 to 1000 placed before the other arguments of `follow` or `serve`, is how often the
helper looks at its files while it waits. The default is 200 for `follow` (the contract above is otherwise unchanged)
and 20 for `serve`; anything else is exit 2 with nothing written.

How the push arm uses it, on each machine:

- Start: `hc run --bg --rm --no-parent --name <unique name> [--on remote] -- sh -c <script> reader-helper <version
  folder> serve --tick 20 ROOT BUDGET PATH OFFSET...`. The script resolves the binary from `$HOME`, so the arguments are
  positional parameters; `hc exec` would end the server with the exec, a `hc run --bg` terminal does not. The offsets
  are where `open()` ended, so a line written before the connection is delivered from the file.
- Reach: the reader learns the server's pid from `hc get <address>`, reads `serve/<pid>.ready` with one `cat` exec
  (polled until the line is whole) and connects. On the local machine it connects to 127.0.0.1:<port> with node's `net`.
  On the SSH machine it makes a folder (mode 0700) in its own scratch folder (`$TMPDIR`), starts `ssh -N -o
  ExitOnForwardFailure=yes -L <folder>/tunnel.sock:127.0.0.1:<port> <host>` from the reading machine (the destination
  comes from `hc machine ls`) and connects to that Unix socket, so the reading machine opens no loopback port. The
  first line it sends is the token. The connect time it reports on SSH includes starting the tunnel.
- A file that shrinks (`S`) is opened again as the follow arms open it (its latest window, drained), and the server is
  started again from every file's cursor, which the reader keeps from the records it has read.
- Stop: `close()` closes the socket, ends the ssh process, removes the socket's folder and runs `hc kill`; with `--rm`
  the terminal then removes itself, and `close()` waits until `hc ls` no longer lists it. The server removes its ready
  file on SIGHUP/SIGTERM. A worker whose run fails closes its reader before it ends, and the harness asks a worker it
  gives up on to close its reader before it kills it.

Threat notes:

- Any user of the machine can connect to a 127.0.0.1 port: loopback has no per-user access control (measured in the
  feasibility spike: another user read a root-owned loopback server). The token is the only check; a connection that
  does not send it as its first line gets no byte.
- The token protects against other users and stray programs on the machine, which cannot read the 0700 folder or the
  0600 file. It does not protect against the same user, whose processes can read that file, or against root.
- The token travels in the 0600 file and in the output of the exec that reads it, never in an argument: another user
  can read a process's arguments (measured: `ps` showed a root process's argument to user `other`) but not its
  environment or a 0600 file. The server prints it nowhere and the harness writes it to no results file or log.
- One client at a time, the token checked first: the place is taken only by a connection that sent the right token, so
  a stray program that connects and stays silent does not keep the real client out. It holds one of the 8 places where
  a connection waits to send its token, for at most 2 s, and the real client gets in unless 8 such connections are
  open at the same moment; it cannot read anything. A second client with the right token while one is served is closed
  unread. A deliberate local user who holds 8 silent connections and renews each every 2 s keeps the real client out
  and, because a waiting connection keeps the server from idling out, keeps the server alive; the token still protects
  the lines, which that user cannot read.
- Loopback traffic is not encrypted; reading it needs root. On the SSH machine the traffic between the machines is the
  second SSH session the tunnel makes, beside the one `hc` keeps. Its local end is a Unix socket in a 0700 folder of
  the reading machine's own scratch, so no other user of that machine can reach it and no loopback port is opened
  there; the folder is removed with the tunnel. The server's loopback port on the agent machine is still open to every
  user of that machine, and the token is what refuses them.
- The Herdr host's own `net` client (a mod's pull `read()`, with a slow first connect) is not measured here; its
  figures come from the feasibility spike (issue 0038), and `hc forward` and `hc stream` are unreleased and refuse SSH
  machines.

`control-reader.mjs` holds the two reference readers:

- `control` rereads each whole file and parses every line on every open, update and page. `hc exec` keeps only the
  first 8 MiB of stdout and cuts the rest, so it reads each file in 8 MiB pieces, one `dd` exec a piece.
- `tail-window` follows the window rule of Heeler's TranscriptFollower (ZingerLittleBee/Heeler,
  `TranscriptFollower.swift`): the last 1 MiB on open, at most 2 MiB a poll from where it stopped, the last 1 MiB
  again when more than 2 MiB is unread, and pages back 512 KiB at a time, doubling up to 8 MiB until a line start
  shows. Each look is one exec (`stat`, then `dd` of the range). Heeler's anchor and identity checks, its skimming
  and its line caps are left out: the arm stands for the window rule only.

Both look at most once every 500 ms, the chat's cadence while an agent works.

## What a run measures

A run opens every file of the scenario, pages back once on the main transcript, then follows while the appender
writes; it stops once every conversation line written has arrived, or 60 s after the writing ends.

- Time to the latest turns: `open()`'s wall time, and whether the last conversation line of each file was among
  the turns returned.
- Written to delivered: for each conversation line appended, the time from its write to `follow()` returning it,
  as p50 / p95 / p99 over every line of every round, plus each run's p95 as the spread. Both clocks are the host's
  (containers share the kernel clock).
- Bytes and execs per update: an update is one `follow()` that returned turns; it counts the empty polls before it.
- Agent-machine CPU per update: every exec runs under bash's `time` on its machine (user and system CPU to the
  millisecond, from `getrusage`), for every arm alike; the timer counts the command and its children, not the bash that runs it. The container's own
  `cpu.stat` over the run is given beside it (it includes the appender and, over SSH, sshd). The reading side's share is the
  CPU of the `hc exec` clients below.
- The first usage scan of the long session: the Rust `usage`, the awk program, and a reading-side scan (the file moved
  in 2 MiB `dd` ranges and scanned in the worker), each on both machines; each total must equal a scan of the whole file or
  nothing is reported.
- The Rust binary: its size, and per machine the time to send it where none is (hash, write, chmod, hash) and to check
  one already there.
- Parity first: before a run, each follow arm's answer for the last 1 MiB of every file is compared with the reference
  filter; an arm that differs is named and gets no numbers.
- Peak RSS (`process.resourceUsage().maxRSS`) and CPU of the worker process, and the CPU of the `hc exec` clients it
  started (`/proc/self/stat` children times).
- Bounded by: for a read, the larger of the wall time with an exec in flight and the reader's parse time; for
  following, the poll cadence when a look takes less than it, otherwise the look's transfer or parse (a follow arm
  waits on the machine instead: its bound is the machine's look step, 200 ms (20 ms for `createReaderTick20`), plus the
  exec's round trip; the push arm's is its 20 ms look step plus the way to the reader); for RSS, the largest read held
  at once.
- The push arm's first connection (when it ran): start of `serve` to its ready file, the connect (on SSH it includes starting the tunnel), start of
  `serve` and token sent to the first byte (these two wait for the first appended line), whether the tunnel was up, and
  whether closing left no terminal; its agent-machine CPU per update adds the server's own CPU over the run. After the
  runs the results count the terminals `hc ls` lists, the `serve` processes and the `ssh -N` tunnels left.

Rounds run every scenario × machine × arm, the arms' order flipping each round. The tables give medians with
[min–max] and the run count. The results file carries the evidence record per arm: the reader file's sha256, the sha256 of
`measure.mjs`, `generate.mjs` and `run.sh`, the repository revision and dirty files, Node, hc and the image, the command, the CPU and the load average.

Limits of these numbers: the host runs other work (the load average is recorded, nothing is isolated or pinned), the
transcripts stay in the page cache, and the app's own drawing is not measured here.

## Choices

- Second reference arm: Heeler's window rule, the one product found that follows a transcript of an agent started by
  hand (research 0004).
- Timing: `performance.now()` inside the worker, since open, page and each update are phases inside one running
  reader; hyperfine times whole commands.
- Latency: `tc netem` on the SSH container's own interface, so local reads stay undelayed.
- Generator: our own. No package that writes Claude Code or Pi transcripts was found (npm and GitHub searched on
  2026-12-17); generic JSON generators do not know these line shapes.
