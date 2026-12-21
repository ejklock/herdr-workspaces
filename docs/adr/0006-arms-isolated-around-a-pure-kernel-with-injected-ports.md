---
type: ADR
title: Arms isolated around a pure kernel with injected ports
description: Organizes the code as a pure kernel and four arms (workspaces, editor, version control, browser) in this repository, with ports injected as functions, no Effect and no repository split.
owner: Evaldo Klock
status: Accepted
timestamp: 2026-11-29T15:16:30Z
---

# 0006. Arms isolated around a pure kernel with injected ports

## Context

On 2026-11-29 the owner stated that the project is growing arms — workspaces, editor, version control (the Changes list, the diff pane and the graph) and a browser (issue 0030) — and that each must be well isolated and modular with ports and adapters, robust, low in RAM and fast, using the right data structures, algorithms and maintained packages instead of reinventing them. The owner asked whether to split the repository, adopt Effect 4.0 and Effect UI, and apply ports and adapters.

An advisor review the same day found, in the working tree:
- Three near-copies of one process-runner signature: `Loader` (`plugins/editor/src/changes/rows.ts`), `Host` (`plugins/editor/src/editor/document.ts`) and `Exec` (`plugins/editor/src/list/target.ts`).
- `plugins/editor/src/list/main.ts` mixing rendering, git through `exec`, shared state and overlays, so the guards of the destructive flows (reset, stash drop, branch delete, worktree remove) have no test.
- Mods load ES modules only from their own folder (ADR 0002) and the plugin builds with `tsc` alone (ADR 0004); the typings declare no global `setTimeout`.
- Effect 4.0 is stable (4.0.0 on 2026-10-01, registry.npmjs.org/effect); Effect UI is "experimental and not yet on npm" with DOM, terminal and React Native hosts and no GPUI host (github.com/Effect-TS/ui).

## Decision

- The code is organized as a kernel and four arms, in this repository: kernel (`plugins/editor/src/kernel/`), workspaces (`plugins/workspaces`), editor (mods `editor`, `editor-files`), version control (mods `editor-changes`, `editor-diff`) and browser (`src/browser/`, an adapter over the third-party `browser-panel`).
- The kernel holds only types and pure functions with no `herdr` import: `Exec`, `ExecResult`, `Machine`, the git runner `gitAt`, the shared-key registry and their schemas. `tsc` emits it into each mod folder that uses it, as `src/plugins/editor/src/vendor` is today, so ADR 0002 holds.
- Arms import the kernel and never each other. Arm-to-arm traffic is a shared key whose schema lives in the kernel, or a Herdr command such as `tab.new`. Inside an arm only view files import `herdr`; a Node test enforces the import rules.
- Ports are functions or plain objects injected into pure code: `Exec`, `Git`, `Highlighter`, `Host`, `DiagramRenderer` and `PagePreview`. The Herdr view API, `shared`/`setShared`, `watchFolder` and timers are not wrapped: there is one host and its typings are regenerated each release.
- `plugins/workspaces` is built like the other plugins, with no rule that keeps it plain JavaScript; it shares contracts with the editor plugin by duplicated constants that a Node test compares.
- A third-party package is used when it is ES modules with relative imports and is copied into the mod folder by a script with its license, as highlight.js is; a CommonJS package or one that cannot route through `exec` and remote machines is not.
- Not taken: three repositories (a shared kernel would need a published package versioned across them; reverses ADR 0003); Effect 4.0 everywhere with Effect UI (one runtime copy per mod folder, a bundler, a timer bridge, and no GPUI host); interfaces for every host API (mirror `herdr.d.ts` and drift each release).

## Consequences

- The migration runs in slices, each shippable alone, after issue 0029 lands: the kernel `Exec` and `gitAt` with fake-git tests of the destructive guards; a split of the Changes view into sections, dialogs and router; the version control resource budget (refs fingerprint, coalesced watch events, a virtualized graph, the quadratic branch grouping, a memoized word diff, a bounded syntax cache); kernel contracts in each mod with the import-rule test; issue 0030 behind `DiagramRenderer` and `PagePreview`.
- One plugin per arm or a bundler stay later options; each would need its own ADR (superseding ADR 0003 or changing ADR 0004).
- Effect can be revisited if a cancellation or retry failure appears that async/await cannot express, or if Effect UI ships a GPUI host.

## Verification

- The import-rule test fails when an arm imports another arm or a non-view file imports `herdr`.
- `plugins/editor/src/kernel/` exists and has no `herdr` import (`grep -rn '"herdr"' plugins/editor/src/kernel` prints nothing).
- The destructive git flows have tests that run against a fake `Exec`.