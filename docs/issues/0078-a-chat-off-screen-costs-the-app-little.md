---
type: Issue
title: A chat off screen costs the app little
description: A chat whose pane is off screen looks at the app twice a second on one timer, asks for no draw, and catches up in the first draw back on screen.
status: closed
timestamp: 2026-12-24T15:10:12Z
---

## 0078. A chat off screen costs the app little

### Scope

Each chat looked at the app thirty times a second on three timers, with a fourth for its queue, also in a tab nobody saw: four hidden chats cost Herdr more than the rest of the window at rest.

- In: how often a chat looks at the app while its pane is off screen, on how many timers, which of the lists a look at the status of an agent reads, and the draws a chat off screen asks for.
- Out: what the window spends at rest with no chat, an item of its own.

### Decision

- 2026-12-24 (owner) everything is made as fast as it can be, with low use of resources, and each change says its Big-O and is measured.

### Acceptance

- A1: a chat in another tab, in a space not shown or behind a hidden window reads the lists of the app five times less often, on one timer, and asks for no draw.
- A2: the first draw of a chat back on screen shows the status its agent has then, and the chat looks as often as before from there on.
- A3: the status of a terminal whose agent reports it is read from the list of agents alone.
- A4: a message queued behind a turn still goes out with its chat hidden, and with every chat closed.

### Plan

- S1: a chat off screen looks at the app twice a second on one timer and asks for no draw, and the status of an agent reads one list | files: src/core/view-program/src/loop.ts, src/core/view-program/src/program.ts, src/core/view-program/tests/loop.test.ts, src/plugins/agents/src/adapters/own-pane.ts, src/plugins/agents/src/adapters/terminals.ts, src/plugins/agents/src/chat-view/looks.ts, src/plugins/agents/src/chat-view/state.ts, src/plugins/agents/src/roles/conversation.ts, src/plugins/agents/src/ui/conversation/, src/plugins/agents/src/ui/own-pane/model.ts, src/plugins/agents/tests/ | after: none | proof: on 2026-12-24 the 3,852 agents tests and 158 loop tests pass; a real Herdr with this change and the one for the window at rest passes its 64 checks; four hidden chats add 43 and 25 ms/s to the app's CPU where main adds 117 and 93, arms alternated
