---
type: Issue
title: Changes view gains GitLens-style branches, worktrees, graph and reset
description: Adds GitLens-style branches, stashes, worktrees, a commit graph and reset modes to the Changes view of the git plugin.
status: closed
timestamp: 2026-11-28T23:48:22Z
---

## 0024. Changes view gains GitLens-style branches, worktrees, graph and reset

## What / Why

On 2026-11-28 the owner asked for a git view close to VS Code's GitLens, in the git plugin (the Changes view, `my-changes`), not in the `workspaces` mod: branches (list, switch, create), stashes, worktrees, a commit graph, and the reset modes GitLens offers. The owner's reference is a screenshot of VS Code's Changes view with GitLens: a commit box, the changed files, then folded sections "Branches", "Stashes", "Worktrees" and "Graph".

### Scope

- Under the Changes list in `editor-changes`: a header row with the current branch, ahead/behind, and fetch, pull and push buttons; folding sections Branches, Stashes, Worktrees and Graph.
- Branches: local branches grouped by `/` prefix and remote branches; the current one marked; ahead/behind against its upstream; a click switches (blocked when the tree is dirty); "+" creates a branch from HEAD and switches to it; right-click Delete with confirmation.
- Stashes: list; apply, pop; drop with confirmation; "+" stashes the current changes with a message.
- Worktrees: list; a click opens a new space in its folder; "+" creates one for a branch; remove with confirmation.
- Graph: the last 200 commits with lanes, refs as labels and "Load more"; right-click "Reset to here" soft, mixed or hard (hard confirms).
- Out: rebase, cherry-pick, tags, blame, file history, remote management.

### Decision

- Lives in the git plugin, not in the `workspaces` mod. Owner, 2026-11-28.
- Sections under the Changes list, in the `editor-changes` view, as in the owner's VS Code screenshot. Owner, 2026-11-28. Not taken: a new Git view in the sidebar stack; the graph as a work-area pane with the lists in the sidebar.
- The issue covers Branches, Graph, Worktrees and Stashes, plus fetch, pull and push. Owner, 2026-11-28. Not taken: sync in its own issue.
- A destructive action (reset --hard, branch delete, worktree remove, stash drop) opens a confirmation dialog that says what is lost. Owner, 2026-11-28. Not taken: no confirmation; no destructive action in the first version.
- Switching branch with uncommitted changes is blocked with a message naming what is pending and suggesting commit or stash. Owner, 2026-11-28. Not taken: an automatic stash offer; letting git decide.
- The graph draws lanes with divs: one column per branch line, 2px vertical bars, a dot per commit and right-angle connectors at forks and merges, from a pure, tested lane-assignment function (gpui-kit has no canvas or paths). Owner, 2026-11-28. Not taken: `git log --graph` characters; no lines.
- Reset lives on a commit's right-click menu in the graph: "Reset to here" soft, mixed or hard; only hard confirms. Owner, 2026-11-28. Not taken: only an "Undo last commit" button; both.
- Opening a worktree makes a new space in its folder (`space.new { folder }`). Owner, 2026-11-28. Not taken: a terminal tab; a menu with both.
- Pull merges: `git pull --no-rebase`, so a diverged branch gets a merge commit and a conflict leaves the repository mid-merge, listed in Changes. Owner, 2026-11-28. Not taken: `--ff-only`; `--rebase`.
- Push of a branch with no upstream asks "Publish to origin/<branch>?" and runs `git push -u origin <branch>` on yes. A recorded upstream, even a gone one, runs `git push`. Owner, 2026-11-28; the gone case by session judgment, 2026-11-29, after the review showed `git push` recreates a same-named remote branch. Not taken: pushing with -u at once; showing git's error; treating a gone upstream as none.
- Every git call runs on the panel's machine with `GIT_TERMINAL_PROMPT=0`, so a call that would ask for credentials fails with git's error in a toast instead of hanging. Writes also run under `LC_ALL=C`, so git's refusals match in any locale. Session judgment, 2026-11-28.
- Herdr has no built-in confirm, so `editor-changes` gets its own dialog role. A dialog records the confirmed action in a shared key and closes, and the Changes view runs it, because Herdr cancels a closed overlay's tasks (the same pattern as issues 0023 and 0027). Session judgment, 2026-11-28.
- Sections fold, and the folded state persists in a shared key. The graph loads the last 200 commits, with "Load more". Session judgment, 2026-11-28.
- Worktrees: a click on a worktree shows the space already open in its folder on that machine (`space.select`), else makes one (`space.new { folder, machine }`), so a second click never duplicates a space. "+" opens Herdr's shipped `worktree` dialog with the focused space and `action: "new"`, as the space menu's "New worktree" does, so both entries create worktrees the same way. Remove uses this view's confirm dialog with `git worktree remove`, and a second dialog naming the changed files before `--force`. Session judgment, 2026-11-29. Not taken: a worktree path convention of our own.
- Slices ship in the Plan's order, one commit each. Session judgment, 2026-11-28.
- Stashes: each row has hover buttons Apply, Pop and Drop (with tooltips); Drop confirms with the stash's message and its changed-file count. Every action names the stash by its commit sha read with the list and checks, before pop or drop, that `stash@{n}` still points to that sha, so a list that changed since the read never applies or deletes another stash. "+" stashes with a message and `--include-untracked`, so it takes every pending change, as the blocked-switch note suggests. Session judgment, 2026-11-29. Not taken: a click that applies; stashing tracked files only.
- A stash Apply or Pop that git refuses with "conflicts in index" opens a second dialog, "Apply without restoring the staged state?", and on confirm runs the same command without `--index`. Owner, 2026-11-29. Not taken: never using `--index`; leaving it to the terminal.
- Graph: it reads `git log --branches --remotes --tags HEAD --topo-order` (branches, remotes, tags and a detached HEAD, as GitLens's "Auto"; an explicit list, so stash, notes, prefetch and filter-branch refs never show as stray rows; review of 2026-11-29 found `--all` walking `refs/notes`), 200 commits per page with "Load more" (`--skip`), only while the section is open, so a folded graph costs no git call. Lanes come from VS Code's swimlane computation, vendored per [ADR 0005](../adr/0005-graph-lanes-come-from-vs-code-s-swimlane-model-vendored.md) after the owner rejected an algorithm of our own (2026-11-29), run over the whole loaded list. Rows show the dot, the subject, ref labels (HEAD, branches, tags) and the author dimmed. Reset is its own slice. Session judgment, 2026-11-29.
- Hard reset loses nothing: after the HEAD-moved check it runs `git stash push --include-untracked -m "before reset to <short sha>"` and then `git reset --hard <sha>`, so changed and untracked files (those git would overwrite included) are kept in a stash, which the Stashes section can pop away from the target (untracked files at paths the target tracks do not restore at the target itself; the stash stays). Ignored files are not saved, and during a merge with conflicts the stash fails, so hard reset is refused there. The dialog names the commits that leave the branch and says the changes are saved in that stash. Owner, 2026-11-29, after two reviews reproduced untracked work lost under a dialog that listed losses (exact paths miss a file under a tracked-file path, a file at a tracked-directory path, and ignored files; git gives no full list). Not taken: extending our own collision list; a generic warning; dropping hard reset.

### Acceptance

- Each section lists what `git` reports for the panel's repository and refreshes when the folder changes, as the Changes list does.
- Each action runs the git command its slice names, on the panel's machine, and shows git's error in a toast when it fails.
- Every destructive action opens a confirmation dialog naming what is lost, and nothing runs on cancel.
- A branch switch with a dirty tree runs nothing and names the pending files.
- The pure parsers, argument builders and the lane assignment have node tests; the plugin suite, the root suite and the quality gate pass; typecheck and build pass on macOS before the pull request.

### Plan

- S1: the Changes view shows a folding Branches section that lists, switches and creates branches, with the current branch and ahead/behind in a header row | files: plugins/editor/src/list/main.ts, plugins/editor/src/list/branches.ts (new), plugins/editor/tests/list/branches.test.ts (new), plugins/editor/README.md | after: none
- S2: a confirmation dialog in editor-changes, used first by branch delete | files: plugins/editor/src/list/main.ts, plugins/editor/src/list/confirm.ts (new), tests | after: S1
- S3: fetch, pull (merge) and push, with the publish dialog for a branch with no upstream | files: plugins/editor/src/list/main.ts, plugins/editor/src/list/sync.ts (new), tests | after: S2
- S4: Worktrees section | files: plugins/editor/src/list/main.ts, plugins/editor/src/list/worktrees.ts (new), tests | after: S3
- S5: Stashes section | files: plugins/editor/src/list/main.ts, plugins/editor/src/list/stashes.ts (new), tests | after: S4
- S6: Graph section with lanes and Load more | files: plugins/editor/src/list/main.ts, plugins/editor/src/list/graph.ts (new), tests | after: S5
- S7: Reset to a commit from the graph (soft, mixed, hard with confirmation) | files: plugins/editor/src/list/main.ts, plugins/editor/src/list/graph.ts, plugins/editor/src/list/confirm.ts, tests | after: S6

### Outcome

Shipped in #21 (merge 977dee7), seven slices: branch row and Branches (e84e43a, c4a8426), confirmation dialog and branch delete (c063970), fetch/pull/push (b0b5efa), Worktrees (37698ad), Stashes (e93e8dc), Graph with VS Code's vendored swimlanes per ADR 0005 (4854ed8), and reset with a safety stash before hard (000171b). Proved by `node --test` in plugins/editor (845 pass, also under an empty HOME, with real-git cases), the quality gate and TypeScript 6.0.3 over all tsconfigs. Not verified: the sections on screen and the project's TypeScript 7 build.
