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

### Acceptance

To be framed with the owner.

### Plan

To be framed with the owner.
