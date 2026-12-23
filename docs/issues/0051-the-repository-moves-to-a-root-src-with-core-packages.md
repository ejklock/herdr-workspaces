---
type: Issue
title: The repository moves to a root src with core packages
description: plugins/* moves under src/, the workspace gains core packages and import maps, and every mod is bundled the same way.
status: closed
timestamp: 2026-12-20T20:30:48Z
---

## 0051. The repository moves to a root src with core packages

All product code moves under a root `src/` as private workspace packages, so shared code has one home and every mod is built the same way. Implements [ADR 0013](../adr/0013-code-lives-under-a-root-src-as-private-workspace-packages-reached-through-their-exports.md).

### Scope

- `plugins/*` moves to `src/plugins/*`; `bin/`, `test/`, `layouts/`, `docs/`, `RECIPE.md`, `preview.png` and `build/` keep their place.
- The workspace gains `src/core/{view-program,look,kernel}` as manifests and empty entry files, every package gets its `imports` map, and each mod gets its entry under `src/mods/`.
- Herdr's typings are copied once into a git-ignored `types/` at the root.
- The editor and the browser build one `main.js` per mod through `bin/plugin/bundle.mjs`.
- Kept: one published package, its `files` list of built mods, `bin/install --without <plugin>`.
- Not included: the content of the core packages (issue 0053) and any view change.

### Decision

- 2026-12-20 (session, cheap) the move is a rename: a moved file changes only where a relative path climbs out of its plugin (to `build/`, `bin/plugin/` or `layouts/`), which gains one `../` in the same commit, so every commit builds and each moved file stays far above git's rename threshold, letting `git log --follow` pass through it. Other path edits touch only files that do not move. Not taken: a rename-only commit followed by a path-fix commit (the first would not build, which breaks bisect).
- 2026-12-20 (session, cheap) the move runs after issue 0050 S1 has merged and while issue 0039 S1 is not in flight, alone in its wave. Not taken: retargeting issue 0050 S1 to `src/plugins/workspaces` while it is in a worktree (its proof would no longer hold).
- 2026-12-20 (session, cheap) the core packages are named `@herdr-ade/view-program`, `@herdr-ade/look` and `@herdr-ade/kernel` (private, never published), after ADR 0008's name. Not taken: `@ejklock/*` (reads as publishable); unscoped names (could shadow a registry package).
- 2026-12-20 (session, cheap) S2 gives a `src/mods/<mod>/main.*` entry, re-exporting today's mod class, only to the mods already bundled (agents' chat, chat-view and usage; the workspaces sidebar), and their `bin/emit` bundles from it; the editor's and the browser's entries arrive with S3, when they move to the bundler. Not taken: entries for the tsc-emitted mods now (no build would read them, and knip would report them as unused files).
- 2026-12-20 (owner: "estamos perdendo tempo rodando coisas pesadas") a slice's proof is its packages' typecheck and the tests it adds or touches; no full suite, Docker or cargo inside a slice of this issue.
- 2026-12-21 (session, cheap) a bundled package's tsconfig turns `rewriteRelativeImportExtensions` off and `allowImportingTsExtensions` on, as the core packages do, because tsc refuses a `#folder/file.ts` import while the rewrite is on (TS2877); a package that only typechecks emits nothing for the rewrite to act on. The agents plugin and the sidebar take it in the W3 follow-up slice that moves the `src/mods` entries to `#` imports; the editor and the browser take it in S3, when they leave tsc emit.
- 2026-12-21 (owner: "ok, entendido") every mod's bundle is written as the mod folder's own `main.js`, as the sidebar's already is, and the tracked one-line loaders (`src/plugins/*/mods/*/main.js` re-exporting `<mod>/main.js`) go, so a built mod folder holds one `main.js` (A4); the agents plugin's `pane-header` mod moves to TypeScript and goes through the bundler with the rest. Both land in S5, after S3. Not taken: keeping the loaders (two `main.js` per folder); leaving `pane-header` the one plain-JavaScript mod.

### Acceptance

- A1: Every plugin's sources, tests and mods live under `src/plugins/<name>/`, and the installed product behaves as before (the Docker harness passes).
- A2: `npm test` at the root runs every package's tests; each package's `test` script runs its own.
- A3: `git log --follow` on a moved editor file reaches herdr-editor's commits.
- A4: Every mod folder under `build/` holds one `main.js`; no mod is emitted by `tsc`.
- A5: One `types/` folder holds Herdr's typings; no plugin keeps a copy.

### Plan

Approach: three slices in three waves, each the only owner of the shared files it edits. Waves are numbered across the whole migration (issues 0052, 0053, 0050, 0054, 0055, 0056); slices of one wave run in parallel worktrees from one base commit and touch disjoint files.

- S1 (done, d020854): wave W1, alone. Every plugin lives under `src/plugins/` and the installed product is unchanged (A1, A3). Proof: `node --test bin`, each plugin's tests and typecheck, `bin/install` into a scratch app home, `git log --follow` on one editor file. | files: plugins/** (renames to src/plugins/**), package.json, package-lock.json, .gitignore, bin/install, bin/plugin/*, bin/*.test.js, src/plugins/*/bin/*, src/plugins/*/se-gates.config.json, .github/workflows/*, test/agents/*, test/perf/*, README.md | after: none
- S2 (done, 370b695): wave W3. The workspace has its three core packages as manifests and empty entry files, every package has its `imports` map and one entry file per mod, and the typings are copied once (A2, A5). Proof: `npm ci`, `node --test bin`, every package's tests and typecheck, a workspace `.ts` import under `node --test`. | files: package.json, package-lock.json, tsconfig.base.json, .gitignore, bin/plugin/copy-types, src/core/*/package.json, src/core/*/tsconfig.json, src/core/*/src/*.ts, src/plugins/*/package.json, src/plugins/*/tsconfig*.json, src/plugins/*/bin/emit, src/plugins/*/src/mods/** | after: S1
- S3 (done, 306a6b2): wave W4. The editor and the browser build one `main.js` per mod through the bundler, with highlight.js and the swimlane code inlined and their licenses kept beside the bundle, each from a `src/mods/<mod>/` entry; tsc emit and `bin/plugin/emit` go; no screen changes (A4). Proof: the two plugins' tests and typecheck, `bin/install` into a scratch app home, each mod folder's size before and after. | files: src/plugins/editor/package.json, src/plugins/editor/tsconfig*.json, src/plugins/editor/bin/*, src/plugins/editor/src/mods/**, src/plugins/editor/mods/*/main.js, src/plugins/editor/.gitignore, src/plugins/editor/tests/emit.test.ts, src/plugins/browser/package.json, src/plugins/browser/tsconfig*.json, src/plugins/browser/bin/*, src/plugins/browser/src/mods/**, src/plugins/browser/mods/*/main.js, src/plugins/browser/.gitignore, bin/plugin/emit, .github/workflows/release.yml | after: S2
- S4 (done, 79446dd): wave W4, the follow-up of S2. The agents plugin and the sidebar reach their `src/mods` entries' modules through `#` imports (their tsconfigs drop the import rewrite), `bin/install` rebuilds a plugin when `tsconfig.base.json` changes, and no file names a plugin's own `types/` folder any more (A5). Proof: the two plugins' typecheck, the bundles compared minified, `npm run arch` with the baseline four entries smaller. | files: src/plugins/agents/tsconfig*.json, src/plugins/agents/src/mods/**, src/plugins/agents/.gitignore, src/plugins/workspaces/tsconfig.json, src/plugins/workspaces/src/mods/**, src/plugins/workspaces/.gitignore, bin/install, bin/install.test.js, .oxfmtrc.json | after: S2
- S5 (done, 35759b7): wave W5, after S3. Each mod's bundle is its folder's only `main.js` (the tracked loaders go), and `pane-header` is TypeScript built by the bundler (A4). Proof: each plugin's typecheck and emit test, `bin/install` into a scratch app home listing one `main.js` per mod, the bundles compared minified where a mod's source did not change. | files: src/plugins/*/mods/*/main.js (removed), src/plugins/*/bin/emit, src/plugins/agents/src/mods/pane-header/**, src/plugins/agents/mods/pane-header/**, src/plugins/agents/package.json, src/plugins/agents/tsconfig*.json, bin/plugin/assemble, bin/install, bin/install.test.js, src/plugins/editor/tests/emit.test.ts, .github/workflows/release.yml | after: S3
