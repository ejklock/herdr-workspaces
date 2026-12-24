---
type: Issue
title: Files and Git follow the space of the chat in focus
description: With a chat in focus, the Files and Git tabs of the sidebar kept the folder shown last; both now read a chat as the terminal behind it and keep a folder only within its space.
status: closed
timestamp: 2026-12-24T13:16:59Z
---

## 0075. Files and Git follow the space of the chat in focus

With a chat pane in focus, the sidebar's Files and Changes tabs kept the folder shown last, also after the owner moved to another space. Herdr gives a mod's pane no terminal and no folder, so both views read a chat as an editor and stayed where they were, or fell back to the folder the space was opened from.

### Scope

- In: which folder and machine `editor-files` and `editor-changes` show for the pane in focus.
- Out: the Search view, which searches the space's own folder.

### Decision

- 2026-12-24 (owner) in chat mode the Files and Git tabs show the current space, not the one opened last.

### Acceptance

- A1: with the chat of a terminal in focus, both tabs show that terminal's folder, on its machine.
- A2: moving to another space moves both tabs, whatever pane has the focus there.
- A3: with an editor in focus, both tabs stay where they were within the same space.

### Plan

- S1: both views read a chat pane as the terminal behind it and keep a folder only within its space | files: src/plugins/editor/ | after: none | proof: `tests/kernel/focused-place.test.ts`; in Herdr 0.1.21 two spaces shown as chats each show their own folder in both tabs, where the version before showed the folder the spaces were opened from
