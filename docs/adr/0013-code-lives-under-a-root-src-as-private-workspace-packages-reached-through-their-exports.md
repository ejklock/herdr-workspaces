---
type: ADR
title: Code lives under a root src as private workspace packages reached through their exports
description: "All product code moves under src/ as private workspace packages, deep behind exports and # imports, bundled into one main.js per mod and published as one package."
owner: Evaldo Klock
status: Accepted
timestamp: 2026-12-20T20:30:48Z
---

# 0013. Code lives under a root src as private workspace packages reached through their exports

## Context

The code sits in `mods/workspaces` (moving to `plugins/workspaces`, [issue 0050](../issues/0050-mods-workspaces-moves-to-typescript-with-a-build.md)) and three plugins under `plugins/`, each self-contained ([ADR 0003](0003-optional-plugins-live-self-contained-in-the-repository.md)). Shared code has no home, so it is copied: the `Exec` contract exists three times (`plugins/editor/src/kernel/exec.ts`, `plugins/browser/src/kernel/exec.ts`, `plugins/agents/src/reader/read.ts`), the rule that names this computer's machines twice (`.jscpd.json` ignores the pair), theme colors with a fallback twice, and Herdr's typings are copied into each plugin. Two build systems exist: `agents` and `workspaces` bundle one `main.js` per mod with esbuild, while `editor` and `browser` emit many files per mod with `tsc`. A shared loop and shared tokens ([ADR 0012](0012-views-are-programs-with-a-pure-update-run-by-one-loop-per-mod.md)) need one place and one way into every mod. The owner asked on 2026-12-20 for a layout that does not have to be reorganized again, modeled on a root `src/` of workspace packages, with deep modules and tests in each package.

## Decision

We will hold all product code under a root `src/` as private npm workspace packages, still published as one package.

- `src/core/<name>` are shared packages: the view loop, the look (tokens) and the shared kernel (the `Exec` contract and the shared keys more than one plugin reads). `src/plugins/<name>` are the plugins: `workspaces`, `agents`, `editor`, `browser`.
- A package is deep: a core package is reached only through its `exports`; a plugin exports nothing. Inside a package, a file reaches another folder through a `#` subpath import declared in that package's `imports` (`#kernel/*`, `#ui/*`, `#adapters/*`) and its own folder by a relative path.
- The maps point at sources (`"#kernel/*": "./src/kernel/*"`, `"exports": { ".": "./src/index.ts" }`), with no custom condition. No package is consumed compiled, so a source condition would select between one target; it is added the day a package gains a built output.
- Every mod is bundled to one `main.js` by `bin/plugin/bundle.mjs`, which inlines the core packages; each mod carries its own copy and module state is never shared between mods. The editor and the browser move from `tsc` emit to that bundler.
- Each package keeps its own tests and its `test` script (the unit tests), and a `test:heavy` one when it has tests that start a program. A test reaches another package only through its `exports`. The root's `npm test` and `npm run test:heavy` run them in every package. Cross-package proofs stay at the root: `bin/*.test.js`, `test/heavy`, `test/perf`, the Docker harness in `test/agents`.
- Outside `src/` stay the repository-level files: `bin/` (the installer, the launcher, the release and build tooling, which the npm `bin` and `files` fields name), `test/`, `layouts/`, `docs/`, `RECIPE.md` and `preview.png` (the gallery card, [issue 0039](../issues/0039-rename-to-herdr-ade-and-make-its-first-screen-sell-it.md)), `build/` and one git-ignored `types/` holding Herdr's typings.

This amends [ADR 0003](0003-optional-plugins-live-self-contained-in-the-repository.md): a plugin lives under `src/plugins/<name>/` and stays self-contained for its sources, tests, mods and build entry, but may depend on the private packages under `src/core/`, inlined at build; `--without <plugin>` still skips one. It amends [ADR 0004](0004-diff-pane-vendors-highlight-js-for-syntax-colors.md): the editor is bundled, with highlight.js inlined and its license kept beside the bundle. It amends [ADR 0006](0006-arms-isolated-around-a-pure-kernel-with-injected-ports.md): the kernel shared across arms is `src/core/kernel`, no longer emitted into each mod folder. [ADR 0007](0007-distribute-through-npm-as-ejklock-herdr-workspaces.md) and [ADR 0008](0008-rename-the-project-to-herdr-ade.md) stand: one published package whose `files` list still ships built mods. [ADR 0010](0010-agent-integrations-live-in-one-agents-plugin-with-an-adapter-per-harness.md) stands as amended by [ADR 0016](0016-each-agent-harness-is-its-own-workspace-package-behind-a-shared-agent-port.md): each harness is a package under `src/agents/`, a third package group beside `src/core/` and `src/plugins/`, bundled into the agents plugin.

Rejected: the current layout, tidied. With no shared location the loop and the tokens would be copied per plugin and kept equal by a compare test.

Rejected: top-level `packages/` and `plugins/`. It saves one move, but the gate cruises `.` when the root has no `src/`, and the root keeps mixing code with repository files.

Rejected: separately published packages. One version and one two-factor publish per package, during a rename, for nothing at run time: a mod loads only from its own folder.

Rejected: the reference's `src/packages/` level. Here `src/` would hold only that folder.


## Consequences

**Easier / gained:**
- One copy of the loop, the tokens, the `Exec` contract and the typings.
- The gate cruises `src` by its own rule.
- A boundary is a path the cruiser can check.

**Harder / accepted trade-offs:**
- One move of `plugins/*`, with path edits in the installer, the package manifest, the workflows, the tests that list packaged paths, the harness and the records. It runs alone, after issue 0050 S1 and apart from issue 0039 S1.
- The editor's and the browser's build changes.
- Typechecking any package that imports the kit needs an app home.
- A plugin is no longer buildable from its folder copied alone (already true since 2026-12-17).

**Follow-ups:**
- Issue 0051: the move, the workspace manifests and the bundler for the editor and the browser.

## Verification

**Implementation impact:** every path under `plugins/`, the root `package.json`, `bin/install`, `bin/plugin/*`, `.github/workflows/*`, `test/agents/*`, ADRs 0003, 0004 and 0006.

**Verification criteria:**
- The dependency-cruiser rules `packages-through-exports-only`, `no-cross-plugin-import`, `core-knows-no-plugin` and `folders-through-aliases` report no error.
- `npm test` and `npm run test:heavy` at the root run every package's tests; `bin/install` into a scratch app home installs every mod; the Docker harness passes.
- `git log --follow` on a moved editor file reaches the commits of herdr-editor.
- Each mod folder under `build/` holds one `main.js` and no copy of a core package beside it.
