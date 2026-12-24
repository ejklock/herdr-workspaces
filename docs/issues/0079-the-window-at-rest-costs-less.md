---
type: Issue
title: The window at rest costs less
description: The list of agents is drawn again only when a card's time reads another, and the chat button's mod reads the panes twice a second while no toggle runs.
status: closed
timestamp: 2026-12-24T16:10:54Z
---

## 0079. The window at rest costs less

### Scope

A window that nobody touches still worked: every second the list of agents was drawn again and Herdr painted its whole window, and ten times a second the mod behind the chat button read every pane.

- In: how often the list of agents is drawn again for the time on its cards, and how often the panes are read for the chat button of their headers.
- Out: what a chat off screen costs (an item of its own), and the list of spaces, which still looks four times a second.

### Decision

- 2026-12-24 (owner) everything is made as fast as it can be, with low use of resources, and each change says its Big-O and is measured.

### Acceptance

- A1: the list of agents is drawn again for its times only when the text of a card's time changes, and never while no agent is listed.
- A2: the time on a card is right to the second under a minute, and to the minute from there on, as before.
- A3: with no toggle running the panes are read twice a second; while one runs, or one waits to be repaired, ten times a second.
- A4: the headers of the panes a toggle left take their buttons as the toggle ends.

### Plan

- S1: the list of agents is drawn again only when a card's time reads another, and the panes are read twice a second at rest | files: src/plugins/workspaces/src/ui/agents/update.ts, src/plugins/workspaces/tests/ui/agents/, src/plugins/agents/src/ui/chat-toggle/program.ts, src/plugins/agents/src/adapters/chat-toggle.ts, src/plugins/agents/tests/chat/ | after: none | proof: on 2026-12-24 the 3,841 agents tests and 1,049 workspaces tests pass; a real Herdr with the change of this issue and of the chats off screen passes its 64 checks; at rest the app's CPU goes from 52.0 and 53.0 to 40.2 and 41.7 ms/s, arms alternated
