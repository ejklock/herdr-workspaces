---
type: Issue
title: A chat at rest looks in full only when something moved
description: A chat on screen whose agent is at rest takes a cheap glance at each tick and runs its update only when something moved or twice a second, in place of thirty times.
status: closed
timestamp: 2026-12-25T17:03:06Z
---

## 0083. A chat at rest looks in full only when something moved

A chat on screen looked at the app in full ten times a second and ran its update for each look, also while its agent was at rest and nothing had changed.

### Scope

- In: when a chat on screen looks at the scroll, the panes, the field, the agents and the queue.
- Out: what the chat draws, the chat off screen, and the redraws Herdr makes for the caret that blinks.

### Decision

- 2026-12-24 (owner) everything is made as fast as it can be, with low use of resources, and each change says its Big-O and is measured.

### Acceptance

- A1: while nothing is under way and nothing moved, a chat on screen runs its update twice a second and not 30 times.
- A2: a scroll, a caret that moved, text typed, a focus that moved, an agent whose status changed and a draw reach the program at the next 100 ms tick, as before; a value the copies of the chat share does within 500 ms.
- A3: while a turn runs, a request waits for the person, the completion menu is open, a message sent waits to be shown or the keyboard is on its way, the chat looks ten times a second as before.

### Plan

- S1: one tick per chat, which takes a glance while the chat is settled and looks in full when the glance moved | files: src/core/view-program/, src/plugins/agents/src/chat-view/look-pace.ts, src/plugins/agents/src/ui/conversation/, src/plugins/agents/src/roles/conversation.ts, src/plugins/agents/tests/ | after: none | proof: on 2026-12-25 the 3,888 tests of the plugin and the 172 of the view programs pass; in Herdr 0.1.21 with one chat at rest, the same window going from one way to the other every 7 s, 20 readings each, the main thread goes from 30.5 to 23.4 ms/s (7.2 less, standard error 0.9) and the app from 89 to 82; the 64 checks of the chat's proof pass
