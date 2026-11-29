---
type: Issue
title: Spaces plus button offers a new space from a chosen folder
description: Turns the Spaces plus button into a menu with New space and New space from folder, which opens the system folder picker.
status: closed
timestamp: 2026-11-29T00:33:20Z
---

## 0027. Spaces plus button offers a new space from a chosen folder

## What / Why

On 2026-11-28 the owner asked for an option on the Spaces "+" to open a folder picker and choose where the new space lives. Today the "+" (`mods/workspaces/spaces.js:459` › `newSpace`) runs `space.new` with only `{ machine }` (`lib.js › newSpaceArgs`), so the space starts wherever Herdr decides, and the owner first has to `cd` into the folder in a terminal.

Herdr gives a mod `pickFolder({ prompt? })`, which opens the system folder picker on this machine and resolves with the folder or null (`herdr.d.ts:37-39`), and `space.new` takes `folder` (`herdr.d.ts:52`).

### Scope

- The Spaces "+" opens a small popup with "New space" (today's behavior) and "New space from folder…".
- "New space from folder…" opens `pickFolder`; a chosen folder runs `space.new` with that `folder` and the active workspace's `machine`; a cancel does nothing.
- The item is shown only when the new space's core runs on this computer: the picker lists this machine's folders, which an SSH core cannot open.
- A workspace with no core still opens Edit, as today, for both items.
- The `workspaces:new-space` key command keeps creating at once.

### Decision

- The "+" opens a menu with both items instead of creating at once, because the owner asked for an option on the "+". Session judgment, 2026-11-28. Not taken: the "+" always opening the picker; a second button beside the "+".
- "This computer" is decided from `hc machine ls --json`, which the Spaces block already reads (`spaces.js › refreshMachines`): the folder item shows for Default (no core) and for a core whose `target` is `sh -c`, the target every local core showed on 2026-11-28 (`hc machine ls --json` on the owner's machine); any other target, or a core missing from the list, hides it. That an SSH core shows another target is an inference: no SSH core was attached to check. Session judgment, 2026-11-28.

### Acceptance

- A click on "+" shows both items; "New space" behaves as the "+" did.
- "New space from folder…" makes a space in the chosen folder on the active workspace's core; a cancel makes nothing.
- The item is absent when the active workspace's core is an SSH machine.
- `node --test mods` and the quality gate pass.

### Plan

- S1: the Spaces plus button offers a new space from a chosen folder | files: mods/workspaces/spaces.js, mods/workspaces/lib.js, mods/workspaces/lib.test.js, mods/workspaces/menu.js or a new popup role, RECIPE.md, README.md | after: issue 0026 S2

### Outcome

Shipped in #21 (merge 977dee7; 042cb0f, 0b50aa1). The Spaces "+" menu offers "New space from folder…" with the system folder picker (button "Create space"), only for a core on this computer. Proved by `node --test mods`. Not verified: the picker on screen.
