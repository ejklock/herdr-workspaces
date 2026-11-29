---
type: Issue
title: Changes list moves with arrow keys and the diff pane switches files without a stall
description: Wires the arrow keys in the Changes list and removes the stall when the diff pane switches files, by painting before highlighting, caching tokens and dropping a git call.
status: closed
timestamp: 2026-11-29T01:22:54Z
---

## 0028. Changes list moves with arrow keys and the diff pane switches files without a stall

## What / Why

On 2026-11-28 the owner reported that the arrow keys do nothing in the Changes list and that moving from one changed file to another feels slow, and asked to check the algorithm's big-O and data structures.

Arrow keys: `plugins/editor/src/list/main.ts › render` handles only Escape, so the arrows were never wired. A click also moves focus to the diff pane (`show` runs `pane.focus`), so keys would not reach the list anyway.

Stall, measured on 2026-11-28 with a node script over the pure diff functions (`git diff -U1000000 ae7e8f2` of two files; one warm-up, then the mean of 1 to 20 runs): parse 1 to 4 ms; `syntaxLines` over both full sides 79 ms for 710 lines and 162 ms for 1710 lines; the work each render redoes (ruler, stops, counts, word spans of 40 visible rows) under 0.5 ms. Highlighting is O(n) at about 0.1 ms per line per side, but `pane.ts › apply` runs it synchronously on the UI thread on every switch, after two sequential git calls (`rows.ts › loadView`: `rev-parse`, then `diff`). The word diff is an LCS, O(a·b), capped at 400 tokens per side and computed only for visible rows.

### Scope

- ↑ and ↓ in the Changes list move the selection to the previous or next file and show it in the diff pane, like a click; at the first or last file they stop.
- When the diff pane already exists, showing a file (click or arrow) keeps focus in the list; when the pane must be split or opened, it opens as today.
- The diff pane draws the rows as soon as the diff is parsed and adds syntax colors afterwards; tokens are cached by file content in a small LRU, so returning to a file reuses them; the HEAD check runs once per repository instead of on every switch.

### Decision

- Focus stays in the list when the diff pane already shows, as VS Code's single click does, so the arrows keep working after a click. Session judgment, 2026-11-28. Not taken: arrows only after clicking back into the list.
- Do less work before executing it faster: defer, cache and drop a git call, rather than tune the highlighter. Session judgment, 2026-11-28.

### Acceptance

- In the Changes list, ↓ then ↑ select the next and previous file and update the diff pane, and focus stays in the list.
- Switching to a file shows its rows without waiting for highlighting; returning to a file already seen reuses its tokens; one git call fewer per switch.
- A benchmark of the pure functions on the same two files shows the work before the first paint at the parse cost, not the highlight cost.
- The plugin suite and the quality gate pass.

### Plan

- S1: arrow keys move the selection in the Changes list and focus stays in the list | files: plugins/editor/src/list/main.ts, plugins/editor/src/list/target.ts, plugins/editor/tests/list/target.test.ts, plugins/editor/README.md | after: none
- S2: the diff pane paints before highlighting, caches tokens and drops a git call | files: plugins/editor/src/changes/pane.ts, plugins/editor/src/changes/rows.ts, plugins/editor/src/changes/syntax.ts, plugins/editor/tests/changes/, plugins/editor/README.md | after: none

### Outcome

Shipped in #21 (merge 977dee7; 2b29895, 4a1432f). Plain ↑/↓ move the Changes selection with focus kept in the list; the diff pane paints before highlighting (0.13–0.33 ms against 79–162 ms), caches tokens and makes one git call less per switch. Proved by the plugin suite and a node benchmark. Not verified: the keys and timing on screen.
