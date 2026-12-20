---
type: ADR
title: The agents plugin runs a Rust helper on the agent's machine
description: Following, usage scans, session binding and image bytes run as one static Rust binary that Herdr sends to the agent's machine, checks by sha256 and runs per exec.
owner: Evaldo Klock
status: Accepted
timestamp: 2026-12-17T14:03:56Z
---

# 0011. The agents plugin runs a Rust helper on the agent's machine

## Context

The agents plugin reads each agent's files on the agent's machine (ADR 0009, ADR 0010), and Herdr's mod API gives it only `exec`: one program per call, its output returned at exit, about 57 ms a call on this computer and 107 ms over SSH with 50 ms of added latency; `readTextFile` reads a whole file up to 1 MiB, and the mod host (QuickJS through rquickjs, with LLRT's modules) has no WebAssembly and loads no native library. So whatever follows a transcript, scans usage, binds a session or slices an image runs as a program on the agent's machine. Issue 0038's spike E1 measured three such programs against a control on a Docker harness (`test/perf`, 10 interleaved rounds, results in /tmp/claude-1000/perf/results-e1-2026-12-17.md): a POSIX sh/awk script, a Rust helper and the sh script's loop written with Effect. All three matched the reference filter line for line.

## Decision

We will run a small Rust helper, `reader-helper`, on the agent's machine for every place the agents plugin handles the agent's files there: following and eliding a transcript (`follow`), the usage scan with dedupe and checkpoint (`usage`), binding a terminal to its session (`bind`) and image bytes in chunks (`image`). Its crate lives in the plugin (`plugins/agents/helper/`, keeping ADR 0003's self-contained plugin), and the release builds one static binary per supported system and CPU (Linux x86_64 and aarch64 with musl, macOS x86_64 and arm64, Windows x86_64 as `reader-helper.exe`), shipped in the npm package. Herdr sends the binary to a machine once, into a cache folder named by its version and sha256, and every call is one `sh -c` exec that checks the hash on a runner's first call and runs the binary with every value as a positional argument the helper validates (a session id as a UUID, a path under its root after resolving symlinks), so no value from a file is ever spliced into a script. A machine whose system or CPU has no binary shows "can't read conversations on this machine".

Measured (medians, n=10, a shared host): opening a 187 MiB session 89 ms local and 396 ms over SSH (sh 110 and 466); a new line delivered at p95 251 ms local and 302 ms with sub-agents over SSH (sh 258 and 392); the agent machine's CPU per update 3.8 ms on the long session and 2.6 ms with sub-agents (sh 24.8 and 65.5); the first usage scan of the long session 499 ms (awk 817, reading it all on Herdr's side 5987); the binary 509 KiB, its first send 286 ms local and 594 ms over SSH, a check of a binary already there 68 and 117 ms.

Rejected alternatives:

- The POSIX sh/awk script: nothing to build or send, but 6 to 25 times the agent machine's CPU per update and a slower usage scan, and its parsing of untrusted JSON in awk is harder to make exact.
- Rust with the sh script as a fallback where no binary exists: two programs that must deliver the same bytes, each change made and proved twice.
- WebAssembly inside the mod: the mod host has no `WebAssembly` (probed 2026-12-17).

## Consequences

**Easier / gained:**
- The agent's machine does a few milliseconds of work per update, and only new lines with references cross the transport.
- One parser per agent file format, in one language that reads bytes exactly, under unit tests and the harness's parity test.

**Harder / cost:**
- A Rust toolchain and cross builds join the release; the npm package grows by about 2.5 MiB for five binaries.
- A first open on a new machine pays about 0.3 to 0.6 s to send the binary; a system or CPU without a build cannot show conversations.
- The binary runs on the user's machines. Its sha256 is checked when a runner first uses a machine, which guards against a partial or wrong upload, not against someone who can already write the user's home; it is installed under a temporary name, checked, then renamed into a folder only the user can open. Every path is resolved and checked again on each read (or opened once without following a symlink and kept open), so a transcript replaced by a symlink while the helper waits cannot lead it outside the agent's folder. Its arguments are validated, and it reads only the paths the plugin names.
