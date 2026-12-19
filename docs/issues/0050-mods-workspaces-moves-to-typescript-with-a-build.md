---
type: Issue
title: mods/workspaces moves to TypeScript with a build
description: mods/workspaces moves from plain JavaScript to TypeScript with a build, after release 0.1.23.
status: open
timestamp: 2026-12-19T23:35:12Z
---

## 0050. mods/workspaces moves to TypeScript with a build

## What / Why

`mods/workspaces` (the sidebar, the spaces, the workspace switcher and the agents list: 15 files, about 5,400 lines) is plain JavaScript with no build, while every plugin is TypeScript built into the mod's `.js`. The rule came from cloning Herdr's shipped mods to keep them diffable against each Herdr release; in 28 commits on `mods/workspaces` none ever brought a change from Herdr's mods, and the code has diverged past any useful diff. What changes with each Herdr release is the mod API (`herdr.d.ts`), which a TypeScript build checks at compile time.

### Scope

- `mods/workspaces` sources move to TypeScript under a build that emits the mod's `.js`, like the plugins; the package ships the emitted `.js`.
- ADR 0003 and ADR 0006 drop the plain-JavaScript rule for `mods/workspaces` when the migration lands.
- Not yet specified: the slice order and whether `workspaces` becomes a plugin folder or keeps its root place.

### Decision

- 2026-12-19 (owner) migrate `mods/workspaces` to TypeScript with a build, after release 0.1.23. Not taken: keeping plain JavaScript to diff against Herdr's shipped mods (never used in 28 commits); dropping the comparison and migrating before the release (moves the release).
- 2026-12-19 (session, cheap) the sidebar's shared helpers (`find`, `narrow`, `toggleSidebar`) move into `mods/workspaces/sidebar.js` now, imported by `agents.js`, `chrome.js` and `spaces.js`, ending their duplication; the file becomes TypeScript with the rest.

### Acceptance

- A1: Every file under `mods/workspaces` is built from TypeScript, and the installed mod behaves as before (the end-to-end harness passes).
- A2: A change to Herdr's mod API that breaks `mods/workspaces` fails the typecheck.

### Plan

- S1: the migration plan, sliced by file group, after release 0.1.23 | files: docs | after: none
