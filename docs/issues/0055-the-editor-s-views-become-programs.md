---
type: Issue
title: The editor's views become programs
description: The editor's five mods become programs, the changes list section by section, with the destructive guards as update tables.
status: open
timestamp: 2026-12-20T20:30:48Z
---

## 0055. The editor's views become programs

The editor's five mods become programs, starting with the smallest, and the changes list (1,070 lines, 49 host calls) is taken section by section. Implements [ADR 0012](../adr/0012-views-are-programs-with-a-pure-update-run-by-one-loop-per-mod.md).

### Scope

- Programs `diff-pane`, `file-tree`, `search`, `changes-list` and `editor-pane`; the list's overlay dialogs as root programs that answer through request keys.
- Git operations as commands run by an adapter over the kernel's `gitAt` and `ops`; the guards of the destructive flows run in `update`, before the command is emitted.
- The running search as a source keyed by the query, so a new query stops the old run.
- The plugin imports the look and the shared kernel from `src/core/`; `format/index.ts`, `list/view-kit.ts`, `kernel/exec.ts` and the small row and list files merge into the modules they serve.
- The import-rule test is retired for the cruiser's rules.
- Kept: the ports `DiagramRenderer`, `PagePreview` and `Highlighter`, the vendored highlight.js and swimlane code, every git behavior.

### Decision

- 2026-12-20 (session, cheap) the diff pane goes first: it is the smallest view and holds the repository's only virtual list, so it proves that fit early.
- 2026-12-20 (session, cheap) the changes list moves in three slices that each edit `list/main.ts`, so they run one per wave.

### Acceptance

- A1: Each mod behaves as before; its existing tests pass and it opens from a scratch app home.
- A2: Every destructive flow (reset, stash drop, branch delete, worktree remove) has its guard in an `update` table test.
- A3: A second search query stops the first run before its results arrive (a test against a fake `Exec`).
- A4: `src/plugins/editor/src/list/main.ts` is gone and the cruiser's baseline has no entry under `src/plugins/editor`.
- A5: The diff pane and the commit graph scroll no slower than before (`test/perf`).

### Plan

Approach: one mod per slice where the mods are independent; the changes list as a chain.

- S1: wave W5, after issue 0051 S3 and issue 0053 S2 and S3. The editor imports the look and the shared kernel from the core, its commands run through one interpreter, and the import-rule test is retired (A1). Proof: the plugin's tests and typecheck. | files: src/plugins/editor/src/adapters/**, the importers under src/plugins/editor/src/**, src/plugins/editor/src/format/index.ts, src/plugins/editor/src/list/view-kit.ts, src/plugins/editor/src/kernel/exec.ts, src/plugins/editor/tests/** | after: none
- S2: wave W7. The diff pane is a program over the virtual list (A1, A5). Proof: the plugin's tests and typecheck. | files: src/plugins/editor/src/ui/diff-pane/**, src/plugins/editor/src/mods/editor-diff/main.ts, src/plugins/editor/src/changes/pane.ts, src/plugins/editor/tests/ui/diff-pane/** | after: S1
- S3: wave W8. The file tree is a program fed by a folder watch (A1). Proof: the plugin's tests and typecheck. | files: src/plugins/editor/src/ui/file-tree/**, src/plugins/editor/src/mods/editor-files/main.ts, src/plugins/editor/src/files/**, src/plugins/editor/tests/ui/file-tree/** | after: S1
- S4: wave W9. The search is a program; a new query stops the running one (A1, A3). Proof: the plugin's tests and typecheck. | files: src/plugins/editor/src/ui/search/**, src/plugins/editor/src/mods/editor-search/main.ts, src/plugins/editor/src/search/**, src/plugins/editor/tests/ui/search/** | after: S1
- S5: wave W10. The changes list is a program for its files and its commit box; the other sections still draw from the old view (A1). Proof: the plugin's tests and typecheck. | files: src/plugins/editor/src/ui/changes-list/**, src/plugins/editor/src/mods/editor-changes/**, src/plugins/editor/src/list/{main,sections/files}.ts, src/plugins/editor/tests/ui/changes-list/** | after: S1
- S6: wave W10. The editor pane is a program (A1). Proof: the plugin's tests and typecheck. | files: src/plugins/editor/src/ui/editor-pane/**, src/plugins/editor/src/mods/editor/main.ts, src/plugins/editor/src/editor/**, src/plugins/editor/tests/ui/editor-pane/** | after: S1
- S7: wave W11. Branches, worktrees and stashes join the program; the destructive guards are update tables (A2). Proof: the plugin's tests and typecheck. | files: src/plugins/editor/src/ui/changes-list/**, src/plugins/editor/src/list/{main,dialogs,confirm,menus}.ts, src/plugins/editor/src/list/sections/**, src/plugins/editor/tests/ui/changes-list/** | after: S5
- S8: wave W12. Commits and the graph join the program and the old view is gone (A4, A5). Proof: the plugin's tests and typecheck; `test/perf`, run by the session. | files: src/plugins/editor/src/ui/changes-list/**, src/plugins/editor/src/list/main.ts, src/plugins/editor/tests/ui/changes-list/** | after: S7