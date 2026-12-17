# Conversation readers measured in Docker

Generated Claude Code and Pi transcripts, and a harness that measures any conversation reader against a control
reader, on this machine and on a machine reached over SSH with added latency. Every number comes with its run count,
its spread and what bounds it.

```sh
node --test test/perf                        # the generator's shapes and the follow arms' parity with the reference
sh test/perf/run.sh control tail-window      # measure both reference readers on every scenario
sh test/perf/run.sh control tail-window test/perf/arms/sh-follow.mjs test/perf/arms/rust-follow.mjs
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
- `close()`.

`root` is the scenario's folder (the follow arms only read files under it) and `put(path, bytes, {on})` writes a file on the
machine (`hc file write`, since `hc put` needs a terminal). A turn is `{file, id, role}`. `stats.parseMs` is where a reader may add the time it spends turning bytes into turns,
so the table can tell parse from transfer.

A reader anywhere in the repository becomes an arm by its path from the repository root: `run.sh` mounts the whole
repository read-only in the containers, and `measure.mjs` loads the module's `createReader`. To take another export
of the module, add `#name`:

```sh
sh test/perf/run.sh control plugins/agents/src/follow/reader.mjs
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
  waits on the machine instead: its bound is the machine's 200 ms look step plus the exec's round trip); for RSS, the
  largest read held at once.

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
