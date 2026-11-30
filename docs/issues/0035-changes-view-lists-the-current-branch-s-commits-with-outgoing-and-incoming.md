---
type: Issue
title: Changes view lists the current branch's commits with outgoing and incoming
description: Adds a Commits section after Branches listing the current branch's history with Outgoing and Incoming groups like GitLens, each commit opening the existing commit menu.
status: open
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

### Acceptance

- With an upstream, the section lists Outgoing and Incoming commits above the history; without an upstream it lists only the history; a detached HEAD lists the history of HEAD.
- A commit's right-click opens the commit menu and its actions work as in the Graph.
- The section reads git only while it is open; the plugin suite, the editor type checks and the quality gate pass.
