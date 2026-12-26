---
type: Issue
title: A long conversation opens at its end a part at a time
description: A conversation just opened shows its end in the first frame with rows and builds the rest a part at a time over the screen, which costs a long turn less of the main thread and moves nothing on screen.
status: closed
timestamp: 2026-12-26T01:43:12Z
---

## 0087. A long conversation opens at its end a part at a time

Until now a conversation just opened was drawn whole once, for the chat to know the height of each row. With one turn of 200 commands that draw held the main thread for up to 200 ms at a time, took 30 to 42 ms of the about 50 after which Herdr stops a draw and shows an error, and the end of the conversation came after frames that showed its top, an empty area or rows at another place.

### Scope

- In: the first draws of the main conversation and of a sub-agent's, and the programs the chat runs before it can read a conversation.
- Out: the time Herdr takes to start the chat, the reading of the agent's file, and the list of the agent's commands, which another process builds.

### Decision

- 2026-12-24 (owner) everything is made as fast as it can be, with low use of resources, and each change says its Big-O and is measured.
- 2026-12-25 (owner) the first opening of a long conversation is measured and then made faster, on a branch and a pull request of its own.

### Acceptance

- A1: the first frame with rows shows the end of the conversation, as it stays; no frame after it shows the top, an empty stretch or the rows at another place.
- A2: a person who scrolls up while the rest comes keeps on screen what they scrolled to.
- A3: one draw of a conversation that opens builds at most 40 new rows of each list, however long the conversation is, and no row before the commands it holds.
- A4: once it is open, the conversation is as tall and looks the same as one drawn whole.
- A5: opening a long conversation costs the main thread less than before, and a short one no more, measured in Herdr.
- A6: from the second opening on, the chat no longer asks the system which machine it is.

### Plan

- S1: a conversation opens at its end, a part of each list at a time | files: src/plugins/agents/src/ui/conversation/, src/plugins/agents/src/ui/blocks/slots.ts, src/plugins/agents/src/chat-view/scroll.ts, src/plugins/agents/tests/ui/ | after: none | proof: on 2026-12-25 the 3,949 tests of the plugin pass; in Herdr 0.1.21, 12 filmed openings go from the empty area to the last picture with nothing at another place between, and that picture is the same as before pixel by pixel; the main thread's medians go from 978 to 507 ms with 120 commands in a group, from 1,122 to 797 with text between them and from 1,404 to 986 with 200, and 61 short turns read 449 and 503 with ranges that overlap; the 64 checks of the chat's proof pass
- S2: the openings share the helper found by the first | files: src/plugins/agents/src/helper/runner.ts, src/plugins/agents/src/roles/conversation.ts, src/plugins/agents/tests/helper/runner.test.ts | after: none | proof: on 2026-12-25 the tests of the runner pass, and the trace of the second and later openings in Herdr 0.1.21 shows no `uname`
