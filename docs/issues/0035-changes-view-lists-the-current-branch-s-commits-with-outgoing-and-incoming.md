---
type: Issue
title: Changes view lists the current branch's commits with outgoing and incoming
description: Adds a Commits section after Branches listing the current branch's history with Outgoing and Incoming groups like GitLens, each commit opening the existing commit menu.
status: in-progress
timestamp: 2026-11-30T01:04:42Z
---

## 0035. Changes view lists the current branch's commits with outgoing and incoming

## What / Why

On 2026-11-29 the owner asked for a section in the Changes view listing the current branch's commits, like GitLens's Commits view. The existing Graph section (`plugins/editor/src/list/graph.ts › graphArgs`) draws the history of every branch, remote and tag with lanes (`git log --branches --remotes --tags HEAD --topo-order`), so there is no plain list of the current branch's commits and nothing shows which commits are not yet pushed or pulled. Branches already carry `upstream`, `ahead` and `behind` (`src/list/branches.ts`, `BRANCH_ARGS`).

### Scope

- A "Commits" section in the lower accordion, after Branches: "Outgoing" (commits on the branch not on its upstream), "Incoming" (commits on the upstream not on the branch), then the branch's history, paged.
- Each commit row shows its subject, short SHA, author and age, and its right-click opens the existing commit menu.

### Decision

- The section shows the current branch's history with "Outgoing" and "Incoming" groups at the top, as GitLens does. Owner, 2026-11-29. Not taken: only `main..HEAD`; a plain `git log HEAD`.
- A commit row's right-click opens the existing commit menu (Copy SHA, Check out, Create branch here, Cherry-pick, Revert, resets); a commit's changed files come later. Owner, 2026-11-29. Not taken: expanding a commit to its files now.
- The section sits after Branches: Branches, Commits, Stashes, Worktrees, Graph. Owner, 2026-11-29. Not taken: before Graph.
- The section reads git only while open, with up to three logs per refresh: `@{upstream}..HEAD` (Outgoing), `HEAD..@{upstream}` (Incoming), and `HEAD` for the history, 50 commits a page with "Load more"; it starts open; Outgoing and Incoming are folding subgroups shown only with an upstream and commits in them. Session judgment, 2026-11-29. Not taken: starting folded like the Graph; one combined log.
- Outgoing and Incoming start open, list at most 50 commits each, and their headers count from the branch's `ahead` and `behind`; Outgoing is read only when `ahead` > 0, Incoming only when `behind` > 0, and neither while the upstream is gone. Session judgment, 2026-11-29, from review findings (subgroups started folded; a far-behind upstream read every commit each refresh; a gone upstream failed two logs each refresh). Not taken: folded subgroups; unbounded groups.

### Acceptance

- With an upstream, the section lists Outgoing and Incoming commits above the history; without an upstream it lists only the history; a detached HEAD lists the history of HEAD.
- A commit's right-click opens the commit menu and its actions work as in the Graph.
- The section reads git only while it is open; the plugin suite, the editor type checks and the quality gate pass.

### Plan

- S1: the Commits section with Outgoing, Incoming and the paged history, each row opening the commit menu | files: plugins/editor/src/list/commits.ts, plugins/editor/src/list/ops.ts, plugins/editor/src/list/main.ts, plugins/editor/tests/list/commits.test.ts, plugins/editor/tests/list/ops.test.ts, plugins/editor/README.md | after: none
