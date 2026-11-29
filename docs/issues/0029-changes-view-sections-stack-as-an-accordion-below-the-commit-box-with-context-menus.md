---
type: Issue
title: Changes view sections stack as an accordion below the commit box with context menus
description: Moves Branches, Stashes, Worktrees and Graph to an accordion below the commit box and gives each of their rows a right-click menu of actions.
status: closed
blocked_by: []
timestamp: 2026-11-29T14:56:29Z
---

## 0029. Changes view sections stack as an accordion below the commit box with context menus

## What / Why

On 2026-11-29 the owner asked, with a screenshot of the Changes view, that Branches, Stashes, Worktrees and Graph sit below the commit message in a container of their own, stacked as an accordion, and that a right-click on a branch, stash, worktree or commit opens a menu of actions.

Today `plugins/editor/src/list/main.ts › list` renders the changed files and the four sections in one scrolling list, and `render` pins the commit box below it, so the sections hide behind a long file list. A right-click runs one fixed action with no menu: delete a local branch (`branchRow`), remove a linked worktree (`worktreeRow`), reset to a commit (`graphSection`'s rows, through the `reset-menu` role); a stash row has none.

### Scope

- S1: the changed files and the commit box stay on top; Branches, Stashes, Worktrees and Graph move to a container below the commit box, stacked as an accordion.
- S2: a right-click on a branch, stash, worktree or commit opens a menu of its actions; S3 to S5 add the new git operations to those menus.

### Decision

- Two deliveries: the accordion layout first, the context menus after. Owner, 2026-11-29. Not taken: one delivery with both.
- The files with the commit box and the accordion split the height with a draggable divider (`v_resizable` from `gpui-kit`), its size remembered. Owner, 2026-11-29. Not taken: the accordion at its content height up to a cap; open sections sharing the height equally.
- Several sections may be open at once, each folded on its own, kept in `FOLDED_KEY` as today. Owner, 2026-11-29. Not taken: one open section at a time.
- The current branch line with fetch, pull and push stays on top, above the files. Owner, 2026-11-29. Not taken: in the Branches section header.
- The menus carry today's actions plus: copy a branch name, a commit SHA and a worktree path; check out a commit and create a branch at it; cherry-pick and revert a commit; rename a branch and merge it into the current one. Owner, 2026-11-29. Not taken: copy only in this issue.
- A stash row keeps Apply, Pop and Drop only in its menu; the hover buttons go. Owner, 2026-11-29. Not taken: hover buttons plus the menu.
- One generic menu role replaces the `reset-menu` role: it gets the items and records the chosen action in `CONFIRMED_KEY`, as the reset menu does. Session judgment, 2026-11-29.
- The menus with today's actions and copy ship first; the git operations that are new (checkout, create, cherry-pick, revert, rename, merge) ship after the git port of ADR 0006, so each lands with fake-git tests. Session judgment, 2026-11-29.
- A commit's menu offers Check out (`git switch --detach <sha>`) and Create branch here… (the Branches section's name row, then `git switch -c <name> <sha>`, like "+"); both refuse with a note while a tracked file has changes, as switching branches does, and neither asks first. Order: Copy SHA, Check out, Create branch here…, then the resets. Session judgment, 2026-11-29. Not taken: a confirmation before a detached checkout; creating the branch without switching to it.
- S3 ships as reviewed; the name row's early refusal and its commit cue, plus the review nits, follow as S6. Owner, 2026-11-29. Not taken: a short round before shipping; a draft only.
- When cherry-pick, revert or merge stops on a conflict, the Changes view only reports it in the note and leaves the repository in git's conflict state for the person to resolve in the file list; it offers no Abort or Continue. Owner, 2026-11-29. Not taken: an Abort item in a menu or on the branch line.
- A commit's menu offers Cherry-pick (`git cherry-pick <sha>`) and Revert (`git revert --no-edit <sha>`, so no editor opens), after Create branch here… and before the resets; both refuse with a note while a tracked file has changes and neither asks first. A conflict shows "<Cherry-pick|Revert> of <short sha> stopped on a conflict; resolve the files in the list, then commit."; any other refusal shows git's message. Session judgment, 2026-11-29. Not taken: a confirmation dialog; detecting merge commits to pass `-m`.
- An in-progress cherry-pick, revert or merge gets a cue on the branch line in a later slice (S7); until then git's own message explains it. Owner, 2026-11-29. Not taken: relying on git's message alone.
- A branch's menu offers Rename… on local branches, current included (the name row prefilled with the name and labelled "Rename <name>", then `check-ref-format` and `git branch -m -- <old> <new>`; an unchanged name just closes the row; no dirty guard, since a rename touches no file), and Merge into current branch on local and remote branches that are not current (`git merge --no-edit <branch>` behind the dirty guard, no dialog; a conflict shows "Merge of <branch> stopped on a conflict; resolve the files in the list, then commit."; any other refusal shows git's message). Order: Switch, Merge into current branch, Rename…, Copy name, Delete…. Session judgment, 2026-11-29. Not taken: a rename dialog; a merge confirmation; offering merge only with a named current branch.
- While HEAD is detached (no branch is current) the branch menu's merge item reads "Merge into HEAD"; otherwise "Merge into current branch". Owner, 2026-11-29. Not taken: one fixed label; hiding the item while detached.
- The branch line shows a chip after the branch name while a merge, cherry-pick or revert is in progress ("Merging", "Cherry-picking", "Reverting", first found in that order), with a tooltip to resolve the conflicts and commit or abort from a terminal; the state comes from git's `MERGE_HEAD`, `CHERRY_PICK_HEAD` and `REVERT_HEAD` files, located with one `git rev-parse --git-path` call and checked with one `ls -d` call per refresh. Session judgment, 2026-11-29. Not taken: parsing `git status`'s human text; three `rev-parse --verify` calls; an Abort button (owner decision).

### Acceptance

- S1: the changed files and the commit box sit above a draggable divider; Branches, Stashes, Worktrees and Graph sit below it, each folding on its own and scrolling inside the lower panel; the divider's size survives a reload of the view.
- S1: the three right-click actions of today (delete a local branch, remove a linked worktree, reset to a commit) still work.
- S2: a right-click on a branch, stash, worktree or commit opens a menu of its actions; S3 to S5 add the new git operations to those menus.
- The plugin suite and `se-gates check` pass; the screen is checked by the owner in Herdr on macOS, since Herdr does not run on the Linux machine.

### Plan

- S1: accordion below the commit box with a draggable divider | files: plugins/editor/src/list/main.ts, plugins/editor/src/list/split.ts, plugins/editor/tests/list/, plugins/editor/README.md | after: none
- S2: one generic menu role; right-click menus on branch, stash, worktree and commit rows with today's actions and copy; stash hover buttons removed | files: plugins/editor/src/list/main.ts, plugins/editor/src/list/confirm.ts, plugins/editor/src/list/menus.ts, plugins/editor/tests/list/, plugins/editor/README.md | after: S1
- S3: check out a commit and create a branch at it | files: plugins/editor/src/list/branches.ts, plugins/editor/src/list/ops.ts, plugins/editor/src/list/menus.ts, plugins/editor/src/list/main.ts, plugins/editor/tests/list/, plugins/editor/README.md | after: S2
- S4: cherry-pick and revert a commit, with conflicts reported | files: plugins/editor/src/list/branches.ts, plugins/editor/src/list/ops.ts, plugins/editor/src/list/menus.ts, plugins/editor/src/list/main.ts, plugins/editor/tests/list/, plugins/editor/README.md | after: S3
- S5: rename a branch and merge it into the current one, with conflicts reported | files: plugins/editor/src/list/branches.ts, plugins/editor/src/list/ops.ts, plugins/editor/src/list/menus.ts, plugins/editor/src/list/main.ts, plugins/editor/tests/list/, plugins/editor/README.md | after: S3
- S6: Create branch here… refuses before opening the name row while a tracked file has changes and shows the commit it starts at; `switchBranch` reuses the status read; a failing status read in `createBranchAt` gets its test | files: plugins/editor/src/list/main.ts, plugins/editor/src/list/ops.ts, plugins/editor/tests/list/ops.test.ts | after: S3
- S7: the branch line shows when a cherry-pick, revert or merge is in progress (for example after an empty cherry-pick or a conflict), so the next action's refusal is not a surprise | files: plugins/editor/src/list/progress.ts, plugins/editor/src/list/ops.ts, plugins/editor/src/list/main.ts, plugins/editor/tests/list/, plugins/editor/README.md | after: S5

### Outcome

Shipped in seven slices, all merged and released through v0.1.14 except S7: S1 accordion with a draggable divider (#23), S2 right-click menus with copy actions (#24), S3 commit Check out and Create branch here (#27), S6 early refusal and "Branch at" cue (#28), S4 Cherry-pick and Revert with conflicts only reported (#29), S5 Rename and Merge into current branch, "Merge into HEAD" while detached (#30), S7 in-progress chip on the branch line (#31, after v0.1.14). The git operations run behind issue 0031's git port with fake-Exec tests; conflict detection was checked against real git. The owner installed v0.1.14 on macOS and approved the screen for #23 to #30; the S7 chip is not yet seen on screen.
