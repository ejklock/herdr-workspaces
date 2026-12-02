---
type: Issue
title: Migrate to a pure kernel and isolated arms per ADR 0006
description: "Carries ADR 0006 in slices: a kernel Exec and git runner, the Changes list's git operations behind the git port with fake-git tests, the view split, the resource budget and the import rule."
status: in-progress
timestamp: 2026-11-29T16:29:40Z
---

## 0031. Migrate to a pure kernel and isolated arms per ADR 0006

## What / Why

ADR 0006 (accepted 2026-11-29) organizes the code as a pure kernel and four arms with injected ports. This issue carries the migration in shippable slices. Issue 0029's new git operations (its S3 to S5) wait for the git port, so each lands with fake-git tests.

Today the Changes list's git work sits in `plugins/editor/src/list/main.ts`, which imports `herdr`, so it cannot load under node: 29 git call sites (`loadChanges`, `runGit`, `switchBranch`, `deleteBranch`, the stash, reset and worktree flows), the read flags `READ`, and `runGit`'s `env LC_ALL=C GIT_TERMINAL_PROMPT=0` prefix. The guards of the destructive flows have no test. The process-runner type is written three times: `Exec` (`src/list/target.ts`), `Loader.exec` (`src/changes/rows.ts`), `Host.exec` (`src/editor/document.ts`). With `rootDir: src`, `tsc` already emits whatever a mod imports from `src/` into that mod's folder; `bin/install-files` copies the folders it names per mod (`install_mod editor-changes list vendor`).

### Scope

- The kernel folder `plugins/editor/src/kernel/` with the `Exec` contract and the git runner, emitted into and installed with each mod that uses it.
- The Changes list's git operations move out of the view into a module over the git port, with fake-git tests of the destructive guards.
- The Changes view splits into sections, dialogs and router.
- The version control resource budget from the advisor review.
- The other arms adopt the kernel `Exec`, with an import-rule test.

### Decision

- Slice order follows the advisor's migration list in ADR 0006's Consequences; the kernel starts with the Changes list only, and the editor and diff arms adopt it in a later slice so each slice touches one arm. Session judgment, 2026-11-29.
- The kernel git runner has two methods, `read` (with the read flags) and `run` (with the C locale and no prompt); the `rev-parse --show-toplevel` that found the repository now carries the read flags, which only keep git from taking index locks or writing an fsmonitor cookie. Session judgment, 2026-11-29. Not taken: a third `bare` method to keep that one call's exact arguments.
- S3 splits in two: S3a moves the dialog views (`Confirm`, `Menu`) to `src/list/dialogs.ts` and the shared view helpers to `src/list/view-kit.ts`, leaving `Router` and `Changes` in main.ts, with no behavior change; S3b then moves each section's rendering out of `Changes` into its own module with explicit inputs. Session judgment, 2026-11-29: main.ts had grown to 1,127 lines and has no view tests, so the first cut is a pure move. Not taken: one large split.
- 2026-11-30 (owner): after S5 the next slice is S4, the version control resource budget; not taken: merging #50 and releasing 0.1.19 first, the HTML preview (issue 0030 S4).
- 2026-11-30 (owner) S4 refs fingerprint: a cheap git read decides; the for-each-ref output (every ref, `refs/stash` included), `HEAD` and the stash list, which the refresh already reads, form the fingerprint, and while it, the context and the page counts are unchanged the graph log and the branch logs are not read again; each own mutation forces a full read. Not taken: the mtimes of `.git/HEAD`, `packed-refs` and `refs/` (fewer processes, fragile with worktrees, remote machines and packed refs); keeping every read.
- 2026-11-30 (owner) S4 virtualization: each column of the Changes view (the files column and the sections column) becomes one virtual `list()` whose items are the rows of every section, so only visible rows are built and the layout stays as it is. Not taken: a separate scrolling `uniform_list` for the Graph alone; no virtualization.
- 2026-11-30 (session) S4 cheap choices: watch batches are coalesced by a 200 ms trailing window; `groupBranches` appends in place (the copy per entry made it quadratic); the word diff keeps a bounded LRU keyed by the row pair; the syntax cache adds a byte bound on the cached text beside its 16 entries.
- 2026-11-30 (session) S4 splits in three: S4a (refresh: fingerprint and coalescing) and S4b (branch grouping and the diff caches) are disjoint and run in parallel; S4c (the virtual columns) comes after S4a because both change src/list/main.ts.
- 2026-11-30 (session) S4a bends the fingerprint bullet: the branch read covers only `refs/heads` and `refs/remotes` while the graph decorates tags, so the fingerprint adds one `for-each-ref` over `refs/tags`.
- 2026-11-30 (session, from review) the word span cache also bounds the characters of the pairs it keeps to 1,000,000, as the syntax cache does, since each key holds both line texts.
- 2026-11-30 (session, from the S4a coder) the extra fingerprint read covers every ref with its object name (`for-each-ref --format=%(objectname) %(refname)`), not only tags: the branch read prints no object names, so a fetch that moves a remote ref would not have changed the fingerprint; refs the graph does not show (such as `refs/remotes/origin/HEAD`) may trigger a log read, which is safe.
- 2026-11-30 (session, from review) commit ages in the Graph and Commits sections come from the committer time (`%ct`) and are worded at draw time like git's `%cr`, since reused logs would freeze the text; the stash part of the fingerprint is each stash's ref and sha (its age text changed it every minute); `git fetch --unshallow`, which grows history without moving a ref, is a known limit: the graph stays short until a ref moves.

### Acceptance

- `plugins/editor/src/kernel/` has no `herdr` import and is installed with each mod that imports it.
- The destructive git flows (branch delete, stash drop and pop, hard reset, worktree remove) have tests against a fake `Exec`.
- An import-rule test fails when an arm imports another arm or a non-view file imports `herdr`.
- Each slice keeps the plugin suite, the five editor type checks and the quality gate green.

### Plan

- S1: kernel `Exec` contract and `gitAt` git runner, used by the Changes list; installed with editor-changes | files: plugins/editor/src/kernel/exec.ts, plugins/editor/src/kernel/git.ts, plugins/editor/src/list/main.ts, plugins/editor/src/list/target.ts, plugins/editor/src/list/sync.ts, plugins/editor/bin/install-files, plugins/editor/tests/kernel/ | after: none
- S2: the Changes list's git operations move to plugins/editor/src/list/ops.ts over the git port, with fake-git tests of the destructive guards | files: plugins/editor/src/list/ops.ts, plugins/editor/src/list/main.ts, plugins/editor/tests/list/ | after: S1
- S3a: the Changes view's dialogs and shared view helpers move out of main.ts (pure move) | files: plugins/editor/src/list/main.ts, plugins/editor/src/list/dialogs.ts, plugins/editor/src/list/view-kit.ts | after: S2
- S3b1: the Commits, Stashes, Worktrees and Graph sections render from modules under src/list/sections/ with a kit of callbacks and their data (pure move) | files: plugins/editor/src/list/main.ts, plugins/editor/src/list/sections/ | after: S3a
- S3b2: the Branches section and the file sections render from their own modules | files: plugins/editor/src/list/main.ts, plugins/editor/src/list/sections/ | after: S3b1
- S5: the editor, format and diff code type their command runner with the kernel `Exec`, and a Node test fails when an arm imports another arm, a non-view file imports `herdr`, or the kernel imports anything outside itself | files: plugins/editor/src/editor/document.ts, plugins/editor/src/editor/mermaid.ts, plugins/editor/src/format/formatters.ts, plugins/editor/src/changes/rows.ts, plugins/editor/.gitignore, plugins/editor/tests/imports.test.ts | after: S1
- S4a: the Changes view coalesces watch batches in a 200 ms window and skips the graph and branch logs while the refs fingerprint, context and pages are unchanged | files: plugins/editor/src/list/ops.ts, plugins/editor/src/list/main.ts, plugins/editor/src/list/refresh.ts, plugins/editor/tests/list/ | after: S3b2
- S4b: branch grouping is linear, the word diff is memoized in a bounded LRU and the syntax cache is bounded by bytes | files: plugins/editor/src/list/branches.ts, plugins/editor/src/changes/words.ts, plugins/editor/src/changes/syntax.ts, plugins/editor/tests/list/, plugins/editor/tests/changes/ | after: S3b2
- S4c: both Changes view columns render as virtual lists of rows, building only visible rows | files: plugins/editor/src/list/main.ts, plugins/editor/src/list/sections/ | after: S4a
