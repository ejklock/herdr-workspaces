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
- S4: version control resource budget (refs fingerprint, coalesced watch events, virtualized graph, branch grouping, memoized word diff, bounded syntax cache) | files: to frame after S3 | after: S3
- S5: the editor, format and diff code type their command runner with the kernel `Exec`, and a Node test fails when an arm imports another arm, a non-view file imports `herdr`, or the kernel imports anything outside itself | files: plugins/editor/src/editor/document.ts, plugins/editor/src/editor/mermaid.ts, plugins/editor/src/format/formatters.ts, plugins/editor/src/changes/rows.ts, plugins/editor/.gitignore, plugins/editor/tests/imports.test.ts | after: S1
