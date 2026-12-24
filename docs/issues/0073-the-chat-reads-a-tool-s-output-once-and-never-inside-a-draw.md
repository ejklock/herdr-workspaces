---
type: Issue
title: The chat reads a tool's output once and never inside a draw
description: A working sub-agent with long outputs made a draw of the chat take more than Herdr allows, since each new line read every output again; an output is now read once, as its line arrives.
status: closed
timestamp: 2026-12-24T12:20:57Z
---

## 0073. The chat reads a tool's output once and never inside a draw

Herdr stops a draw that takes about 50 ms and shows "This view could not be re-rendered / interrupted" in its place. The chat read the output of every loaded tool call again at each line that arrived, and for a sub-agent it did so inside the draw.

### Scope

- In: reading the tool calls of a conversation (Claude Code and Pi), and when a sub-agent's transcript is read.
- Out: the drawing of the rows (issue 0065).

### Decision

- 2026-12-24 (owner) the error the chat showed on their Mac with a working sub-agent is fixed.

### Acceptance

- A1: a call's output is read once, however many lines arrive after its result.
- A2: a sub-agent's transcript is read as its lines arrive, and a draw reads none of it.
- A3: a working sub-agent with long outputs opens and grows in Herdr with no "interrupted" error.

### Plan

- S1: a call is read once and a sub-agent is read outside the draw | files: src/agents/, src/plugins/agents/src/chat-view/subagents.ts, src/plugins/agents/tests/ | after: none | proof: the "what a change costs" cases of both transcripts and "reads what a sub-agent did as its lines arrive"; in Herdr 0.1.21 in the Docker harness, 248 commands with long outputs showed the error before and open now
