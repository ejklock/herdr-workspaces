---
type: Issue
title: Remove from space takes a terminal out of its tab, and an agent card's time stays on one line
description: "Two sidebar defects: the menu item changes only a label, and a time over an hour wraps in the card."
status: closed
timestamp: 2026-12-23T23:23:12Z
---

## 0067. Remove from space takes a terminal out of its tab, and an agent card's time stays on one line

Two defects of the sidebar and the pane menu, seen on 2026-12-23.

### Scope

- "Remove from space" in a placed terminal's pane menu takes the terminal out of its tab, still running. Two things kept it from doing so: a right-click on a terminal opened Herdr's own menu, which has no such item, because the layout named no `terminal_menu`; and the item only removed the `herdr.space` label, while Herdr 0.1.21 leaves a terminal that has a pane where it is.
- The pane menu keeps every item Herdr's own has, since `terminal_menu` replaces the menu and merges nothing.
- The time in an agent card stays on one line. "1h 14m" broke into two and overlapped the line below.

### Acceptance

- A1: "Remove from space" on a placed terminal closes its pane and lists the terminal under "Unplaced".
- A2: an agent in its status for over an hour shows its time on one line at the sidebar's default width.

### Plan

- S1: a right-click on a terminal opens the sidebar mod's pane menu, and its "Remove from space" clears the label and parks the terminal | files: layouts/Workspaces.json, src/plugins/workspaces/mods/workspaces/mod.json, src/plugins/workspaces/src/main.ts, src/plugins/workspaces/src/ui/menu/, src/plugins/workspaces/src/roles/menu.ts | after: none | proof: `sh test/agents/run.sh sidebar`, "Remove from space takes the terminal out of its tab and keeps it running"
- S2: the time in an agent card does not wrap | files: src/plugins/workspaces/src/ui/agents/view/card.ts | after: none | proof: `sh test/agents/run.sh sidebar`, "a time over an hour stays on its line in the agent's card"
