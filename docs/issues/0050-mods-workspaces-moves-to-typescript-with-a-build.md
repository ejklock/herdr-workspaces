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
- 2026-12-19 (session, cheap) the sidebar's shared helpers (`find`, `narrow`, `toggleSidebar`) move into `src/plugins/workspaces/src/sidebar.js` now, imported by `agents.js`, `chrome.js` and `spaces.js`, ending their duplication; the file becomes TypeScript with the rest.
- 2026-12-20 (owner) start the migration now, before the chat parity slices of issue 0038. Not taken: after the chat parity slices (each visual tweak keeps editing loose numbers meanwhile); alternating one slice of each (both fronts slow down).
- 2026-12-20 (owner) the sidebar becomes a plugin folder, `plugins/workspaces/src/`, under the same build, lint and typecheck as the other plugins, with components in their own files (the agent card, its orb, its actions, the agents section) and font and size values as named tokens. Not taken: keeping `mods/workspaces` with a second build that emits the `.js` in place (a second build system unlike the plugins').
- 2026-12-21 (session, cheap) the role table lives in `src/plugins/workspaces/src/roles/<role>.ts` (`#roles/*`), outside `src/mods/`: the cruiser's `entries-are-roots` rule treats every file under `src/mods/` as a host entry nothing may import, so role files there forced 9 baseline entries. Not taken: exempting imports inside one mod from the rule. The sidebar keeps the look's own-key check on the theme (`Object.hasOwn`); Herdr's `theme()` is a plain record.

### Acceptance

- A1: Every file under `mods/workspaces` is built from TypeScript, and the installed mod behaves as before (the end-to-end harness passes).
- A2: A change to Herdr's mod API that breaks `mods/workspaces` fails the typecheck.

### Plan

Approach: S1 stands as delivered. From S2 on, the sidebar follows [ADR 0012](../adr/0012-views-are-programs-with-a-pure-update-run-by-one-loop-per-mod.md) and [ADR 0013](../adr/0013-code-lives-under-a-root-src-as-private-workspace-packages-reached-through-their-exports.md): paths are under `src/plugins/workspaces/` (issue 0051 S1 moves the folder), each role becomes a program on the shared loop (issue 0053), and tokens live in `src/core/look`. The former S4 is split into S4 and S5, and the former S5 is S6. Waves are numbered across the whole migration; slices of one wave touch disjoint files.

- S1: the sidebar installs from a build: `mods/workspaces` moves to `plugins/workspaces` (sources under `src/`, still JavaScript checked by the type checker with `allowJs`/`checkJs`; SVGs and `mod.json` under `mods/workspaces/`), bundled by `bin/plugin/bundle.mjs` into `build/workspaces/mods/workspaces/main.js` and assembled by `bin/plugin/assemble`; `bin/install` builds it like the other plugins and copies the mod from the build; the package's `files`, `prepack` and `test` scripts, the release workflow, the tests that list packaged paths and the Docker harness follow; ADR 0003 and ADR 0006 drop the plain-JavaScript rule. Proof: `npm test` at the root, `bin/install` into a scratch app home, the sidebar harness. | files: mods/workspaces/**, plugins/workspaces/**, bin/install, package.json, package-lock.json, .github/workflows/release.yml, bin/package.test.js, bin/workflows.test.js, bin/install.test.js, test/agents/*, docs/adr/0003*, docs/adr/0006* | after: none
- S2: wave W5, after issue 0053 S2 and S3. The sidebar's kernel is strict TypeScript in deep modules (`store`, `rows`, `card`, `window`, split from `lib`), its commands run through one interpreter by host verb, and the role table has one entry file per role. Proof: the moved `lib` tests pass before and after the split; the plugin's typecheck. | files: src/plugins/workspaces/src/kernel/**, src/plugins/workspaces/src/adapters/**, src/plugins/workspaces/src/mods/workspaces/**, src/plugins/workspaces/src/{lib,sidebar,menu-items,main}.js, the import lines of src/plugins/workspaces/src/*.js, src/plugins/workspaces/tests/** | after: S1
- S3: wave W6. The agents list is a program: pins, sort, hold, fold and hover are update tables; the card, its orb, its actions and the section are view functions that read tokens from the look. Proof: the plugin's tests and typecheck. | files: src/plugins/workspaces/src/ui/agents/**, src/plugins/workspaces/src/roles/agents.ts, src/plugins/workspaces/src/agents.js, src/plugins/workspaces/tests/ui/agents/** | after: S2
- S4: wave W6. The spaces list is a program. Proof: the plugin's tests and typecheck. | files: src/plugins/workspaces/src/ui/spaces/**, src/plugins/workspaces/src/roles/spaces.ts, src/plugins/workspaces/src/spaces.js, src/plugins/workspaces/tests/ui/spaces/** | after: S2
- S5: wave W7. The chrome, status, switcher and window roles are programs. Proof: the plugin's tests and typecheck. | files: src/plugins/workspaces/src/ui/{chrome,status,switcher,window}/**, src/plugins/workspaces/src/roles/{chrome,status,switcher,window}.ts, src/plugins/workspaces/src/{chrome,status,switcher,window}.js, src/plugins/workspaces/tests/ui/{chrome,status,switcher,window}/** | after: S2
- S6: wave W8. The dialogs and menus are programs; `checkJs` and `allowJs` go; a change to Herdr's mod API that breaks the sidebar fails the typecheck (A2); no entry under `src/plugins/workspaces` is left in the cruiser's baseline. Proof: the plugin's tests and typecheck with `allowJs` off; the sidebar harness, run by the session. | files: src/plugins/workspaces/src/ui/{dialog,group-dialog,folder-chooser,menu}/**, src/plugins/workspaces/src/roles/{dialog,group-dialog,folder-chooser,menu}.ts, src/plugins/workspaces/src/{dialog,group-dialog,folder-chooser,menu}.js, src/plugins/workspaces/tsconfig.json, src/plugins/workspaces/tests/ui/** | after: S3, S4, S5