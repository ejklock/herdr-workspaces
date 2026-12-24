---
type: Issue
title: The new-space key does nothing while the Spaces view is hidden
description: The key bound to workspaces.new-space makes no space while the sidebar shows Files, Changes or Search, because the block that waits for it is hidden.
status: open
timestamp: 2026-12-24T03:25:31Z
---

## 0069. The new-space key does nothing while the Spaces view is hidden

The key bound to `workspaces.new-space` makes no space while the sidebar shows Files, Changes or Search.

### Scope

- In: which block of the workspaces mod waits for the mod's key commands.
- Out: the "+" menu of the spaces list, which only shows with that list.

### Decision

- 2026-12-24 (measured, Herdr 0.1.21) A block hidden in the sidebar's stack receives no key command: in `sh test/agents/run.sh sidebar` the command `workspaces.focus-space`, first awaited by the spaces list, did not arrive while Files was shown, and arrived once the header awaited it. The spaces list is the only one that awaits `new-space`, so the same holds for it; that command itself was not run.

### Acceptance

- A1: the key bound to `workspaces.new-space` makes the same space with the Spaces, Files, Changes and Search views shown, one and not two.

### Plan

- S1: the header takes the command and the spaces list no longer waits for it | files: src/plugins/workspaces/src/ui/chrome/, src/plugins/workspaces/src/ui/spaces/ | after: none
