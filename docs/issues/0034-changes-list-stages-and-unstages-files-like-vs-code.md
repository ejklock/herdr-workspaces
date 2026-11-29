---
type: Issue
title: Changes list stages and unstages files like VS Code
description: Splits the Changes list into Staged Changes and Changes with per-file stage and unstage, stage all and unstage all, and a commit of the index that asks before staging everything, following VS Code's git recipes.
status: in-progress
timestamp: 2026-11-29T22:50:58Z
---

## 0034. Changes list stages and unstages files like VS Code

## What / Why

On 2026-11-29 the owner asked, with a screenshot of the Changes list, for staging like VS Code's: a stage (+) and unstage (−) control per file, and to reuse proven code or recipes instead of reinventing them. Today `plugins/editor/src/list/status.ts` reads `git status --porcelain=v1 -z --no-renames --untracked-files=all` and merges the index (X) and working-tree (Y) columns into one letter (`statusLetter`), and `commitSteps` runs `git add -A` then `git commit`, so a commit always takes every change.

Research the same day (VS Code `extensions/git/src/` at commit 3aa5caffb9eb31566cb8706ea8b0c9407f67d592; GitLens `packages/git-cli/src/providers/staging.ts` at 195975d4; npm metadata via `npm view`):
- VS Code stages with `git --literal-pathspecs add -A -- <paths>` in chunks of 30000 characters (`git.ts` 22, 2085–2101), unstages with `git --literal-pathspecs reset -q HEAD -- <paths>` (`git.ts` 2473–2501), and groups status into Merge (conflict pairs), Index (X) and Working Tree (Y) (`repository.ts` 3150–3203); its parser `GitStatusParser` reads porcelain v1 `-z` (`git.ts` 838–897).
- Checked locally with git 2.53: `git reset -q -- <path>` works on a repository with no commits, `git restore --staged` fails there; `git add -A -- <path>` on a path whose deletion is already staged aborts the batch, so only working-tree paths are staged.
- With nothing staged VS Code asks to stage all and commit (`git.enableSmartCommit=false`, `git.suggestSmartCommit=true`; `commands.ts` 2403–2558).
- Hunk staging rebuilds the index text with `applyLineChanges` (`staging.ts` 16–58, MIT, about 60 lines worth taking) and writes it with `git hash-object --stdin`, which needs stdin that Herdr's `exec` does not offer.
- No npm package fits: isomorphic-git reimplements git over `fs` and cannot reach a remote machine; simple-git and nodegit need `child_process` or a native addon; status parsers on npm are CommonJS or unmaintained.

### Scope

- The Changes list shows "Staged Changes" and "Changes" sections (conflicts in their own group), each file with a stage (+) or unstage (−) control.
- Stage all and unstage all.
- Commit commits the index; with nothing staged it asks "Stage all and commit?".

### Decision

- Reuse VS Code's git recipes (`--literal-pathspecs add -A -- <working-tree paths>` chunked, `reset -q -- <paths>`, `add -A -- .`, `reset -q`) and extend the project's own porcelain v1 parser to keep the index and working-tree columns apart. Owner, 2026-11-29. Not taken: vendoring VS Code's `GitStatusParser` verbatim (the project already has the equivalent); isomorphic-git.
- With nothing staged, Commit asks "Stage all and commit?" (VS Code's default). Owner, 2026-11-29. Not taken: committing everything directly, as today; refusing with a note.
- The first delivery is per-file stage and unstage with the two sections, stage all and unstage all; hunk and line staging come later. Owner, 2026-11-29. Not taken: hunk staging now (needs stdin that `exec` lacks).
- Untracked files stay mixed into "Changes" (VS Code's `mixed`). Owner, 2026-11-29. Not taken: a separate Untracked section.

### Acceptance

- A modified file can be staged with + and moves to "Staged Changes"; − moves it back; a file changed in both shows in both sections.
- Stage all and unstage all work, also on a repository with no commits.
- Commit with staged files commits only them; with nothing staged it asks before staging all.
- The plugin suite, the editor type checks and the quality gate pass; git operations are tested against a fake Exec.

### Plan

- S1: the status model keeps staged, unstaged and conflicted entries apart with per-side line counts, and ops stage, unstage, stage all and unstage all with VS Code's recipes | files: plugins/editor/src/list/status.ts, plugins/editor/src/list/ops.ts, plugins/editor/tests/list/status.test.ts, plugins/editor/tests/list/ops.test.ts | after: none
- S2: the Changes list shows Merge, Staged Changes and Changes sections with per-file + and − and stage all / unstage all | files: plugins/editor/src/list/main.ts, plugins/editor/src/list/ops.ts, plugins/editor/README.md | after: S1
- S3: Commit commits the index and asks "Stage all and commit?" when nothing is staged | files: plugins/editor/src/list/status.ts, plugins/editor/src/list/ops.ts, plugins/editor/src/list/main.ts, plugins/editor/src/list/confirm.ts | after: S2
