---
type: Issue
title: The chat draws only the turns near the screen
description: The chat builds the turns on screen and a screen and a half on each side, with one space as tall as each run of the others, in place of every turn of the conversation.
status: closed
timestamp: 2026-12-25T18:17:18Z
---

## 0084. The chat draws only the turns near the screen

Herdr draws every element of the chat again at each frame: a caret that blinks, a key, a step of a scroll. The chat built every turn of the conversation, so what a frame cost grew with the conversation: with 61 short turns, typing kept the main thread about 85% busy.

### Scope

- In: which turns of the main conversation the chat builds.
- Out: a sub-agent's view, whose conversation is most often one long turn, the rows inside one turn, and the first draw of a conversation, which still builds every turn once to know its height.

### Decision

- 2026-12-24 (owner) everything is made as fast as it can be, with low use of resources, and each change says its Big-O and is measured.
- 2026-12-25 (owner) the chat draws only the turns near the screen, on a branch and a pull request of its own.

### Acceptance

- A1: at rest, a chat over a long conversation builds the turns on screen and at least one screen of them on each side, and one space for each run of the others.
- A2: the area is as tall and as far scrolled as with every turn built, so nothing on screen moves as turns come and go, and the button to the newest row, the follow of a stream and an earlier page end where they did.
- A3: a turn whose height is not known or not at rest, that shows a running sub-agent or a picture still to come, or that changed, is built wherever it is.
- A4: a wheel or a trackpad never brings an empty stretch on screen: the turns are built in the frame of the scroll that needs them. A scroll bar dragged far may, until the next look, 100 ms later at most.
- A5: typing and scrolling over 61 turns cost the main thread clearly less than before, measured in Herdr.

### Plan

- S1: the window of the main area, from the measured heights of the turns | files: src/plugins/agents/src/ui/conversation/, src/plugins/agents/src/ui/scroll/, src/plugins/agents/src/chat-view/scroll.ts, src/plugins/agents/src/adapters/scroll.ts, src/plugins/agents/tests/ | after: none | proof: on 2026-12-25 the 3,908 tests of the plugin pass; in Herdr 0.1.21 with 61 short turns the main thread goes from 70 to 38 ms/s at rest, from 794 to 455 typing and from 708 to 431 turning the wheel; twelve pictures of a scroll up and back are the same pixel by pixel; the 64 checks of the chat's proof pass
