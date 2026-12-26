---
type: Issue
title: The sidebar can show one project at a time
description: "Focus turns the sidebar into one project's own: its files and agents, with a notice for the others."
status: closed
timestamp: 2026-12-24T02:48:58Z
---

## 0068. The sidebar can show one project at a time

With several projects in one window their spaces, agents and terminals are listed together. Focus turns the sidebar into the project's own: its files first, then its agents, and nothing of the others but a notice when one of their agents needs the person.

### Scope

- In: the Workspaces layout's sidebar and header, the space menu, the space card, the status bar, the sidebar's agents list, and the editor plugin's opening of a file.
- Out: a window per project and a Home tab per space, the two other designs the owner saw on 2026-12-23. A window per project can come later on top of this one.

### Decision

- 2026-12-23 (owner) Focus is the same window showing one space, chosen over a window per project and over a Home tab per space. It opens on the project's files; the terminal is an option.
- Focus is one switch per window, and the project in focus is the space the window shows, so Files, Changes, Search and the tabs, which follow the shown space today, never disagree with the header. S2, S3 and S4 obey it.
- 2026-12-24 (owner) The sidebar in focus lists no terminals: the list repeated the tabs, which show them and open a new one. S6 removes what S3 added for it.
- 2026-12-26 (owner) Focus on the space already shown keeps what is on screen, a chat included; the last file comes back only when coming from another space. S7 changes what S5 did.

### Acceptance

- A1: "Focus on this space" in a space's menu shows that space, its files in the sidebar, its name in the header and only its own agents below; the exit in the header brings back every space.
- A2: focus outlives a restart of the window, and each window has its own.
- A3: with an agent of another space blocked, the sidebar in focus says how many need the person and in which space, and a click goes there.
- A4: in focus the list of the space's agents starts a new one with `+`, and no terminal is listed.
- A5: the project's name in the header changes to another project without leaving focus, and a key does what the menu item does.
- A6: entering focus from another space, or in a window opened for the space, shows the file last open in it, when there was one, in its pane or in a tab of its own; entering focus on the space already shown keeps the tab and the pane on screen, such as a chat.

### Plan

- S1: focus is entered from the space's menu and left from the header; the sidebar shows the space's files and, under them, its agents | files: layouts/Workspaces.json, src/plugins/workspaces/src/kernel/, src/plugins/workspaces/src/ui/chrome/, src/plugins/workspaces/src/ui/agents/, src/plugins/workspaces/src/ui/menu/, src/plugins/workspaces/src/roles/, src/plugins/workspaces/tests/, test/agents/ | after: none | proof: `sh test/agents/run.sh sidebar` 50/50 in real Herdr, the checks "Focus on this space shows one project's files and agents" and "the focus outlives a restart of the window"
- S2: the footer in focus goes back to all spaces and tells of agents of other spaces that need the person | files: src/plugins/workspaces/src/ui/chrome/, src/plugins/workspaces/src/ui/status/, src/plugins/workspaces/src/roles/ | after: S1 | proof: `sh test/agents/run.sh sidebar` 47/47 in real Herdr, the check "in focus the footer tells of an agent of another space that needs the person, and a click goes there"
- S3: the terminals of the space under its agents, each list with a `+` | files: src/plugins/workspaces/src/ui/agents/, src/plugins/workspaces/src/ui/chrome/, src/plugins/workspaces/src/adapters/ | after: S1 | proof: `sh test/agents/run.sh sidebar` 48/48 in real Herdr, the check "in focus the project's terminals are listed under its agents, and each list starts a new one"
- S4: the name in the header changes project, the space card has a focus icon, and `workspaces.focus-space` can have a key | files: src/plugins/workspaces/src/ui/chrome/, src/plugins/workspaces/src/ui/spaces/, src/plugins/workspaces/src/ui/menu/ | after: S1 | proof: `sh test/agents/run.sh sidebar` 49/49 in real Herdr, the check "the focus starts from a space's card, moves to another project from its name, and answers its key command"
- S5: the file last open in a space comes back with focus, in its pane or in a tab of its own | files: src/core/kernel/, src/plugins/editor/src/, src/plugins/workspaces/src/adapters/, src/plugins/workspaces/src/kernel/, src/plugins/workspaces/src/roles/, src/plugins/workspaces/src/ui/, test/agents/ | after: S1 | proof: `sh test/agents/run.sh editor` 42/42 in real Herdr, the check "the focus on a space brings back the file last open in it"
- S6: the terminals leave the sidebar in focus, and the agents keep their `+` | files: src/plugins/workspaces/src/ui/agents/, src/plugins/workspaces/src/ui/chrome/, src/plugins/workspaces/src/adapters/, test/agents/ | after: S3 | proof: `sh test/agents/run.sh sidebar` 50/50 in real Herdr, the check "in focus the + of the agents opens Herdr's menu of a new tab"
- S7: focus on the space already shown keeps what is on screen | files: src/plugins/workspaces/src/adapters/, src/plugins/workspaces/src/ui/chrome/, src/plugins/workspaces/src/ui/switcher/, test/agents/ | after: S5 | proof: `sh test/agents/run.sh editor` 43/43 in real Herdr, the check "the focus on a space brings back the file last open in it", which also enters focus on the shown space and finds the same pane
