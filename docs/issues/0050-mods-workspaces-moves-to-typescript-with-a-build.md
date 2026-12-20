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
- 2026-12-20 (owner) start the migration now, before the chat parity slices of issue 0038. Not taken: after the chat parity slices (each visual tweak keeps editing loose numbers meanwhile); alternating one slice of each (both fronts slow down).
- 2026-12-20 (owner) the sidebar becomes a plugin folder, `plugins/workspaces/src/`, under the same build, lint and typecheck as the other plugins, with components in their own files (the agent card, its orb, its actions, the agents section) and font and size values as named tokens. Not taken: keeping `mods/workspaces` with a second build that emits the `.js` in place (a second build system unlike the plugins').

### Acceptance

- A1: Every file under `mods/workspaces` is built from TypeScript, and the installed mod behaves as before (the end-to-end harness passes).
- A2: A change to Herdr's mod API that breaks `mods/workspaces` fails the typecheck.

### Plan

- S1: the sidebar installs from a build: `mods/workspaces` moves to `plugins/workspaces` (sources under `src/`, still JavaScript checked by the type checker with `allowJs`/`checkJs`; SVGs and `mod.json` under `mods/workspaces/`), bundled by `bin/plugin/bundle.mjs` into `build/workspaces/mods/workspaces/main.js` and assembled by `bin/plugin/assemble`; `bin/install` builds it like the other plugins and copies the mod from the build; the package's `files`, `prepack` and `test` scripts, the release workflow, the tests that list packaged paths and the Docker harness follow; ADR 0003 and ADR 0006 drop the plain-JavaScript rule. Proof: `npm test` at the root, `bin/install` into a scratch app home, the sidebar harness. | files: mods/workspaces/**, plugins/workspaces/**, bin/install, package.json, package-lock.json, .github/workflows/release.yml, bin/package.test.js, bin/workflows.test.js, bin/install.test.js, test/agents/*, docs/adr/0003*, docs/adr/0006* | after: none
- S2: the shared helpers become strict TypeScript with typed models: `lib`, `sidebar`, `menu-items`, and their tests. | files: plugins/workspaces/src/{lib,sidebar,menu-items}.*, plugins/workspaces/tests/** | after: S1
- S3: the agents section as components: a token module (type scale 15/13/11, the orb's size and turn, the status colors' roles), the orb, the orb card, the activity card, the card's actions and the section, each in its own TypeScript file. | files: plugins/workspaces/src/agents.*, plugins/workspaces/src/agents/** | after: S2
- S4: spaces, chrome, status, switcher and window become TypeScript. | files: plugins/workspaces/src/{spaces,chrome,status,switcher,window}.* | after: S2
- S5: dialogs, menus and the entry (dialog, group-dialog, folder-chooser, menu, main) become TypeScript; `checkJs` and `allowJs` go; a change to Herdr's mod API that breaks the sidebar fails the typecheck (A2). | files: plugins/workspaces/src/{dialog,group-dialog,folder-chooser,menu,main}.*, plugins/workspaces/tsconfig*.json | after: S3, S4
