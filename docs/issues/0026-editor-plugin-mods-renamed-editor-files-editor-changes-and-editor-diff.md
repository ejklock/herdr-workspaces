---
type: Issue
title: Editor plugin mods renamed editor-files, editor-changes and editor-diff
description: Renames the editor plugin's my-files, my-changes and my-diff mods to editor-files, editor-changes and editor-diff, carrying their shared keys and installed folders over.
status: closed
blocked_by: [0023, 0025]
timestamp: 2026-11-28T23:54:49Z
---

## 0026. Editor plugin mods renamed editor-files, editor-changes and editor-diff

## What / Why

On 2026-11-28 the owner asked for better names than `my-files`, `my-changes` and `my-diff`, the editor plugin's clones of Herdr's `files` and `changes` and its diff pane. The `my-` prefix only kept them apart from Herdr's shipped mods, which this project never edits; the diff pane header shows "my-diff".

### Scope

- The mod folders under `plugins/editor/mods/` become `editor-files`, `editor-changes` and `editor-diff`, with every reference: sources, build output paths, tsconfigs, `.gitignore`, `bin/install`, `bin/install-files`, `bin/copy-highlight`, the workspace window's mirrored mod list (`mods/workspaces/lib.js`), the layout swap, tests, READMEs, RECIPE and the gate config.
- The shared keys `my-diff.targets` and `my-diff.wrap` become `editor-diff.targets` and `editor-diff.wrap`; a reader falls back to the old key when the new one is unset, so the wrap choice and the last file per space survive.
- An install removes the `my-files`, `my-changes` and `my-diff` folders it made earlier (marked by `.installed-from`), and never a folder it did not make. Opening a workspace window removes those folders from the window's own app home.
- Accepted ADRs 0003 and 0004 keep the old names: they record the decision as it was made.

### Decision

- Names: `editor-files`, `editor-changes`, `editor-diff`, grouped with the `editor` mod. Owner, 2026-11-28. Not taken: `file-tree`, `git-changes`, `diff-view`; `hw-files`, `hw-changes`, `hw-diff`; keeping `my-*`.
- Runs after issues 0023 and 0025, which edit the same files. Session judgment, 2026-11-28.
- The old shared keys are read as a fallback at runtime, not migrated by the installer: the installer never writes `shared.json` today, a running Herdr rewrites that file, and each workspace window has its own `shared.json`. Session judgment, 2026-11-28. Not taken: `bin/install` copying the keys into `shared.json`.
- A pane Herdr restores under an old mod name (a saved `my-diff` pane) breaks once: stale after S1, with no mod after S2; the user closes it and nothing is lost. The plugin README tells the user to close old panes after updating. Owner, 2026-11-28. Not taken: S2 keeping the `my-diff` folder; skipping S2.

### Acceptance

- `bin/install` into a scratch app home leaves `mods/editor-files`, `mods/editor-changes` and `mods/editor-diff`, and no `my-*` folder it made; a `my-*` folder it did not make is refused, as today.
- With only `my-diff.wrap: false` stored, the diff pane starts with wrap off; with `editor-diff.wrap` set, that value wins.
- `git grep -n 'my-files\|my-changes\|my-diff'` finds only the accepted ADRs, closed issues, this issue, the fallback reads and the cleanup lists.
- The root suite, the plugin suite and the quality gate pass; `npm run typecheck` and `npm run build` in `plugins/editor` pass on macOS before the pull request.

### Plan

- S1: the editor plugin's mods install and run as editor-files, editor-changes and editor-diff, reading the old my-diff keys as a fallback | files: plugins/editor/mods/*, plugins/editor/src/list/target.ts, plugins/editor/src/list/main.ts, plugins/editor/src/files/main.ts, plugins/editor/src/changes/pane.ts, plugins/editor/bin/install-files, plugins/editor/bin/copy-highlight, plugins/editor/tsconfig.*.json, plugins/editor/.gitignore, plugins/editor/se-gates.config.json, plugins/editor/.dependency-cruiser.cjs, plugins/editor/src/vendor/highlight.d.ts, plugins/editor/tests/, bin/install, bin/install.test.js, mods/workspaces/lib.js, mods/workspaces/lib.test.js, README.md, RECIPE.md, plugins/editor/README.md | after: none
- S2: an install removes the my-* folders it made earlier, and a workspace window's app home drops them | files: plugins/editor/bin/install-files, plugins/editor/tests/files/install.test.ts, mods/workspaces/lib.js, mods/workspaces/lib.test.js, plugins/editor/README.md, RECIPE.md | after: S1

### Outcome

Shipped in #21 (merge 977dee7; 6374021, 9ee89a8). The mods are editor-files, editor-changes and editor-diff; old my-diff keys are read as a fallback; install and window open remove the my-* folders they made. Proved by the plugin and root suites. Not verified: an install into the owner's app home.
