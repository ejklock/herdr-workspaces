---
type: Research
title: "Agent chat readers: comparable products and what the agents write"
description: How Heeler, t3code and other agent chats read conversations fast and present them, and what Claude Code, Pi and OpenCode write that a reader can use with nothing installed.
status: Draft
timestamp: 2026-12-17T10:12:09Z
---

# 0004. Agent chat readers: comparable products and what the agents write

## Question

How do comparable products show a terminal coding agent's conversation, sub-agents, questions and usage, fast on long sessions and with a good interface, and what do Claude Code, Pi and OpenCode write that a reader can use with nothing installed in them?

## Findings

**Products** (survey 2026-12-17; source clones were read for Heeler, t3code, Happy, claudecodeui, ccusage, claude-code-log and vibe-kanban; Conductor, Sculptor, Cursor, Codex app, Warp and Claude Code's own apps from docs and issues only):
- Only Heeler attaches to an agent started by hand in a terminal. It opens on the transcript's last 1 MiB, reads at most 2 MiB per poll, polls every 1 s while the agent works and 4 s idle, pages older history back to a turn boundary, and runs a one-shot script on the host that trims tool output to 1 KiB and drops base64 images until a card opens (Heeler `Packages/HeelerKit/Sources/HeelerChatCore/Source/TranscriptFollower.swift`). It binds Claude Code from the process and `sessions/<pid>.json` with `procStart` checked, never by guessing, and offers "Choose a Conversation" otherwise (`HeelerDomain/Chat/Source/HerdrCoreSessionBinder.swift:450-459, 848-859`; `docs/guides/herdr-core.md:138-149`).
- Every other product starts the agent itself (Claude Agent SDK, `claude -p` stream-json, `pi --mode rpc`, ACP, Codex app-server); t3code drives `@anthropic-ai/claude-agent-sdk` (`apps/server/src/provider/ClaudeProvider.ts:35`) and reads limits from `get_usage` (`claudeUsageLimits.ts`).
- Every measured slowdown came from loading or rendering the whole thread: t3code's first load of a 41,000-item thread fell from 2,230 ms to 31 ms when only the newest rows were sent; Claude Code's VS Code panel ran out of renderer memory.
- Interface patterns most worth adopting: a finished turn folded behind "Worked for…" with the assistant's text never hidden; consecutive tool calls grouped; a background-work strip above the input whose rows open their own conversation; a card that replaces the input for questions and approvals, answered by typed keys checked against the screen (Heeler `BlockedCardStore.swift:17-38`, `DialogActionPlanner.swift:136-446`); Send that becomes Stop; follow the bottom only near it, with jump-to-latest; a usage bar leading with the tightest limit; honest "can't tell" states.
- Limits without an install: a `get_usage` control request to the user's own `claude -p --input-format stream-json --no-session-persistence` with hooks disabled (Heeler `plugin/src/usage/claude-limits.js:145-162`). Tokens and cost: per-message usage deduplicated by `message.id` and `requestId` and priced from a table (Heeler `claude-scanner.js:95-115`, ccusage).

**Agent files** (Docker, Claude Code 2.1.351, Pi 0.73.1, OpenCode 1.19.6, fake model server; evidence /tmp/claude-1000/spike-facts/evidence.log):
- Claude Code reports its status over OSC 7501 (idle, working, blocked, done) and herdr-core counts its turns; Pi and OpenCode report none. herdr-core's `foreground.pid` is the agent itself for all three; Pi rewrites its process title, so only `hc get`'s `argv` keeps its flags, and only when herdr-core started it.
- Claude Code writes `sessions/<pid>.json` at start-up; its `procStart` equals field 22 of `/proc/<pid>/stat`; `/clear` keeps the pid and gives a new `sessionId`; the file goes on exit and on SIGHUP but stays after SIGKILL.
- Claude Code's `cost-state` line is written only when a session ends (twice on `/exit`, none on SIGKILL) and includes sub-agent and side-request usage, so live totals must be summed from per-message usage. A sub-agent's transcript is `<project>/<sessionId>/subagents/agent-<id>.jsonl` with a `.meta.json` (`finished: true` once done); its lines carry `isSidechain` and `agentId`.
- `claude --session-id U` writes `U.jsonl`; interactive and stream-json `--resume U` keep the id and append to the same file; `--fork-session` copies to a new id.
- Pi keeps no session file open; `--session <path>` creates the file at that path after the first turn (the id is generated), resume appends to the same file, and `--mode rpc` reports `sessionFile`.
- OpenCode keeps sessions in a database we never open; `opencode session list --format json` gives id, title, times and directory (no child sessions); a task sub-agent is a child session named in the parent export's tool part (`state.metadata.sessionId`); its export grows about 2.6 to 5 KB per turn and takes about 1.6 s; no session id can be chosen at start.

## Sources

- Product survey: /tmp/claude-1000/research-agent-chat.md (session working file; product sections with file:line and URLs).
- Agent file spike: /tmp/claude-1000/spike-facts.md and /tmp/claude-1000/spike-facts/evidence.log.
- Advisor review of the no-install design: /tmp/claude-1000/advisor-no-install.md.
- Heeler's question cards: /tmp/claude-1000/heeler-questions.md.

## Confidence

High for the agent file facts (each reproduced in Docker against a fake model; real-model usage numbers not checked). Medium for the closed-source products (docs and issues only). The fixtures are per agent version; a new Claude Code version may move these files.
