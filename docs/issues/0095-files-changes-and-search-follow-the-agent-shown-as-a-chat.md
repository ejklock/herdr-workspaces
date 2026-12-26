---
type: Issue
title: Files, Changes and Search follow the agent shown as a chat
description: The sidebar's Files, Changes and Search views show the folder the agent behind a chat works in, not the one its terminal was opened in.
status: closed
timestamp: 2026-12-26T14:44:30Z
---

## 0095. Files, Changes and Search follow the agent shown as a chat

## Files, Changes and Search follow the agent shown as a chat

With an agent shown as a chat, the sidebar's Files, Changes and Search views took the folder from Herdr's list of terminals. That folder is the one the terminal was opened in and never moves, so an agent started after a `cd`, or one that went to a worktree, had another folder's files beside its conversation. The running program's folder comes only from `hc get`, which the chat already asks for. Follows [issue 0075](0075-files-and-git-follow-the-space-of-the-chat-in-focus.md).

### Scope

- In: the folder the editor's Files, Changes and Search views show for a chat pane, in focus or beside another mod's pane.
- Out: the folder a new terminal of the space starts in; the branch on a chat's card.

### Acceptance

- A1: with a chat in focus, the three views show the folder its agent works in, on its machine.
- A2: when the agent moves, they follow at the end of its turn, or within 30 s while the turn runs.
- A3: while the chat has not learned the folder, they show the one the terminal was opened in, as before.
- A4: no program is started for it, and a folder that did not move redraws nothing.

### Plan

- S1: the chat shares where its agent works and the three views read it | files: src/core/kernel/, src/plugins/agents/, src/plugins/editor/, test/agents/ | after: none | proof: `sh test/agents/run.sh sidebar` 58/58 in real Herdr, the check "the Files view of an agent shown as a chat lists the folder the agent works in", which opens the other folder's file without the change
