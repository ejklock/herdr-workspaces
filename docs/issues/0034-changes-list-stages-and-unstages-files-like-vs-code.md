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
- "Stage all changes" stages the "Changes" entries only (by path, through the chunked add), never a conflict, as VS Code's stage all leaves the merge group alone; `add -A -- .` is not used while conflicts exist. The header counts distinct files. A row's stage or unstage button also shows on the selected row, and Space toggles it from the keyboard (stage in "Changes", unstage in "Staged Changes", nothing on a conflict). Session judgment, 2026-11-29. Not taken: staging conflicts with stage all; hover-only buttons.
- "Unstage all" unstages the "Staged Changes" paths (`reset -q -- <paths>`), never a bare `git reset -q`, which on real git ended a merge in progress (cleared `UU` entries, removed MERGE_HEAD, untracked merge-added files); a path-limited reset keeps the merge. "Stage all" falls back to `add -A -- .` when the list was cut at 1,000 entries and no conflict exists, and otherwise stages the listed paths with a note that more files exist. "No uncommitted changes" shows only when all three sections are empty; an empty "Changes" under other sections reads "No unstaged changes". Session judgment, 2026-11-29, from review findings. Not taken: a bare `reset -q`; leaving unlisted files unstaged without a note.
- Whether a conflict exists is read from every status entry, not only the 1,000 listed, so "Stage all" uses `add -A -- .` only when no file is conflicted anywhere; review reproduced a merge whose conflict sat past entry 1,000 and was marked resolved with its markers. Owner, 2026-11-29. Not taken: never using `add -A -- .` (stage the listed files with a note); merging with the hole.
- Commit with staged files runs `git commit -m <message>` on the index alone. With nothing staged and changes present, a dialog asks "Stage all and commit?" with Stage all and commit, Always (remembered in a shared key, then later commits stage all without asking) and Cancel; staging all follows the stage-all rule (never a conflict). With nothing to commit the note says "No changes to commit"; git's refusal (unmerged files) shows in the note; a resolved merge commits as a merge. Session judgment, 2026-11-29, within the owner's choice of VS Code's ask. Not taken: VS Code's separate Never (Cancel covers it).
- While a merge, cherry-pick or revert is in progress (the `progress` the view already reads), Commit goes to git even with no listed change, so a merge resolved to "ours" (status and diffs empty, MERGE_HEAD present) commits as a merge, as it did before; review reproduced the regression on real git. Confirming the ask dialog decides again from the current lists, so lists emptied meanwhile give "No changes to commit". Session judgment, 2026-11-29. Not taken: a new merge-in-progress field (the progress read already carries it).

### Acceptance

- A modified file can be staged with + and moves to "Staged Changes"; − moves it back; a file changed in both shows in both sections.
- Stage all and unstage all work, also on a repository with no commits.
- Commit with staged files commits only them; with nothing staged it asks before staging all.
- The plugin suite, the editor type checks and the quality gate pass; git operations are tested against a fake Exec.

### Plan

- S1: the status model keeps staged, unstaged and conflicted entries apart with per-side line counts, and ops stage, unstage, stage all and unstage all with VS Code's recipes | files: plugins/editor/src/list/status.ts, plugins/editor/src/list/ops.ts, plugins/editor/tests/list/status.test.ts, plugins/editor/tests/list/ops.test.ts | after: none
- S2: the Changes list shows Merge, Staged Changes and Changes sections with per-file + and − and stage all / unstage all | files: plugins/editor/src/list/main.ts, plugins/editor/src/list/ops.ts, plugins/editor/README.md | after: S1
- S3: Commit commits the index and asks "Stage all and commit?" when nothing is staged | files: plugins/editor/src/list/status.ts, plugins/editor/src/list/ops.ts, plugins/editor/src/list/main.ts, plugins/editor/src/list/confirm.ts | after: S2
