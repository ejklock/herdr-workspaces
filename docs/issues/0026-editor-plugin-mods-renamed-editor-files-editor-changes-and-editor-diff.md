---
type: Issue
title: Editor plugin mods renamed editor-files, editor-changes and editor-diff
description: Renames the editor plugin's my-files, my-changes and my-diff mods to editor-files, editor-changes and editor-diff, carrying their shared keys and installed folders over.
status: open
blocked_by: [0023, 0025]
timestamp: 2026-11-28T23:54:49Z
---

## 0026. Editor plugin mods renamed editor-files, editor-changes and editor-diff

## What / Why

On 2026-11-28 the owner asked for better names than `my-files`, `my-changes` and `my-diff`, the editor plugin's clones of Herdr's `files` and `changes` and its diff pane. The `my-` prefix only kept them apart from Herdr's shipped mods, which this project never edits; the diff pane header shows "my-diff".

### Scope

- The mod folders under `plugins/editor/mods/` become `editor-files`, `editor-changes` and `editor-diff`, with every reference: sources, build output paths, tsconfigs, `bin/install`, `bin/install-files`, the workspace window's mirrored mod list (`mods/workspaces/window.js`), the layout swap, tests, READMEs and RECIPE.
- The shared keys `my-diff.targets` and `my-diff.wrap` become `editor-diff.targets` and `editor-diff.wrap`; an install carries an existing value over, so the wrap choice and the last file per space survive.
- An install removes the `my-files`, `my-changes` and `my-diff` folders it made earlier (marked by `.installed-from`), and never a folder it did not make.
- Accepted ADRs 0003 and 0004 keep the old names: they record the decision as it was made.

### Decision

- Names: `editor-files`, `editor-changes`, `editor-diff`, grouped with the `editor` mod. Owner, 2026-11-28. Not taken: `file-tree`, `git-changes`, `diff-view`; `hw-files`, `hw-changes`, `hw-diff`; keeping `my-*`.
- Runs after issues 0023 and 0025, which edit the same files. Session judgment, 2026-11-28.

### Acceptance

- `bin/install` into a scratch app home leaves `mods/editor-files`, `mods/editor-changes` and `mods/editor-diff`, and no `my-*` folder it made.
- A scratch `shared.json` holding `my-diff.wrap: false` holds `editor-diff.wrap: false` after the install.
- `git grep -n 'my-files\|my-changes\|my-diff'` finds only the accepted ADRs, closed issues and this issue.
- The root suite, the plugin suite and `se-gates check` pass.

### Plan

To be sliced when issues 0023 and 0025 land.
