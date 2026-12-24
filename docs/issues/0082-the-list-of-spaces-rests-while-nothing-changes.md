---
type: Issue
title: The list of spaces rests while nothing changes
description: The list of spaces looks at Herdr when a space, a pane or a machine changes and every five seconds at rest, in place of four times a second, and asks for no machine list while nobody sees it.
status: closed
timestamp: 2026-12-24T21:49:17Z
---

## 0082. The list of spaces rests while nothing changes

The list of spaces read every space, pane and machine of Herdr four times a second, and asked `hc` for the machines every 15 seconds, also with the window hidden or another view of the sidebar shown. Herdr already draws the list again when one of them changes.

### Scope

- In: when the list of spaces looks at Herdr, at the git of its places and at the list of machines.
- Out: what the list shows, and the clocks of the other views.

### Decision

- 2026-12-24 (owner) everything is made as fast as it can be, with low use of resources, and each change says its Big-O and is measured.

### Acceptance

- A1: a new space, a pane that moved to another folder, a command that ended and a machine that is back are looked at as soon as Herdr draws the list for them.
- A2: at rest the clock looks every 5 s; while a new space waits for its git, or a new window for its first space, every 250 ms as before.
- A3: while nobody can see the list, `hc machine ls` does not run and no place is looked at for its age; the machines are asked for as soon as the list is back.

### Plan

- S1: the list of spaces looks at Herdr when something changed, and by a slow clock at rest | files: src/plugins/workspaces/src/ui/spaces/, src/plugins/workspaces/src/adapters/spaces.ts, src/plugins/workspaces/tests/ui/spaces/ | after: none | proof: on 2026-12-24 the 1,059 tests of the plugin pass; in Herdr 0.1.21 with seven spaces, against the version before, the main thread goes from 10.6 to 6.8 ms/s with the list shown, from 10.5 to 6.1 with the Files view shown and from 7.3 to 2.8 with the window hidden; a new space is looked at after 65 ms, 157 before; `hc machine ls` runs 4 times a minute with the list shown and none without it
