---
type: Issue
title: Google's Antigravity CLI gets a chat and usage through its own adapter
description: Antigravity CLI shows its conversation and usage in Herdr through the package src/agents/antigravity, reading its database or its transcript.
status: open
timestamp: 2026-12-22T02:44:42Z
---

## 0064. Google's Antigravity CLI gets a chat and usage through its own adapter

### Scope

Google's Antigravity CLI (`agy`) gets a chat and usage in Herdr, as Claude Code, Pi and OpenCode do: its own package `src/agents/antigravity` (`@herdr-ade/agent-antigravity`, ADR 0016) behind the agent port and the usage snapshot port (ADR 0009). The owner asked for it on 2026-12-21 ("em fork já manda iniciar os adapters pra Pi, OpenCode e agy"; "quero que inicie o usage também"; "cada agent teria o seu, porém temos que ter os adapters e port").

- In: reading a running agy's conversation and following it, its tool calls and sub-agents, its prompt and permission requests, its usage (model, context, tokens, limits, cost), "Choose a conversation" when no exact evidence binds a terminal.
- Out: installing anything into agy (issue 0043 Decision of 2026-12-17); headless `-p` and ACP modes.

### Decision

- 2026-12-21 (owner, chooser) the package is named after the harness, `antigravity`, since the App and the IDE write the same layout as the CLI, and the work has its own issue. Not taken: `agy`; rows in issues 0038 and 0043.
- 2026-12-21 (owner, chooser) the transcript and database fixtures come from the Docker harness: a pinned agy runs offline against a fake model server in the Gemini API format, so captures are redone per release. Not taken: captures from the owner's Mac (real content, manual); deferring agy.
- 2026-12-21 (session) the sources follow issue 0038's Decision bullets of 2026-12-21: the conversation database at a known schema version first, `transcript.jsonl` (`~/.gemini/antigravity-cli/brain/<id>/.system_generated/logs/`) last, each a strategy with its own mapper; the database is read by the helper's shared `rusqlite` reader. Binding needs exact evidence: `--conversation <id>` in the foreground process's argv; `-c` is not.
- 2026-12-21 (session, from an advisor's check) fixtures are taken by an allowlist of files plus a secret scan, never the whole `~/.gemini/antigravity-cli/` tree, which may hold sign-in material.
- 2026-12-21 (owner, chooser) when no source records cache writes, the usage shows that field empty (`W —`) and the hit rate from reads alone; the snapshot's `cacheWrite` becomes nullable in the port slice of issue 0038. Not taken: zero.
- 2026-12-21 (owner, chooser) the cost comes from a dated price table per model (Gemini, and the Claude and GPT models agy offers), as Claude Code's does; a model outside the table shows no cost. Not taken: no cost.
- 2026-12-21 (owner: "pode rodar esse comando") the limits parser starts from the owner's `agy usage --json` of agy 1.6.1, kept as `src/agents/antigravity/tests/fixtures/usage-json-1.6.1.json` (no account data in it). Its shape: `command.data.groups[]` (`Gemini Models`, `Claude and GPT models`), each with `buckets[]` of `{id, name, window: "weekly" | "5h", remaining_fraction, reset_time?}`; a bucket never used has no `reset_time`; `response` repeats it as a tab-separated table. Each bucket becomes one limit window labelled by its group, `usedPercent = (1 - remaining_fraction) * 100`.

### Acceptance

- A1: an agy started in a terminal with `--conversation <id>` shows its conversation in the chat, new turns within 1 s, and says which source served.
- A2: an agy with no exact evidence offers "Choose a conversation" from its cwd's conversations.
- A3: the usage bar shows agy's model, context and tokens, and its 5-hour and weekly limits when signed in with a Google account.

### Plan

Written after the shared port and helper slices are planned (issue 0038), from the design of 2026-12-21 and the advisor's changes: records and reading first (no capture needed), then the Docker capture, the transcript strategy, the database strategy, binding and the chooser, then usage.
