---
type: Issue
title: A long output in the chat scrolls to its end
description: An opened output was cut with no way to read its end, since Herdr does not scroll an area limited by its own max_h; the limit is now on a box around it.
status: closed
timestamp: 2026-12-24T13:09:40Z
---

## 0074. A long output in the chat scrolls to its end

A command's output opened with "… +N lines" was cut at 240 px and could not be scrolled, so its end could not be read. Herdr 0.1.21 measures the content of an area with a `max_h` of its own as tall as the area, and four more areas of the chat were made the same way.

### Scope

- In: a command's output, another tool's result, the wells of the cards look, the plan of a request, the queued messages.
- Out: the scroll areas of the editor and of the workspaces, which take their height from the pane.

### Decision

- 2026-12-24 (owner) long outputs that do not scroll are fixed.

### Acceptance

- A1: an opened output scrolls to its last line with the wheel.
- A2: over an output, the wheel moves the output alone until its end, and then the conversation.
- A3: the other four areas are made with the same box.

### Plan

- S1: one box limits the height and the area inside it scrolls | files: src/plugins/agents/src/ui/, src/plugins/agents/src/roles/conversation.ts, src/plugins/agents/tests/ | after: none | proof: tests/ui/conversation/scroll-box.test.ts, red before; A1 and A2 on a command's output in Herdr 0.1.21 in the Docker harness, not run there on the other four
