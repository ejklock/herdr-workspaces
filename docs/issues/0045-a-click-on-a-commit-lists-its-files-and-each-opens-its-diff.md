---
type: Issue
title: A click on a commit lists its files and each opens its diff
description: A click on a commit in the editor's Commits or Graph section lists that commit's files, each opening the diff pane against its parent.
status: closed
timestamp: 2026-12-17T11:39:10Z
---

## 0045. A click on a commit lists its files and each opens its diff

The editor's Commits and Graph sections list commits, but a click on a commit row does nothing (`plugins/editor/src/list/column-rows.ts:180-188` `sectionClickOf` gives `undefined`); only the right-click menu works. The diff pane shows one file, HEAD against the working tree (`plugins/editor/src/changes/rows.ts:337-365` `diffView`). The owner asked on 2026-12-17 that a click on a commit opens its diff.

### Scope

- A click on a commit row (Commits or Graph) turns the upper list into that commit's files: a header "Commit <short> · <subject>", a "← Back to changes" row, and each changed file with its status (A, M, D, R old → new).
- A click on a file opens the existing diff pane with that file, the commit against its parent.
- The commit's right-click menu gains "Show changes", which does the same as the click.
- It works on a space whose core is another machine, through the same `exec(…, { on })` path as today.
- A commit row reads in two lines: the subject across the width, then the id, short age and author, dimmer.
- Out: a stacked diff of every file at once; comparing two arbitrary commits; staging or reverting from a commit.

### Decision

- 2026-12-17 owner: the click lists the commit's files in the upper list, each opening the existing one-file diff pane. Not taken: every file of the commit stacked in the diff pane (the pane is one file today, and a 300-file commit needs a limit and lazy loading); a right-click item only (one click more, and not "on click").
- A merge commit is compared with its first parent and says so in its header; the root commit is compared with the empty tree (`EMPTY_TREE`, `changes/rows.ts:303`).
- The commit list's file rows are capped as the Changes list is ("Showing the first 1,000"), and a file's diff is read only when it is clicked.
- A commit id is checked as 7 to 64 hex characters before it reaches `exec`, so it can never be read as an option.
- 2026-12-17 owner (screenshots of the Commits section: subjects cut to "feat…" while "Evaldo Klock · 56 minutes ago" takes the width, every part in nearly the same weight): "melhorar a UX disso… contraste, UX/UI mais elegante". The session's design, cheap to reverse: a commit row takes two lines; the first is the subject across the whole width in the foreground color, with its conventional-commit type (`feat`, `fix`, `docs`…) in a softer tone; the second, smaller and dim, is the short id in monospace, the short age ("56m", "2h", "3d") and the author; a hover tints the row, the commit open in the list is marked, and the full subject, author and date show on hover. Not taken: dropping the author; keeping one line and only narrowing the author and age.
- 2026-12-17 review of S1: the diff pane names the commit's short id beside the file name; its "Open in editor" button still opens the file as it is now, and its tooltip says so ("Open the current file"); a type change (a file replaced by a symlink, status T) shows "Type changed" instead of a parse error; the root commit's diff is read with `git diff-tree -p --root`, so a SHA-256 repository, whose empty tree is not the SHA-1 constant, works too.
- 2026-12-17 review of S1 (pre-existing): git reads the paths of every diff as pathspecs, so a file named `*.txt` matches others and its diff fails; `--literal-pathspecs` fixes the working-tree and the commit diffs at once, as its own slice S2.
- 2026-12-17 owner, on the screenshot of a hovered commit: the tooltip's text runs past the column ("saia da tela") and must be adjusted. The tooltip is a plain string Herdr places to the right of the pointer, so its text is wrapped at word boundaries into short lines (at most 36 characters each, a longer word cut), and the author and date sit on their own line; a sidebar at the window's right edge then keeps the tooltip on screen.

### Acceptance

- A1 — A click on a commit in Commits or Graph shows that commit's changed files with their status in the upper list; "← Back to changes" returns to the working-tree list.
- A2 — A click on one of those files opens the diff pane with that file's change in that commit: against the first parent for a merge, against the empty tree for the root commit; a rename shows old → new; a binary file says so.
- A3 — "Show changes" in the commit's right-click menu does the same as the click.
- A4 — On a space whose core is an SSH machine, the list and the diff come from that machine.
- A5 — In a sidebar 320px wide, a commit row shows at least 30 characters of its subject, and the id, short age and author on a second, dimmer line; hovering a row tints it and shows the full subject.

### Plan

Approach: a commit target in the kernel (`kernel/view-targets.ts`) carrying the commit and the file, a pure builder of the `git diff-tree -r -z --name-status -M --first-parent [--root] <sha>` arguments and its parser in a new `list/commit-files.ts`, a commit mode of the upper list in `list/main.ts` and `list/column-rows.ts`, and `changes/rows.ts` reading `git diff <parent> <sha> -- <path>` for a commit target. ADR 0006 holds: the kernel stays pure and `exec` is the injected port.

- S1: a click on a commit lists its files and each opens its diff, and a commit row reads clearly in two lines (A1–A5) | files: plugins/editor/src/list/sections/commits.ts, plugins/editor/src/list/age.ts, plugins/editor/tests/list/age.test.ts, plugins/editor/src/kernel/view-targets.ts, plugins/editor/src/list/commit-files.ts, plugins/editor/src/list/column-rows.ts, plugins/editor/src/list/main.ts, plugins/editor/src/list/menus.ts, plugins/editor/src/changes/rows.ts, plugins/editor/tests/list/commit-files.test.ts, plugins/editor/tests/list/column-rows.test.ts, plugins/editor/tests/list/menus.test.ts, plugins/editor/tests/changes/rows.test.ts, plugins/editor/tests/kernel/view-targets.test.ts | after: none
  - proof: npm --prefix plugins/editor test @ 1ca8047 and 89fa8d6
- S2: paths and ids read exactly in every diff: a file whose name holds `*`, `?` or `[` shows its own diff (`--literal-pathspecs`), a type change on a path git quotes (non-ASCII, special characters) shows "Type changed", an empty file added in a SHA-256 repository shows as empty (the empty-blob id is not hard-coded), and the tooltip cuts a long word on a character boundary, never inside an emoji | files: plugins/editor/src/changes/rows.ts, plugins/editor/src/list/age.ts, plugins/editor/tests/changes/rows.test.ts, plugins/editor/tests/list/age.test.ts | after: S1
