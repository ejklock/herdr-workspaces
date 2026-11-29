---
type: Issue
title: Diff pane shows a new file in one green column marked New file
description: Draws a file whose rows are all added in one full-width green column with a New file mark, instead of an empty left half.
status: closed
timestamp: 2026-11-28T23:51:42Z
---

## 0025. Diff pane shows a new file in one green column marked New file

## What / Why

On 2026-11-28 the owner saw a new file in the `my-diff` pane: every line is an added row, so the left column and the connector band stay empty and take half the pane. The owner asked to show the whole file green, with no blank half, and to say it is a new file.

Today `plugins/editor/src/changes/rows.ts › untrackedRows` (an untracked file) and `diff.ts` (an added file in `git diff`) give rows of kind `change` with only a `right` cell, and `plugins/editor/src/changes/pane.ts` always draws both columns, the connector band and the ruler.

### Scope

- When every row of the shown file is a `change` row with a `right` cell and no `left` cell, the pane draws one full-width column of added lines (green, with line numbers and syntax colors, as the right column does today), with no left column and no connector band.
- The header marks the file as "New file" beside the name.
- A diff with any unchanged or removed row draws as today.

### Decision

- Detection goes by the rows (no row has a left cell), not by git status, so an untracked file and an added file draw the same. Session judgment, 2026-11-28.
- A deleted file (every row only on the left) is not in scope; offered to the owner as a follow-up. Session judgment, 2026-11-28.

### Acceptance

- A new file shows in one full-width green column with "New file" in the header.
- A modified file still shows two columns with the connector band.
- The editor plugin's test suite and `se-gates check` pass.

### Plan

- S1: a new file draws in one green column marked New file | files: plugins/editor/src/changes/pane.ts, plugins/editor/src/changes/nav.ts, plugins/editor/tests/changes/ | after: none

### Outcome

Shipped in #21 (merge 977dee7; d1cb60f). A file whose rows are all added draws in one full-width green column marked "New file". Proved by the plugin suite. Not verified: the pane on screen.
