---
type: Issue
title: Changes view sections stack as an accordion below the commit box with context menus
description: Moves Branches, Stashes, Worktrees and Graph to an accordion below the commit box and gives each of their rows a right-click menu of actions.
status: open
timestamp: 2026-11-29T14:56:29Z
---

## 0029. Changes view sections stack as an accordion below the commit box with context menus

## What / Why

On 2026-11-29 the owner asked, with a screenshot of the Changes view, that Branches, Stashes, Worktrees and Graph sit below the commit message in a container of their own, stacked as an accordion, and that a right-click on a branch, stash, worktree or commit opens a menu of actions.

Today `plugins/editor/src/list/main.ts › list` renders the changed files and the four sections in one scrolling list, and `render` pins the commit box below it, so the sections hide behind a long file list. A right-click runs one fixed action with no menu: delete a local branch (`branchRow`), remove a linked worktree (`worktreeRow`), reset to a commit (`graphSection`'s rows, through the `reset-menu` role); a stash row has none.

### Scope

- S1: the changed files and the commit box stay on top; Branches, Stashes, Worktrees and Graph move to a container below the commit box, stacked as an accordion.
- S2: a right-click on a branch, stash, worktree or commit opens a menu of its actions.

### Decision

- Two deliveries: the accordion layout first, the context menus after. Owner, 2026-11-29. Not taken: one delivery with both.
- The files with the commit box and the accordion split the height with a draggable divider (`v_resizable` from `gpui-kit`), its size remembered. Owner, 2026-11-29. Not taken: the accordion at its content height up to a cap; open sections sharing the height equally.
- Several sections may be open at once, each folded on its own, kept in `FOLDED_KEY` as today. Owner, 2026-11-29. Not taken: one open section at a time.
- The current branch line with fetch, pull and push stays on top, above the files. Owner, 2026-11-29. Not taken: in the Branches section header.

### Acceptance

- S1: the changed files and the commit box sit above a draggable divider; Branches, Stashes, Worktrees and Graph sit below it, each folding on its own and scrolling inside the lower panel; the divider's size survives a reload of the view.
- S1: the three right-click actions of today (delete a local branch, remove a linked worktree, reset to a commit) still work.
- S2: a right-click on a branch, stash, worktree or commit opens a menu of its actions.
- The plugin suite and `se-gates check` pass; the screen is checked by the owner in Herdr on macOS, since Herdr does not run on the Linux machine.

### Plan

- S1: accordion below the commit box with a draggable divider | files: plugins/editor/src/list/main.ts, plugins/editor/src/list/branches.ts, plugins/editor/tests/list/, plugins/editor/README.md | after: none
- S2: context menus on branch, stash, worktree and commit rows | files: to be framed after S1 | after: S1
