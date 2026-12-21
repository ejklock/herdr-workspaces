---
type: Issue
title: "Usage plugin: each agent's usage through a port and one adapter per agent"
description: A plugins/usage plugin shows each agent's context, tokens, cache, cost and limits through one snapshot port and an adapter per agent.
status: open
timestamp: 2026-12-17T02:43:21Z
---

## 0043. Usage plugin: each agent's usage through a port and one adapter per agent


Implements [ADR 0009](../adr/0009-agent-usage-reaches-herdr-through-one-snapshot-port-with-a-reader-per-agent-and-nothing-installed-in-it.md). The chat's usage bar (issue 0038) needs each agent's context, tokens, cache, cost and limits; the owner asked for a usage plugin for Claude Code, Pi and OpenCode, built as ports and adapters so more harnesses join later, taking the owner's `token-usage` Claude Code mod (`claude-usage-mod`) as the design reference.

### Scope

- `plugins/usage`: the snapshot schema and its parser, a reader through `exec` on the agent's machine, the `shared` key it publishes, and the three adapters (a Claude Code function-hook mod, a Pi extension, an OpenCode plugin), each beside its tests.
- The chat's bar above its input, drawn from the `shared` key, in Herdr's style after `token-usage`'s band: context bar and percent, cache read and write with hit rate, cost, and each limit window with bar, percent, elapsed marker and reset countdown.
- Not yet specified: how each adapter is installed into its agent (se-configs or `bin/install`); the snapshot's refresh while the chat shows (about 2 s, an inference); the cost when an agent reports none (a bundled price table, as Heeler's `pricing.json`, or none).

### Decision


- 2026-12-16 (owner) the Herdr side is a new optional plugin, `plugins/usage`, publishing each terminal's usage under a `shared` key the chat reads. Not taken: inside `plugins/chat`.
- 2026-12-16 (owner) Claude Code's usage comes from our own Claude Code function-hook mod in the style of `token-usage` (`session.start`, `session.measure`, `turn.step`), which writes the snapshot; the owner's status line and `token-usage` stay untouched. Not taken: extending `token-usage`; the status line copying its JSON.
- 2026-12-16 (owner) each adapter writes one file per Herdr terminal on the agent's machine (`HC_TERMINAL_ID` names it), read by the plugin through `exec(…, {on: machine})` only while a consumer shows that agent. Not taken: a terminal label.
- 2026-12-16 (owner) the first delivery shows usage only in the bar above the chat's input. Not taken: in the sidebar's agent cards; in the status bar.
- 2026-12-16 (owner) the plugin is built as ports and adapters so more harnesses join later. Not taken: one reader per agent inside the Herdr mod.
- 2026-12-17 (session, cheap, from the first slice's review) `usage.want` stays one list per window: the chat is its only consumer in this issue. A second consumer (for example the sidebar's agent cards) would replace the chat's list, so the issue that adds one makes the key hold one list per consumer. Not taken: one list per consumer now, for a consumer that does not exist.

- 2026-12-17 (owner) Claude Code's 5-hour and weekly limits come from a `get_usage` control request to the user's own signed-in `claude` on the agent's machine (as Heeler's `plugin/src/usage/claude-limits.js` and t3code's `apps/server/src/provider/claudeUsageLimits.ts` do), run every few minutes while a consumer shows that agent; Herdr never touches the sign-in. Not taken: no limits for now; a `statusLine` command of ours.
- 2026-12-17 (owner, after Heeler and an advisor's review, /tmp/claude-1000/advisor-no-install.md) nothing is installed into the agents. Each harness's adapter is a reader on the Herdr side that runs on the agent's machine through `exec`: it binds a terminal to its session only on exact evidence (Claude Code: the `claude` process in the terminal's foreground tree and its `sessions/<pid>.json`, accepted when its `procStart` matches the live process; Pi: the session flag in its argv), else shows a "Choose a conversation" list, never a guess; it reads usage from the agent's own files (Claude's `cost-state` line or per-message usage deduplicated by message and request id and checkpointed; Pi's and OpenCode's recorded cost). Live reads are one exec per machine that waits until a wanted file grows (about 100 ms) or about 15 s, and only while something shown is live. `get_usage` runs with no session persistence and no hooks. Not taken: installing hooks, an extension and a plugin through `herdr-workspaces agents install`; a long-lived reader process behind a localhost TCP port; polling only on status changes.
- 2026-12-21 (owner: "o usage-mod ... incluir também") the usage slices join the migration's goal. U2 runs now, in parallel with the migration, because it touches only the Claude Code adapter and the reader, not a view. U5 is written as a program of the chat (under `src/plugins/agents/src/ui/`) once issue 0054 S2 gives the chat its root program, never in the chat view's old class. U3 and U4 follow U2 as planned. Not taken: waiting for the end of the migration; writing the bar in the old class and porting it.

- 2026-12-21 (session, cheap, from a scout of the tree) U2 splits in three: totals (U2a), the snapshot computed on the Herdr side (U2b) and the limits (U2c). The reader's file read of `herdr-usage/<session>/<terminal>.json` (`src/plugins/agents/src/reader/read.ts`) follows the superseded first design; under the 2026-12-17 no-install decision nothing writes that file, so U2b replaces it. The cost comes from a price table bundled in the Claude Code package, per model, input, output, cache read and cache write per million tokens, from Anthropic's published prices with the date it was copied; a model the table lacks gives no cost, never a guess. The context size is the model's window from the same table (a `[1m]` model its million-token window). Not taken: Claude's `cost-state` line alone (it covers only the sessions that write it).

- 2026-12-21 (session, cheap, from the U2a rounds, aec6551 and 0480ab1) the checkpoint keeps each file's own last message keys, and a resumed file is also given the other saved files' keys (its own last, so they survive the helper's 64-key limit): a key names one API response, so hiding a repeat never hides new usage. A reviewer's fuzz with the real helper found no difference between a resumed read and a full scan. Known limit: at 64 keys per file the checkpoint passes the app home's 1 MiB file limit near 245 sub-agents, after which every read rescans from 0; U2b keeps fewer keys per file before wiring the totals in.

- 2026-12-21 (session, cheap, from a design pass over the tree and the helper) U2b computes the model, the context and the tokens and publishes `costUsd` null; the cost moves to its own slice, U2d. A cost priced from U2a's merged totals would be wrong: a sub-agent may run another model, cache writes are priced apart for 5 minutes and 1 hour, and fast mode changes the price, so the helper's `usage` must count per model, a `usage.rs` change proved by cargo, which waits for the end-of-feature heavy runs. The context window comes from a bundled table per model; a transcript's `message.model` never carries `[1m]`, so a model's extended window is taken only once the context used passes its standard window. Reads follow growth: new transcript lines trigger a totals read at most every 2 s, with a recheck every 30 s, since one totals read is 2 + N execs in sequence (a batch helper command is a follow-up). `usage/main.ts` stays a View (issue 0054 decided it) holding only wiring. The checkpoint keeps each file's last 8 keys (a reply's blocks are written next to each other), so 500 sub-agents stay far under 1 MiB.

### Acceptance

- A1: For Claude Code, Pi and OpenCode, the chat of an agent shows above its input the context used, tokens, cache read and write, cost and each limit window its agent reports, updated within about 2 s of the agent's own measure.
- A2: An agent on another machine shows its usage as one on this computer does.
- A3: A snapshot that is missing, unreadable or of an unknown version shows no bar and no error; a window the agent does not report is left out.
- A4: A new adapter that writes the snapshot needs no change in the Herdr side.

### Plan



- U1: the port: the snapshot schema v1 and its parser, a mod that publishes each wanted terminal's snapshot under the `shared` key (done, 99d6709; it read a file per terminal, which U2 replaces with the readers) | files: plugins/usage/ | after: none
- U2a: Claude Code's token totals of a bound session: the helper's `usage` command scans the session's transcript and its sub-agents' from a checkpoint kept in the app home, a message counted once by message id and request id across all of them, so a long session is scanned once and a resumed read equals a full scan | files: src/agents/claude-code/src/usage.ts, src/plugins/agents/src/usage/claude-usage.ts | after: issue 0038 R2, issue 0054 S1
- U2b: the Claude Code package reads a session's latest model and context use from its transcript lines (the last main-chain assistant message, `<synthetic>` skipped), gives each model's context window from a bundled table copied from Anthropic's published model list with its date (exact id or id plus `-YYYYMMDD`; an unknown model gives no window), and the checkpoint keeps each file's last 8 keys | files: src/agents/claude-code/src/context.ts, src/agents/claude-code/src/models.ts, src/agents/claude-code/src/usage.ts, src/agents/claude-code/src/index.ts | after: U2a
- U2e: the snapshot of each wanted Claude Code terminal is computed on the Herdr side: the terminal is described and bound to its session, the model and the context come from U2b's reading of the followed transcript, the tokens from U2a's totals read when the transcript grows, `costUsd` null until U2d; the publisher publishes under `usage.byTerminal` instead of reading an adapter-written file, and reads run only while a consumer wants the terminal; the want entry names the terminal's program so the registry picks the harness | files: src/plugins/agents/src/usage/claude-watch.ts, src/plugins/agents/src/reader/read.ts, src/plugins/agents/src/usage/main.ts, src/plugins/agents/src/bind/bind.ts, src/plugins/agents/src/chat-view/session.ts, src/plugins/agents/src/adapters/registry.ts, src/agents/port/src/snapshot.ts | after: U2b
- U2c: Claude Code's 5-hour and weekly limits from a `get_usage` control request to the user's own signed-in `claude` on the agent's machine, with no session saved and no hooks, every few minutes while a consumer shows that agent; first a spike that records the request and answer shapes | files: src/agents/claude-code/src/limits.ts, src/plugins/agents/src/usage/claude-limits.ts | after: U2e
- U2d: the cost of each Claude Code terminal from a bundled price table per model (input, output, cache read, 5-minute and 1-hour cache writes, fast mode), copied from Anthropic's published prices with its date: the helper's `usage` counts per model; a model the table lacks gives no cost, never a guess | files: src/plugins/agents/helper/src/usage.rs, src/agents/claude-code/src/pricing.ts, src/agents/claude-code/src/usage.ts, src/plugins/agents/src/usage/claude-watch.ts | after: U2e, with the end-of-feature heavy runs (cargo)
- U3: Pi's usage from its session file's recorded usage and cost | files: src/agents/pi/ | after: U2e, issue 0038 R3
- U4: OpenCode's usage from its export's totals plus its child sessions' | files: src/agents/opencode/ | after: U2e, issue 0038 R4
- U5: the usage bar above the chat's input, leading with the tightest limit, in Herdr's style after `token-usage`'s band, as a program of the chat | files: src/plugins/agents/src/ui/usage-bar/** | after: U2e, issue 0054 S2
