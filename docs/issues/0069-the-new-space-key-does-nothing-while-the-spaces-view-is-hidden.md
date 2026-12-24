---
type: Issue
title: The new-space key does nothing while the Spaces view is hidden
description: The key bound to workspaces.new-space makes no space while the sidebar shows Files, Changes or Search, because the block that waits for it is hidden.
status: closed
timestamp: 2026-12-24T03:25:31Z
---

## 0069. The new-space key does nothing while the Spaces view is hidden

The key bound to `workspaces.new-space` makes no space while the sidebar shows Files, Changes or Search.

### Scope

- In: which block of the workspaces mod waits for the mod's key commands.
- Out: the "+" menu of the spaces list, which only shows with that list.

### Decision

- 2026-12-24 (measured, Herdr 0.1.21) A block hidden in the sidebar's stack receives no key command: in `sh test/agents/run.sh sidebar`, with the spaces list waiting for it, `workspaces.new-space` made no space while Files was shown.

### Acceptance

- A1: the key bound to `workspaces.new-space` makes the same space with the Spaces, Files, Changes and Search views shown, one and not two.

### Plan

- S1: the header takes the command and the spaces list no longer waits for it | files: src/plugins/workspaces/src/ui/, src/plugins/workspaces/src/adapters/, src/plugins/workspaces/src/roles/, src/plugins/workspaces/src/kernel/, test/agents/ | after: none | proof: `sh test/agents/run.sh sidebar` 51/51 in real Herdr, the check "the new-space key makes one space with Files, Changes and the spaces shown"; Search is hidden the same way and was not run
