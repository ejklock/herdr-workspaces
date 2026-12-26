---
type: Issue
title: A project in focus opens in a window of its own
description: Open in new window gives the project in focus a Herdr window of its own, with its agents and its last file.
status: closed
timestamp: 2026-12-26T04:22:33Z
---

## 0089. A project in focus opens in a window of its own

A workspace can be opened in a Herdr window of its own, and a project in focus could not: working on two projects side by side meant one window that goes back and forth. The focus now opens in a window of its own too. It comes on top of [issue 0068](0068-the-sidebar-can-show-one-project-at-a-time.md), which left it for later, and uses the window of [issue 0008](0008-open-the-active-workspace-in-a-new-herdr-window.md).

### Scope

- In: "Open in new window" in a space's menu and in the header in focus; what the new window starts with.
- Out: two windows that tell each other what they do after both are open. A chat opened in one window later is not known as that agent's chat in the other.

### Decision

- 2026-12-26 (owner) The focus on a project also opens in a new window, as a workspace does.

### Acceptance

- A1: the button beside the exit in the header in focus, and "Open in new window" in a space's menu, open a Herdr window that starts in focus on that project; the first window stays on what it showed.
- A2: the new window lists the project's agents, those shown as chats in the first window included, and brings back the file last open in the project there.
- A3: a project that already has its window open gets a notification, and no second window.
- A4: the window of a workspace and the window of one of its projects are two windows, each with its own state.

### Plan

- S1: the focus opens in a window of its own, from the header and from a space's menu | files: src/plugins/workspaces/, src/plugins/agents/src/adapters/toggle-memory.ts, src/core/kernel/, test/agents/ | after: none | proof: `sh test/agents/run.sh sidebar` 54/54 in real Herdr, the check "the project in focus opens in a window of its own, with its agents"; the last file (A2) by the unit tests alone; macOS not tried
