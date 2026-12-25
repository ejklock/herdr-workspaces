---
type: Issue
title: The chat goes on following the newest row after a send
description: A draw that finds a scroll area at its end tells the watch, so content that shrinks and grows between two looks is not taken for the person scrolling up.
status: closed
timestamp: 2026-12-25T23:29:16Z
---

## 0086. The chat goes on following the newest row after a send

Now and then, right after a message is sent, the chat stops following its newest row and shows the button "Latest", though the person did not scroll. What the agent writes next then lands under the edge of the screen.

A message sent stands as a row with "Sending…" until the transcript holds it. As it lands, the content gets shorter, which takes the area up with its end, and the group of its first call unfolds, which makes the content longer. The chat looks at the area each 100 ms: when both fall between two looks, it finds the area higher than before and short of the end, which is how it knows a person who scrolled up. Measured in Herdr 0.1.21: 2 of 80 sends.

### Scope

- In: what the chat takes for the person scrolling up, in the main conversation and in a sub-agent's.
- Out: how often the chat looks at the area.

### Decision

- 2026-12-25 (owner) the fix goes on a branch and a pull request of its own, after issue 0085, whose proof found it.

### Acceptance

- A1: an area that follows its newest row goes on when its content shrinks and grows between two looks.
- A2: an area the person scrolls up stops following at the next look, also when draws come between the looks.
- A3: in Herdr, a chat goes on following over many sends, where one in forty made it stop.

### Plan

- S1: a draw that finds an area at its end tells the watch, which compares the next look with it | files: src/plugins/agents/src/chat-view/scroll.ts, src/plugins/agents/src/ui/conversation/view/areas.ts, src/plugins/agents/src/ui/scroll/update.ts, src/plugins/agents/tests/ui/conversation/areas.test.ts | after: none | proof: on 2026-12-25 the 3,928 tests of the plugin pass; in Herdr 0.1.21 none of 180 sends stops the chat from following, where 2 of 80 did; the 64 checks of the chat's proof pass
