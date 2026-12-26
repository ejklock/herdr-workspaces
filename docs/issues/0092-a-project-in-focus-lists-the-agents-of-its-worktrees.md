---
type: Issue
title: A project in focus lists the agents of its worktrees
description: In focus the project is every space at the same repository, for the agents list, the status bar and the notice of the others.
status: closed
timestamp: 2026-12-26T09:19:53Z
---

## 0092. A project in focus lists the agents of its worktrees

A worktree has a space of its own, so in focus its agents were missing from the project's list and, when one waited for the person, the footer told of it as if it were of another project. In focus the project is now every space at the same repository. It comes on top of [issue 0068](0068-the-sidebar-can-show-one-project-at-a-time.md).

### Scope

- In: the agents list, the status bar and the footer's notice while a project is in focus.
- Out: the files, the changes, the search and the tabs, which stay the shown space's; the projects list, where each space keeps a row of its own.

### Acceptance

- A1: in focus the list has the agents of every space at the repository of the shown one, on the same machine, and the list is the same from any of them.
- A2: the last line of a card says its branch; a card of another space with no branch, as a chat's, says the space's name.
- A3: a click on a card shows its space, and the focus stays.
- A4: the status bar counts the same agents, and the footer's notice tells only of the others.
- A5: git is asked once for each folder, only in focus; one that could not be asked about is asked again after a minute.
- A6: a space keeps its project while git has not answered for the folder it moved to, and one whose only terminal is behind a chat is where that terminal's program works, whatever folder the space was opened from.

### Plan

- S1: the agents of a project's worktrees in focus | files: src/plugins/workspaces/, test/agents/ | after: none | proof: `sh test/agents/run.sh sidebar` passes 55 checks in a real Herdr, among them "in focus the agents of the project's worktrees are listed too, and a click shows their space"; `npm test --workspace src/plugins/workspaces` passes 1,125 tests
