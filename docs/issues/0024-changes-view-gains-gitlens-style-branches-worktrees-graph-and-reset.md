---
type: Issue
title: Changes view gains GitLens-style branches, worktrees, graph and reset
description: Adds GitLens-style branches, stashes, worktrees, a commit graph and reset modes to the Changes view of the git plugin.
status: open
timestamp: 2026-11-28T23:48:22Z
---

## 0024. Changes view gains GitLens-style branches, worktrees, graph and reset

## What / Why

On 2026-11-28 the owner asked for a git view close to VS Code's GitLens, in the git plugin (the Changes view, `my-changes`), not in the `workspaces` mod: branches (list, switch, create), stashes, worktrees, a commit graph, and the reset modes GitLens offers. The owner's reference is a screenshot of VS Code's Changes view with GitLens: a commit box, the changed files, then folded sections "Branches", "Stashes", "Worktrees" and "Graph".

### Scope

To be framed with the owner before planning: which sections ship first, which git commands each action runs, and how a destructive action (reset, branch delete, worktree remove) is confirmed.

### Decision

- Lives in the git plugin, not in the `workspaces` mod. Owner, 2026-11-28.

### Acceptance

To be written when the scope is framed.

### Plan

To be written when the scope is framed.
