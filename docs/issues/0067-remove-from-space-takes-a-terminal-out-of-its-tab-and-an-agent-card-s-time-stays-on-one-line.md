---
type: Issue
title: Remove from space takes a terminal out of its tab, and an agent card's time stays on one line
description: "Two sidebar defects: the menu item changes only a label, and a time over an hour wraps in the card."
status: open
timestamp: 2026-12-23T23:23:12Z
---

## 0067. Remove from space takes a terminal out of its tab, and an agent card's time stays on one line

Two defects of the sidebar and the pane menu, seen on 2026-12-23 and not yet fixed.

### Scope

- "Remove from space" in a placed terminal's pane menu takes the terminal out of its tab. Today it only removes the `herdr.space` label, and Herdr 0.1.21 leaves a terminal that has a pane where it is, so nothing visible happens; "Send back" (`terminal.park`) is what takes it out.
- The time in an agent card stays on one line. Today "1h 14m" breaks into two and overlaps the line below.

### Acceptance

- A1: "Remove from space" on a placed terminal closes its pane and lists the terminal under "Unplaced".
- A2: an agent in its status for over an hour shows its time on one line at the sidebar's default width.

### Plan

- S1: "Remove from space" parks the terminal | files: src/plugins/workspaces/src/kernel/rows.ts, src/plugins/workspaces/src/ui/ | after: none
- S2: the time in an agent card does not wrap | files: src/plugins/workspaces/src/ui/agents/view/ | after: none
