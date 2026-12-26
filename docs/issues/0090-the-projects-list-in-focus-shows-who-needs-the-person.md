---
type: Issue
title: The projects list in focus shows who needs the person
description: The name of the project in focus opens a list with badges, agents' states and typing to filter; who needs the person comes first.
status: closed
timestamp: 2026-12-26T04:35:08Z
---

## 0090. The projects list in focus shows who needs the person

The list the project's name opens in focus had the same folder icon for every space, no state and no search: with 29 spaces it showed eleven rows and nothing told which project waits for the person. It becomes a list to find a project by who needs the person, by its badge, or by a few typed letters. It comes on top of [issue 0068](0068-the-sidebar-can-show-one-project-at-a-time.md).

### Scope

- In: the popup the name of the project in focus opens.
- Out: the spaces list of the sidebar, and choosing a project to open in a window of its own from this list ([issue 0089](0089-a-project-in-focus-opens-in-a-window-of-its-own.md) has the button for it).

### Acceptance

- A1: each project shows its badge as the sidebar draws it, its branch, and how many of its agents wait for the person, are done and work; an agent shown as a chat counts too.
- A2: the projects with an agent that waits for the person come first, and no row moves while the list is open.
- A3: typing filters by name or branch, in any case and with or without accents; the arrows and Enter choose, and the row the keyboard is on is always in sight.
- A4: Enter at once goes to the first project that is not the shown one.

### Plan

- S1: the list of projects as a popup of its own | files: src/plugins/workspaces/, src/core/view-program/src/testing/, test/agents/ | after: none | proof: `sh test/agents/run.sh sidebar` passes 54 checks in a real Herdr, among them "the focus starts from a space's card, moves to another project from its name, and answers its key command"; `npm test --workspace src/plugins/workspaces` passes 1,092 tests
