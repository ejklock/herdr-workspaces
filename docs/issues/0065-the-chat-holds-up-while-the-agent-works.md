---
type: Issue
title: The chat holds up while the agent works
description: "What the owner's hand test of the chat found: a sub-agent's view that does not open, a refused second message, a slow send, the Steer and Queue switch and a view that opens at its first row."
status: closed
timestamp: 2026-12-23T22:30:37Z
---

## 0065. The chat holds up while the agent works

### Scope

What the owner found using the new chat on macOS on 2026-12-23, each a slice of its own: a working sub-agent whose view does not open, a second message refused while the agent works, a send that feels stuck, the Steer and Queue switch in the input card, and a running sub-agent's view that opens at its first row. It continues [issue 0054](0054-the-chat-view-becomes-programs.md), whose hand test found them.

- In: the chat view's drawing, the reading of Claude Code's prompt, the input card and the Workspaces layout's options in Settings > Look.
- Out: another channel between the chat and the agent than the terminal (a socket, the Agent SDK): [issue 0038](0038-chat-view-beside-a-running-agent-read-from-its-transcript.md) decided for the terminal on 2026-12-16, and changing it is the owner's decision after S3 says where a send's time goes.

### Decision

- 2026-12-23 (owner) the Steer and Queue switch leaves the input card and becomes an option in Settings, to give the card room.
- 2026-12-23 (owner) a send takes the text out of the field at once and moves with transitions.

### Acceptance

- A1: a working sub-agent with 60 real commands opens in Herdr with no "interrupted" error, and a draw of the chat costs no more for each command it already drew than mounting it.
- A2: with a message queued in Claude Code and its prompt empty, a second message goes out with no notice.
- A3: Enter adds no line to the field, and the field is empty at the next draw.
- A4: the input card has no switch; the option in Settings says what Enter does while the agent works, and Cmd or Ctrl and Enter does the other.
- A5: a running sub-agent's view opens at its newest row.

### Plan

- S1: each tool call, change to a file and shell fence is drawn by a small view of its own, and a command costs less to color | files: src/plugins/agents/src/ui/blocks/, src/plugins/agents/src/ui/conversation/view/, src/plugins/agents/src/chat-view/shell-syntax.ts, src/plugins/agents/src/roles/conversation.ts, src/plugins/agents/tests/ | after: none | proof: a working sub-agent with 61 commands opens in Herdr 0.1.21 where `main` shows "interrupted"; `tests/ui/conversation/long-conversation.test.ts`, `tests/ui/blocks/slots.test.ts`
- S2: the hint Claude Code writes in its empty prompt while messages are queued is read as an empty prompt | files: src/agents/claude-code/src/prompt.ts, src/agents/claude-code/tests/ | after: none | proof: `src/agents/claude-code/tests/prompt.test.ts` with the screens of a real Claude Code 2.1.357 at 40 and 28 columns
- S3: a send measured from the key to the empty field, then the extra line and the wait taken out, with a transition | files: src/plugins/agents/src/ui/composer/, src/plugins/agents/src/adapters/composer.ts, src/plugins/agents/src/ui/scroll/, src/plugins/agents/src/ui/conversation/view/, src/plugins/agents/src/roles/conversation.ts, src/plugins/agents/tests/ | after: S2 | proof: in Herdr 0.1.21, ten sends each, the field is first seen empty 317-375 ms after the key on `main`, with an extra line in all ten, and 42-199 ms after it on the branch, with none; 11 of 12 messages typed and pressed at 40 and 60 ms a key go out one by one, where `main` repeats the earlier ones; `test/agents/run.sh composer` 45 of 45; `tests/ui/composer/send-leaves-the-card.test.ts`, `tests/ui/scroll/update.test.ts`
- S4: Steer or Queue is an option of the layout and the switch leaves the card | files: layouts/Workspaces.json, bin/install, src/plugins/agents/src/ui/composer/, src/plugins/agents/src/ui/conversation/view/, src/plugins/agents/src/kernel/options.ts, src/plugins/agents/src/roles/conversation.ts, src/plugins/agents/tests/, test/agents/ | after: S3 | proof: in Herdr 0.1.21 the queue scenario of `test/agents/run.sh herdr` finds no Steer or Queue button and steers and queues with the keys, and `test/agents/run.sh sidebar` 45 of 45 with the option in Settings; `tests/ui/conversation/composer-card.test.ts`, `tests/kernel/options.test.ts`, `bin/install.test.js`
- S5: a running sub-agent's view opens at its newest row, though its group of calls grows after the first draw | files: src/plugins/agents/src/ui/sub-agent/, src/plugins/agents/src/ui/scroll/, src/plugins/agents/src/ui/conversation/, src/plugins/agents/tests/ | after: S1 | proof: in Herdr 0.1.21 the view of a running sub-agent with 20 commands opens at the last one, follows five more, stays where the person scrolled up while five more come and follows again at the end, where `main` stays at the first command; `tests/ui/sub-agent/update.test.ts`, `tests/ui/conversation/sub-agent-follow.test.ts`, `tests/ui/conversation/areas.test.ts`
