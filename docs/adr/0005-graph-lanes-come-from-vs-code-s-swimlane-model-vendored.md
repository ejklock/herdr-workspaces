---
type: ADR
title: Graph lanes come from VS Code's swimlane model, vendored
description: The Changes view's graph lanes come from VS Code's MIT swimlane computation, vendored at a pinned commit with its license and tests, drawn with divs.
owner: Evaldo Klock
status: Accepted
timestamp: 2026-11-29T04:16:43Z
---

# 0005. Graph lanes come from VS Code's swimlane model, vendored

## Context

On 2026-11-29 the owner rejected a commit-graph lane algorithm written from scratch for the Changes view's Graph section ([issue 0024](../issues/0024-changes-view-gains-gitlens-style-branches-worktrees-graph-and-reset.md), slice S6) and asked to reuse a package or an existing algorithm. The candidates compared on 2026-11-29: VS Code's `toISCMHistoryItemViewModelArray` in `src/vs/workbench/contrib/scm/browser/scmHistory.ts` (MIT; a pure function from commits with parent ids to per-row input and output swimlanes, drawn separately in SVG; used by VS Code's own graph, with a test suite); parsing `git log --graph`'s character columns; the lane layout inside `src/core/` of `LeeSanderson/herdr-app-git-workbench` (MIT, a young Herdr mod with no releases); and the npm `git-network-graph` (MIT, CommonJS, depends on isomorphic-git, no documented layout-only API).

A mod loads ES modules from its own folder only, and VS Code's file is not published as a package, so the code has to be copied in.

## Decision

We will vendor VS Code's swimlane computation from `microsoft/vscode` at commit 6686e279329e26fbc7e7cf03d6394a89e9e7ad21 into `plugins/editor/src/vendor/`, with its MIT license and a header naming the source path and commit. Only the lane computation comes over; VS Code's own helpers it uses (`deepClone`, `localize`, the color registry, the incoming and outgoing rows) are replaced by a small adapter or dropped. Its test cases are ported to the plugin's tests. The Changes view draws the rows with divs from each row's input and output swimlanes, with right angles instead of VS Code's SVG curves.

Rejected:
- A lane algorithm of our own: the owner's correction of 2026-11-29.
- `git log --graph` columns: parsing art characters, and git's layout rather than the GitLens-like one the owner chose.
- herdr-app-git-workbench's layout: young, not published as a module, no releases.
- `git-network-graph`: CommonJS with a heavy dependency and no layout-only API.

## Consequences

**Easier / gained:**
- The lane layout VS Code ships, with its edge cases already covered by its tests.

**Harder / accepted trade-offs:**
- A copied third-party file and its MIT notice are ours to carry; an upstream fix comes over only by a deliberate re-vendor at a new commit.
- The adapter is our code at the seam; the ported tests guard that the vendored part behaves as upstream.

**Follow-ups:**
- None.

## Verification

**Implementation impact:** `plugins/editor/src/vendor/` (the vendored file and its license), `plugins/editor/src/list/graph.ts` (the adapter and the git log parsing), `plugins/editor/tests/list/`.

**Verification criteria:**
- The vendored file's header names `microsoft/vscode`, the source path and commit 6686e279329e26fbc7e7cf03d6394a89e9e7ad21, and the MIT license text sits beside it.
- VS Code's swimlane test cases, ported, pass against the vendored code through the adapter.
