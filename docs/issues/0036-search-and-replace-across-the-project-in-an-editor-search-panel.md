---
type: Issue
title: Search and replace across the project in an editor-search panel
description: A new editor-search panel finds and replaces text across the project with ripgrep, porting VS Code's argument builder and JSON parser.
status: open
timestamp: 2026-12-02T23:47:04Z
---

## 0036. Search and replace across the project in an editor-search panel

## What / Why

The editor plugin has no text search across the project: finding a string means leaving for a terminal. A search area like VS Code's Search view lets the owner type a query, see the matches grouped by file with their line and preview, open a match in the editor at its line, and replace matches.

### Scope

- A new mod `editor-search`, a panel beside `editor-files` and `editor-changes` in the layouts.
- Find with match case, whole word and regular expression toggles and include and exclude globs; replace one match, one file or all.
- The engine is ripgrep on the view's machine, with the argument builder and the `--json` parser ported from VS Code (MIT).

### Decision


- 2026-12-02 (owner) the first delivery is find and replace, as VS Code's Search view. Not taken: find only (session recommendation, replace later); a minimal find without toggles or globs.
- 2026-12-02 (owner) the search lives in a new mod `editor-search`, its own panel in the layouts. Not taken: a search field on top of the `editor-files` tree; an overlay opened by a shortcut.
- 2026-12-02 (owner) the engine is ripgrep, porting VS Code's argument builder and `--json` parser (`ripgrepTextSearchEngine.ts`, MIT); without `rg` on the machine the panel says so. Not taken: ripgrep with a `git grep` fallback; `git grep` only.
- 2026-12-02 (owner) the search starts after issue 0031's S4c2. Not taken: in parallel now; before S4c2.
- 2026-12-02 (owner) replace guards as VS Code does: in replace mode a click on a match opens its before and after in the `editor-diff` pane, and Replace All asks first with "N occurrences in M files". Not taken: a confirmation only, without the diff preview; replace per match or per file only, without Replace All.
- 2026-12-02 (owner) a file open in the editor with unsaved changes is left out of a replace, and the note names the files skipped. Not taken: replacing in the open buffer as VS Code does (needs the editor to accept edits from another mod); writing to disk and losing the unsaved edit.
- 2026-12-02 (owner) the search runs as you type, 300 ms after the last keystroke, cancelling the search before it (VS Code's `search.searchOnType`). Not taken: only on Enter.
- 2026-12-02 (owner) a search stops at 20,000 results, VS Code's `search.maxResults` default, and says the results are truncated. Not taken: 2,000; no limit.
- 2026-12-02 (owner) the search lives in the editor arm of ADR 0006 (`src/search/`), since it opens files in the editor and reads its unsaved state; ADR 0006 keeps four arms. Not taken: a fifth `search` arm.
- 2026-12-02 (owner) the new cross-mod contracts go through the kernel: the editor accepts `line` and `column` in its props and publishes the unsaved files in a shared key whose schema lives in the kernel; `editor-diff` gains a replace-preview target and computes the after text itself with the replace engine, which lives in the kernel so both arms reach it. Not taken: drawing the preview inside the search panel; sending the whole after text through a shared key.
- 2026-12-02 (owner) `exec` cannot stream or cancel (herdr.d.ts:11-14), so rg runs as `sh -c 'rg … | head -n N'`: past the limit `head` closes the pipe and rg stops on SIGPIPE; a reply older than the latest query is dropped by its sequence number. Not taken: running rg to the end and cutting in the parser; `--max-count` per file.
- 2026-12-02 (owner) `fixRegexNewline` is simplified to rewriting a top-level `\n` as `\r?\n`, so a `\n` inside a character class on a CRLF file is a known limit; no npm parser is vendored. Not taken: vendoring `vscode-regexpp`.
- 2026-12-02 (owner) no Rust helper for now: the search stays TypeScript in the mod with the system `rg` through `exec`, and a slice measures the parse of 20,000 matches and a Replace All over many files; a Rust helper for batch work (search and replace in one process, one build per platform installed on every machine) is reconsidered only after the measurement, read without a preset budget. Reason: mods reach native code only as a process through `exec` (no WebAssembly in herdr.d.ts or gpui-kit.d.ts, an inference from the types), the heavy part is already Rust (`rg`), and no baseline number exists. Not taken: a Rust helper for batch work now; Rust for the diff, highlight or graph (a process spawn per render would be slower); a budget of 1 s for search and 3 s for Replace All, or 300 ms.
- 2026-12-02 (owner) the work runs in the eight slices of the Plan; S1, S2 and S4 are disjoint and run in parallel, each in its own worktree and reviewed, then S3, S5, S6, S7 and S8 in order. Not taken: one slice at a time; another slicing.
- 2026-12-02 (owner) Herdr's editor has no API to place the cursor or scroll to a line (`EditorState` holds only `value`, `set_value`, `on`, `release`: plugins/editor/types/gpui-kit.d.ts:21430-21459), so a click on a match opens our own read-only viewer scrolled to the match: `editor-diff` gains a file-at-line target that shows the file's text with syntax colors in its virtual list, centred on the line with the match highlighted, and its "Open in editor" button opens the editor at the top. Not taken: opening the editor at the top with a "match at line N" note and asking Herdr for a cursor API (session recommendation); holding S2 until Herdr has the API.
- 2026-12-02 (session) the file-at-line target lives in `editor-diff` (version-control arm), which already has the virtual list, `scroll_to_item` and the open-in-editor button (src/changes/pane.ts:48,119,134,191,301-305); the search reaches it by a shared key whose schema lives in the kernel, as the replace preview (S6) does.

- 2026-12-02 (session) bends the `head -n N` bullet toward a byte cap: rg runs as `sh -c 'command -v rg >/dev/null 2>&1 || exit 127; { rg … 2>&1 1>&3 | { head -c 1000000 1>&2; cat >/dev/null; }; } 3>&1 | head -c 7000000'`, because `exec` returns stdout only at exit and caps it at 8 MiB (herdr.d.ts:11-14) and one `--json` line holds a whole source line; stdout keeps 7,000,000 bytes and stderr 1,000,000 (VS Code keeps 1e6 of stderr) so both fit even if stderr counts toward the cap, so a line count cannot bound the bytes; the parser drops a final partial line and marks the result truncated, and still stops at 20,000 submatches; exit 127 from the `command -v` check is the missing-rg outcome. Not taken: `head -n N` (unbounded bytes); a second `exec` to find `rg`.
- 2026-12-02 (session) `bin/install-files` ships `kernel/` with `editor-diff` too, since the file-at-line target's schema lives in `src/kernel/view-targets.ts`; the build-output check names `editor-diff/kernel/view-targets.js`. Not taken: copying the schema into `src/changes/`.

- 2026-12-02 (session) `runSearch` passes `exec` a timeout, 600,000 ms by default (Herdr's maximum; without it `exec` stops at 30 s), and the caller may pass a shorter one; VS Code has none. Not taken: exec's 30 s default (a sparse search over a big folder could fail).

- 2026-12-02 (owner) the target map's shared-key constants (`TARGETS_KEY`, `EARLIER_TARGETS_KEY`, today declared in src/changes/rows.ts and src/list/target.ts) move into src/kernel/view-targets.ts, moved by the owner because their values display masked to the session and the session never copies them; rows.ts and target.ts import them from there, and the search panel writes the same map. S3 waits for that move; S5 does not. Not taken: a separate search key that editor-diff also reads, with a precedence rule; the session moving the lines by a mechanical command.
- 2026-12-02 (owner) the search panel is the third view of the sidebar stack in layouts/Workspaces.json, beside Files and Changes, as VS Code's Search view; it is installed only with the editor, and without the editor the installed layout has no Search view. Not taken: a fixed block below Changes; a pane opened in a tab.
- 2026-12-02 (session) the editor publishes its unsaved files in the shared key `editor.unsaved`, a map from editor pane id to `{ path, on }` holding only panes whose text differs from the last read or save, pruned of closed panes on each write, written only when a pane's unsaved state flips (not per keystroke); the schema and its parse live in src/kernel/unsaved.ts. Not taken: keying by the copy's token (a closed copy's entry could linger); publishing the text itself.

- 2026-12-03 (owner) the search must be fluid and stable, so the panel shows results as rg finds them, a newer query stops the older rg, and a render never rebuilds the rows: rg runs detached on the space's machine writing to a scratch folder (`${TMPDIR:-/tmp}/herdr-search-<id>`) with its process id; the panel reads the new bytes about every 100 ms through `exec`, parses only complete lines and appends them, stops rg (its whole process group) at 20,000 results, at the 7,000,000-byte cap, on a newer query, on a space change or when the panel closes, and removes the folder; the rows are rebuilt only when results arrive or a file is folded. This supersedes the `head -c` bullets for the running model (the caps and the missing-rg outcome stay). Measured before: in Node, parsing 20,000 matches (5.2 MB) took about 100 ms and rebuilding the rows about 21 ms on every render. Not taken: keeping one blocking `exec` per search (no progress, no cancel); waiting for Herdr to add a streaming `exec`.


- 2026-12-03 (session, for the owner to confirm) rg gets its own process group through `setsid`, else perl's `setpgrp`, else the shell's job control only when `ps` confirms the group: measured in Herdr 0.1.18, `exec` has no terminal and dash's `set -m` then makes no group (and dash's `kill` rejects `--`), so no POSIX-only way works there; Linux ships `setsid`, macOS ships perl. With none of them the runner and rg are stopped by their ids (rg's own children are not reached). `ulimit -f` bounds the output file to 8,000,000 bytes, so a search nothing polls any more ends by itself: a mod reload does not call the panel's `close`. Not taken: a `head -c` pipe for that bound (busybox's `head` holds the output back, so results stop streaming).

### Acceptance

- A1: Typing in the search field runs rg on the focused space's folder and machine 300 ms after the last keystroke and lists the matches grouped by file, each with its line number and a one-line preview; match case, whole word, regular expression and the include and exclude globs build rg's arguments as VS Code's `getRgArgs` does.
- A2: A click on a match opens the file read-only in the `editor-diff` pane, centred on the match's line with the match highlighted; its open-in-editor button opens the editor at the top (Herdr's editor cannot be placed at a line).
- A3: A search stops at 20,000 results and says the results are truncated; a reply older than the latest query is dropped; a machine without `rg` shows a message saying so; an invalid regular expression shows rg's error.
- A4: Replace works per match, per file and for all, with VS Code's replace semantics (`$0`-`$99`, `\n`, `\t`, `\u \l \U \L`, preserve case); Replace All first asks "Replace N occurrences across M files with '…'?".
- A5: In replace mode a click on a match opens the file's before and after in the `editor-diff` pane.
- A6: A file open in the editor with unsaved changes is left out of a replace, and the note names it.
- A7: The time to parse 20,000 matches and to Replace All over many files is measured and recorded in this issue.

### Plan

- S1: a pure ripgrep engine under src/search/ ports VS Code's argument builder, globs, newline rewrite (top level only), `--json` parser with byte-to-UTF-16 ranges, one-line preview, error mapping and the `sh -c 'rg … | head -n N'` limit, proved against the real `rg` | files: plugins/editor/src/search/, plugins/editor/tests/search/, plugins/editor/tests/imports.test.ts | after: none
- S2: `editor-diff` shows a file-at-line target: the file read-only with syntax colors, centred on the line with the match range highlighted, its open-in-editor button kept; the target's shared key schema lives in the kernel | files: plugins/editor/src/changes/, plugins/editor/src/kernel/, plugins/editor/tests/changes/, plugins/editor/README.md | after: none
- S3: the `editor-search` mod lists the matches as you type (field, toggles, globs, results by file, truncation and missing-rg messages) and a click opens the editor at the match; installed and placed in the layout | files: plugins/editor/src/search/, plugins/editor/mods/editor-search/, plugins/editor/tsconfig.search.json, plugins/editor/package.json, plugins/editor/bin/emit, plugins/editor/bin/install-files, layouts/Workspaces.json, bin/install, mods/workspaces/lib.js, plugins/editor/README.md, tests | after: S1, S2
- S4: a pure replace engine in the kernel ports VS Code's `ReplacePattern`, preserve case and the match fallback | files: plugins/editor/src/kernel/replace.ts, plugins/editor/tests/kernel/ | after: none
- S5: the editor publishes its unsaved files in a shared key whose schema lives in the kernel | files: plugins/editor/src/editor/, plugins/editor/src/kernel/, plugins/editor/tests/ | after: none
- S6: `editor-diff` shows a replace-preview target: the file against the file with the query's replacements applied, computed with the kernel replace engine | files: plugins/editor/src/changes/, plugins/editor/src/kernel/, plugins/editor/tests/changes/ | after: S4
- S7: the search panel replaces per match, per file and all, with the Replace All confirmation, the preview on click in replace mode and the unsaved files skipped with a note | files: plugins/editor/src/search/, plugins/editor/README.md, plugins/editor/tests/search/ | after: S3, S4, S5, S6
- S8: the parse of 20,000 matches and a Replace All over many files are measured and the numbers recorded in this issue | files: plugins/editor/tests/search/, docs/issues/0036-search-and-replace-across-the-project-in-an-editor-search-panel.md | after: S7
