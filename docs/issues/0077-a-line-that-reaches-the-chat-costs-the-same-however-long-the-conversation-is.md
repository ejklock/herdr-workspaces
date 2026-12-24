---
type: Issue
title: A line that reaches the chat costs the same however long the conversation is
description: A line that reaches the chat joins the turns already drawn instead of having the whole conversation built again, so its cost stops growing with the conversation.
status: closed
timestamp: 2026-12-24T14:04:39Z
---

## 0077. A line that reaches the chat costs the same however long the conversation is

### Scope

Each line that reached the chat had the whole conversation found, drawn into turns and compared again, at a cost that grew with every line held: 5 ms a line with 4,000 lines held and 74 ms with 48,000, in Node.

- In: how the Claude Code and Pi adapters turn lines into turns, how the chat turns turns into rows, and how the sub-agents of the turns are found.
- Out: drawing only the turns on screen, the timers and processes of an idle window, and the search panel, each an item of its own.

### Decision

- 2026-12-24 (owner) everything is made as fast as it can be, with the data structure that fits, and each change says its Big-O and is measured.

### Acceptance

- A1: a line that continues the conversation costs the same however many lines are held.
- A2: the turns after each line are those that reading all the lines at once gives.
- A3: a turn no line changed is the same object after the line, and its rows are not made again.

### Plan

- S1: a line joins the turns drawn, for Claude Code and Pi, and rows and sub-agents are read per changed turn | files: src/agents/port/src/turn-drafts.ts, src/agents/port/src/conversation.ts, src/agents/claude-code/src/, src/agents/pi/src/transcript.ts, src/plugins/agents/src/chat-view/rows.ts, src/plugins/agents/src/chat-view/subagent-lines.ts, src/agents/*/tests/ | after: none | proof: with 1,000, 4,000 and 8,000 lines held a line costs 0.2 ms in Node with no JIT, where `main` costs 2, 5 and 9 ms; the turns are those of `main` after each line of 240 real transcripts and of 90,000 random ones; `src/agents/claude-code/tests/drawn-chain.test.ts`, `src/agents/pi/tests/transcript.test.ts`, `src/agents/port/tests/turn-drafts.test.ts`
