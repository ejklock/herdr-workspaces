---
type: Issue
title: The chat draws only the rows of a long turn near the screen
description: Inside a long turn the chat builds the rows and the calls on screen and a screen and a half on each side, with one space as tall as each run of the others, and a sub-agent conversation the same way.
status: closed
timestamp: 2026-12-25T19:21:34Z
---

## 0085. The chat draws only the rows of a long turn near the screen

Herdr draws every element of the chat again at each frame. Since issue 0084 the chat builds only the turns near the screen, but it builds each of them whole. The turn an agent works on is often the longest of the conversation: with one running turn of 120 commands, typing keeps the main thread between 85% and 99% busy, as 61 short turns did before.

### Scope

- In: the rows of a turn, the calls of a group and the rows a "Worked" row folds, in the main conversation and in a sub-agent's, and the turns of a sub-agent's conversation.
- Out: the parts of one row, such as a long text or a long output, and the first draw of a conversation, which still builds every row once to know its height.

### Decision

- 2026-12-24 (owner) everything is made as fast as it can be, with low use of resources, and each change says its Big-O and is measured.
- 2026-12-25 (owner) the cut of issue 0084 goes on inside the long turns, on a branch and a pull request of its own.

### Acceptance

- A1: at rest, a chat over one long turn builds the rows and the calls on screen and at least one screen of them on each side, and one space for each run of the others. A sub-agent's conversation is built the same way.
- A2: the area is as tall and as far scrolled as with every row built, so nothing on screen moves as rows come and go.
- A3: a row whose height is not known or not at rest, that shows a running sub-agent or a picture still to come, or that changed, is built wherever its turn is built. A new line of the running turn does not have the rows it left alone built again.
- A4: a wheel or a trackpad never brings an empty stretch on screen, in the main conversation or in a sub-agent's.
- A5: typing and scrolling over one turn of 120 commands cost the main thread clearly less than before, measured in Herdr, and a conversation of short turns costs no more.

### Plan

- S1: the window of issue 0084 in levels: an area's turns, a turn's rows, a group's calls | files: src/plugins/agents/src/ui/conversation/, src/plugins/agents/tests/ui/conversation/ | after: none | proof: on 2026-12-25 the 3,924 tests of the plugin pass; in Herdr 0.1.21 with one running turn of 120 commands the main thread goes from 135 to 69 ms/s at rest, from 985 to 515 typing and from 846 to 500 turning the wheel, and 61 short turns read the same as before; 33 pictures of a scroll up and back are the same pixel by pixel; none of 717 filmed frames of hard flings has an empty stretch; the 64 checks of the chat's proof pass
