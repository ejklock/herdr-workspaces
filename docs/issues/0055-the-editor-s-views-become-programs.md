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
- 2026-12-21 (session, cheap, from the review of 9e3c9cb) the import-rule test keeps every rule the cruiser does not cover: an editor kernel file imports only its siblings and `@herdr-ade/kernel`, a file in a folder the rule does not know fails, and a mod entry imports only through the imports map. S1 had dropped them on the premise that the cruiser covers them; four planted violations passed both tools. Imports between the editor's own folders through a `#` alias stay unguarded, as before S1 (pre-existing; an owner question).
- 2026-12-21 (session, cheap) S2 runs alone before S3, S4 and S6: it adds the loop dependency, the `#ui/*` alias and the first program to the editor, so the three that follow share that setup instead of each adding it.
- 2026-12-21 (session, cheap, from the review of c6a9650) a theme value that is null now throws in the look's `themeHex` and `diagramColors` where the editor's copies drew grey; accepted, since Herdr's theme is typed `Record<string, string>` and the look already behaves so for the sidebar and the chat.
- 2026-12-21 (session, cheap, from the review of 796de63) the diff pane's declared differences stand (a commit target asks no watch, the 10 s tick only for a remote target, the watch cancelled when its subscription stops, the wrap value taken from the reading); `test/perf` (A5) runs once at the end of the feature, with the Docker harness, not per slice. S2b runs before S3, S4 and S6 because it moves the shared setup they need (the per-copy mount and the kit stand-in's list names) into the loop package.
- 2026-12-21 (session, cheap, from the review of b5cc9da) the diff pane's tests keep their declared-shapes wrapper `tests/ui/diff-pane/loop.ts`, because the editor's `tsconfig.test.json` lists no kit types; S3, S4 and S6 import it instead of copying it. The editor README is updated once after S3, S4 and S6 land, so the three parallel slices share no file.

### Acceptance

- A1: Each mod behaves as before; its existing tests pass and it opens from a scratch app home.
- A2: Every destructive flow (reset, stash drop, branch delete, worktree remove) has its guard in an `update` table test.
- A3: A second search query stops the first run before its results arrive (a test against a fake `Exec`).
- A4: `src/plugins/editor/src/list/main.ts` is gone and the cruiser's baseline has no entry under `src/plugins/editor`.
- A5: The diff pane and the commit graph scroll no slower than before (`test/perf`).

### Plan

Approach: one mod per slice where the mods are independent; the changes list as a chain.

- S1: wave W5, after issue 0051 S3 and issue 0053 S2 and S3. The editor imports the look and the shared kernel from the core, its commands run through one interpreter, and the import-rule test is retired (A1). Proof: the plugin's tests and typecheck. | files: src/plugins/editor/src/adapters/**, the importers under src/plugins/editor/src/**, src/plugins/editor/src/format/index.ts, src/plugins/editor/src/list/view-kit.ts, src/plugins/editor/src/kernel/exec.ts, src/plugins/editor/tests/** | after: none
- S1b: the review follow-ups of 9e3c9cb: `tests/imports.test.ts` keeps the kernel, unknown-folder and mod-entry rules, with a header that says which rules the cruiser owns; the editor's copies of the look's helpers go (`colorsOf` in `files/main.ts` and `search/main.ts` for `themeHexColors`, the `themeHex` copy and `diagramColors` copy in `editor/main.ts`, the local `Hex` types in `changes/tints.ts` and `changes/syntax.ts` for the look's `Color`); `tests/adapters/host.test.ts` tells a synchronous read from a promise and passes `readTextFile` an `on: null`. Proof: the plugin's tests and typecheck, `npm run arch`, the planted violations failing. | files: src/plugins/editor/tests/imports.test.ts, src/plugins/editor/tests/adapters/host.test.ts, src/plugins/editor/src/{files,search,editor}/main.ts, src/plugins/editor/src/changes/{tints,syntax}.ts | after: S1
- S1c: the review follow-ups of c6a9650: a mod entry importing vendor code another arm owns fails the import-rule test again (the entry rule returns before the owner check since c6a9650), with a test case; the test's header says a mod entry may also import `herdr`. Proof: the plugin's tests. | files: src/plugins/editor/tests/imports.test.ts | after: S1b
- S1d: the import-rule test leaves the program folders under `ui/<view>/` to the cruiser's layer rules (`view.ts`, `view/`, `program.ts` may import the kit; the rest of the folder is pure), and a mod entry may import the packages its `package.json` declares as well as `#` aliases and `herdr`; it lands with S2, whose diff pane is the first such folder and entry. Proof: the plugin's tests, a planted kit import in `ui/<view>/model.ts` failing `npm run arch`. | files: src/plugins/editor/tests/imports.test.ts | after: S1c
- S2: wave W7. The diff pane is a program over the virtual list (A1, A5). Proof: the plugin's tests and typecheck. | files: src/plugins/editor/src/ui/diff-pane/**, src/plugins/editor/src/mods/editor-diff/main.ts, src/plugins/editor/src/changes/pane.ts, src/plugins/editor/tests/ui/diff-pane/** | after: S1
- S2b: the review follow-ups of 796de63: the loop's kit stand-in gains `v_virtual_list`, `Scrollbar` and `VirtualListScrollHandle`, and the diff pane's tests use it instead of their own `tests/ui/diff-pane/kit.ts`, which reached a private file of the loop package; `mountEachCopy` moves from `ui/diff-pane/view/mount.ts` into the loop package for the file tree, search and editor pane; a mounted test draws a cached colour and a colour pass in the palette's colour; `changes/tints.ts` and `syntaxPalette` go with their tests (no production caller); `tests/imports.test.ts` drops its dead `changes/pane.ts` entry; the editor's README describes the program, and the root README names `editor.log`. Proof: the loop's and the editor's tests and typechecks, `npm run arch`. | files: src/core/view-program/src/**, src/core/view-program/tests/**, src/plugins/editor/src/ui/diff-pane/**, src/plugins/editor/src/changes/{tints,syntax}.ts, src/plugins/editor/tests/**, src/plugins/editor/README.md, README.md | after: S2
- S3: wave W8. The file tree is a program fed by a folder watch (A1). Proof: the plugin's tests and typecheck. | files: src/plugins/editor/src/ui/file-tree/**, src/plugins/editor/src/mods/editor-files/main.ts, src/plugins/editor/src/files/**, src/plugins/editor/tests/ui/file-tree/** | after: S1
- S4: wave W9. The search is a program; a new query stops the running one (A1, A3). Proof: the plugin's tests and typecheck. | files: src/plugins/editor/src/ui/search/**, src/plugins/editor/src/mods/editor-search/main.ts, src/plugins/editor/src/search/**, src/plugins/editor/tests/ui/search/** | after: S1
- S5: wave W10. The changes list is a program for its files and its commit box; the other sections still draw from the old view (A1). Proof: the plugin's tests and typecheck. | files: src/plugins/editor/src/ui/changes-list/**, src/plugins/editor/src/mods/editor-changes/**, src/plugins/editor/src/list/{main,sections/files}.ts, src/plugins/editor/tests/ui/changes-list/** | after: S1
- S6: wave W10. The editor pane is a program (A1). Proof: the plugin's tests and typecheck. | files: src/plugins/editor/src/ui/editor-pane/**, src/plugins/editor/src/mods/editor/main.ts, src/plugins/editor/src/editor/**, src/plugins/editor/tests/ui/editor-pane/** | after: S1
- S7: wave W11. Branches, worktrees and stashes join the program; the destructive guards are update tables (A2). Proof: the plugin's tests and typecheck. | files: src/plugins/editor/src/ui/changes-list/**, src/plugins/editor/src/list/{main,dialogs,confirm,menus}.ts, src/plugins/editor/src/list/sections/**, src/plugins/editor/tests/ui/changes-list/** | after: S5
- S8: wave W12. Commits and the graph join the program and the old view is gone (A4, A5). Proof: the plugin's tests and typecheck; `test/perf`, run by the session. | files: src/plugins/editor/src/ui/changes-list/**, src/plugins/editor/src/list/main.ts, src/plugins/editor/tests/ui/changes-list/** | after: S7
- S2c: the review follow-ups of b5cc9da, with the README after the fan-out: a look test that `syntaxHexColors` drops a 5-digit and a 7-digit hex (the deleted `syntaxPalette` check had no look counterpart); the loop's `VirtualListScrollHandle` stand-in is tied to the kit's declaration (a type link or a header naming the omitted members, `align` typed `"top" | "center"`); `virtual-list-standin.test.ts` drops the half that asserts its own callback and `per-copy-mount.test.ts` its `typeof init` check; the editor README says `syntaxHexColors` uses the same theme keys as the editor pane and describes the file tree, search and editor pane as programs. Proof: the look's, the loop's and the editor's tests and typechecks. | files: src/core/look/tests/theme-roles.test.ts, src/core/view-program/src/testing/base-standin.ts, src/core/view-program/tests/{virtual-list-standin,per-copy-mount}.test.ts, src/plugins/editor/README.md, README.md | after: S2b, S3, S4, S6
