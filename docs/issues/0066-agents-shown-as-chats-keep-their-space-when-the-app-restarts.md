---
type: Issue
title: Agents shown as chats keep their space when the app restarts
description: An app started while another machine was away forgot that machine's chats, and + put their terminals in the shown space; both are fixed.
status: open
timestamp: 2026-12-23T23:23:12Z
---

## 0066. Agents shown as chats keep their space when the app restarts

After a restart of the app, agents of another machine that were shown as chats came under "Unplaced", and `+` put all of them in the space shown at that moment, another project's.

### Scope

- A chat pane keeps its terminal over a restart of the app, also when its machine is away at the start.
- `+` on an "Unplaced" row adds the terminal to the space of its own project and names that space first.

### Decision

- 2026-12-23 (owner) An agent must not end in another project's space: "isso não pode acontecer". This replaces the choice of [issue 0022](0022-unplaced-terminals-get-add-and-close-icons-placed-ones-can-leave-their-space.md) that adding goes to the shown space only.

### Acceptance

- A1: with a chat open on a second machine, the app restarted while that machine's link is down shows no "Unplaced" row, before and after the link is back, and the chat still turns into its terminal.
- A2: with a space of another project shown, `+` on a terminal whose folder another space works in adds it to that other space, named in the tooltip.

### Plan

- S1: a chat pane is forgotten only when its machine lists its panes, and `+` goes to the space of the terminal's folder | files: src/plugins/agents/src/chat/toggle-intent.ts, src/plugins/agents/src/ui/chat-toggle/, src/plugins/workspaces/src/kernel/rows.ts, src/plugins/workspaces/src/ui/spaces/ | after: none
- S2: the two-machine harness restarts the app with the link down, as the one-off run of S1 did | files: test/agents/chat-remote-proof.sh | after: S1
