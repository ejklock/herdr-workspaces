---
type: Issue
title: The list of sub-agents under the card folds and scrolls
description: The list under the input card is one line that counts the sub-agents by state and unfolds into an area that scrolls, since each sub-agent already has a row in the conversation.
status: closed
timestamp: 2026-12-24T12:01:00Z
---

## 0072. The list of sub-agents under the card folds and scrolls

## The list of sub-agents under the card folds and scrolls

The list under the input card repeats every sub-agent the conversation already draws a row for, and takes a line for each, so a turn with many of them leaves little of the chat.

### Scope

- In: the list of sub-agents under the input card, and at the foot of a sub-agent's view in place of the pane.
- Out: the sub-agents' rows in the conversation.

### Decision

- 2026-12-24 (owner) the list folds and scrolls.

### Acceptance

- A1: the list is one line that counts the sub-agents by state until a click unfolds it, and another click folds it.
- A2: ↓ in the empty field unfolds it on the last sub-agent, and Esc folds it again when the person had not unfolded it.
- A3: unfolded, it takes the height of a few entries, scrolls to the rest, and keeps the highlighted entry in sight.
- A4: it holds every sub-agent of the turn, however many.

### Plan

- S1: the list folds to one line and scrolls when unfolded | files: src/plugins/agents/src/chat-view/, src/plugins/agents/src/ui/, src/plugins/agents/tests/, test/agents/ | after: none | proof: tests/ui/conversation/sub-agent-list.test.ts, and twelve sub-agents in Herdr 0.1.21 in the Docker harness: the area holds 362 px in 182, opens at its newest entry, and the wheel, ↑ and ↓ scroll it
