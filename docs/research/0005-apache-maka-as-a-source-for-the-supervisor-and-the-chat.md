---
type: Research
title: Apache Maka as a source for the supervisor and the chat
description: What an Apache-2.0 Rust agent workspace teaches about process supervision, transcript reading and the chat, and what not to copy.
status: Draft
timestamp: 2026-12-20T00:20:46Z
---

# 0005. Apache Maka as a source for the supervisor and the chat

## Question

What can an Apache-2.0 agent workspace written in Rust (Apache Maka) teach this project about process supervision, reading agent transcripts and the chat's interface, and which of its choices should we not copy? The question was asked on 2026-12-19, while the next large Rust piece was being planned: the per-machine supervisor of issue 0037, slices S5a and S5b.

## Method

A read-only study of a shallow clone of `apache/maka` at commit `67ff795` (workspace version 0.4.0), dated 2026-12-19. Nothing in it was built or run, and the clone was removed afterwards. It was compared against this repository's constitution, ADR 0009, ADR 0010 and ADR 0011, issue 0037 (the browser and the supervisor design) and issue 0038 (the chat), and against the code in `plugins/agents` and `plugins/browser`. Maka's issues, its discussions, its `docs/code-origin-audit.md` and most of its Windows code were not read. Each finding says whether it was read in code, read in docs, or inferred.

## Findings

| Finding | Evidence | Confidence |
|---|---|---|
| **Architecture.** Maka runs one resident Rust host that owns model runs, permissions, sandbox and state. Its frontends connect and disconnect without stopping the work. It stores state in one SQLite database per root, under an exclusive file lock, with a two-phase operation journal. | docs: `README.md`, `ARCHITECTURE.md`; code: `platform/event-log/src/root/lock.rs` [1] | high |
| **Process identity.** A process is identified by pid, boot id, start time and pid namespace. A "process gone" proof comes only from a fresh probe, so a reused pid is never killed. | code: `platform/process/src/lifetime.rs`, `lifetime/linux.rs`, `lifetime/macos.rs` [1] | high |
| **Group stop.** A process group is stopped in this order: wait for the root without reaping it, signal the group, reap, then report success only once `kill(-pgid, 0)` returns `ESRCH`; otherwise "cleanup unconfirmed". On Windows a Job Object with kill-on-close does the same. | code: `platform/process/src/group.rs`, `process.rs`, `windows/job.rs` [1] | high |
| **Private socket.** The socket's parent folder must belong to the user with mode 0700, and the socket gets mode 0600. The peer's uid is checked. The socket file is removed only while its inode is still the host's own, and a stable lock file keeps the host a singleton. | code: `platform/host-runtime/src/ipc/unix.rs`, `root/lock.rs`, `host/discovery.rs` [1] | high |
| **Idle exit.** The host counts its connections under the same lock it decides with, and it closes admission before it decides to exit. | code: `host/lifecycle.rs` › `wait_until_idle` [1] | high |
| **Output spool.** Each job's output is spooled to files in a private folder. The tail kept is capped at 64 KiB, cut on a UTF-8 boundary, and drained for 2 s after the job exits. | code: `platform/process/src/isolated/session.rs`, `tail.rs` [1] | high |
| **Steered message.** A message sent into a running Claude Code turn is recorded as an attachment of type `queued_command`, not as a user line, and Maka matches both shapes. Our Claude Code adapter reads only user, assistant and system lines. Our own end-to-end harness also records such a message as a `queue-operation` record with no user line (`test/agents/herdr.sh:1735`). | code: `plugins/agent/native/src/executor/external/claude/interactive.rs` [1]; this repository's harness log | medium: that our chat misses the message is inferred, and is being reproduced |
| **Chat stream rules.** One header per turn ("Working for 22s", then "Worked for 37s · 2 thoughts · 3 tools"). A turn that failed, stopped or waits on the person stays open and starts with its state. A transient notice appears only after it has lasted 300 ms. Two viewports of history are fetched ahead. Quiet waits (a retry, a backoff) are kept apart from waits that need the person. | docs: `DESIGN.md`; code: `composer/ui/sendBlockNotice.ts`, `conversations/ui/historyPrefetch.ts`, `conversations/ui/runWaits.ts` [1] | high |
| **Watching files.** Maka polls the Claude transcript every 50 ms and uses `notify` only for workspace folders. | code: `plugins/workspace/workspace-files/engine/src/files/watch.rs` [1] | high |
| **How Maka drives agents.** Maka runs Claude Code in a hidden PTY with `--dangerously-skip-permissions`, ends the process after each turn, and overrides its status line. It also reads the internal SQLite databases of other tools. | code: `claude/interactive.rs:47-76,367-411`, `session-import/src/opencode/database.rs`, `catalog/codex.rs` [1] | high |

## Implications

**Taken into the supervisor (issue 0037, S5a and S5b, after release 0.1.23):** the six mechanisms below. Each is rewritten with our own names and credited in the README; no code is vendored, so the Apache-2.0 notice obligations do not apply.
- process identity checked by a fresh probe;
- a confirmed group stop, with a "not confirmed" state;
- the private socket with a singleton lock;
- an idle exit that cannot race a `spawn`;
- job output spooled to files and read by `follow`;
- a named pipe and a Job Object on Windows.

**Taken into the chat (issue 0038, after release 0.1.23):**
- notices that appear only after 300 ms;
- a failed, stopped or waiting turn that stays open and leads with its state;
- the per-turn "Worked for" header;
- quiet waits shown apart from waits that need the person, which also goes to the agent cards of issue 0041.

**Checked now:** whether a steered message reaches the chat (issue 0038, K5).

**Ruled out:**
- reading other tools' databases, which a project rule forbids;
- driving the agent through a hidden PTY, or skipping its permissions (issue 0038 keeps the agent in the person's own terminal);
- a resident tokio and SQLite daemon (Herdr runs mods only in QuickJS, and starts processes only through `exec`);
- one `match` over every runtime in place of a port with one adapter per harness (ADR 0010);
- `notify`, a PTY layer, and `serde_json` in the helper, since the std-only `follow` already covers file identity and truncation.

## Open Questions

- Whether Claude Code writes the steered message's text into a `queue-operation` record, into an attachment, or into both. K5 captures the real records from the harness.
- Whether Maka's Windows process code holds more than `windows/job.rs` and `ipc/windows.rs` show; most of it was not read.
- Which of Maka's files derive from another project. Its `NOTICE` names OpenAI Codex, and `docs/code-origin-audit.md` was not read. This matters only if code is ever vendored.

# References

[1] [apache/maka at 67ff795](https://github.com/apache/maka). Available at: https://github.com/apache/maka. Accessed on: 2026-12-19.
