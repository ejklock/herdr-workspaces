---
type: Issue
title: The browser pane becomes a program
description: The browser pane becomes one program fed by the browser session as a keyed source.
status: open
timestamp: 2026-12-20T20:30:48Z
---

## 0056. The browser pane becomes a program

The browser pane becomes one program fed by the browser session. Implements [ADR 0012](../adr/0012-views-are-programs-with-a-pure-update-run-by-one-loop-per-mod.md).

### Scope

- One program, `browser-pane`: its model is the phase, the address, focus, visibility and drawn size; `BrowserController` becomes a keyed source and is not rewritten.
- The pane's four timers become declared subscriptions and keyed one-shot waits (the resize).
- Pointer and key messages leave the model unchanged, so they redraw nothing.
- The Herdr bindings now inside `pane/main.ts` (the frames port, the reap and leftover ports) move to `adapters/`.
- The plugin imports the look and the shared kernel from `src/core/`; the import-rule test is retired for the cruiser's rules.
- Kept: `claims.ts`, `input-map.ts`, `kernel/{cdp,process,input}.ts`, every browser behavior.

### Decision

- 2026-12-20 (session, cheap) one slice: the pane is one view of 512 lines over a controller that stays as it is. Not taken: a separate slice to switch the core imports (it would touch the same file twice).

### Acceptance

- A1: The pane behaves as before; `tests/pane` and `tests/kernel` pass and the mod opens from a scratch app home.
- A2: The program's `update` has table tests for the claim, the stamp, the resize wait and the address bar.
- A3: A pointer move over the page causes no redraw (a test against the scripted host).
- A4: The cruiser's baseline has no entry under `src/plugins/browser`.

### Plan

Approach: one slice; there is no browser harness, so the proof is the plugin's tests and a scratch app home, and that limit is stated here.

- S1: wave W9, after issue 0051 S3 and issue 0053 S2 and S3. The browser pane is a program fed by the browser session, importing the look and the shared kernel from the core (A1, A2, A3, A4). Proof: the plugin's tests and typecheck. | files: src/plugins/browser/src/ui/**, src/plugins/browser/src/adapters/**, src/plugins/browser/src/mods/**, src/plugins/browser/src/pane/main.ts, the importers of src/plugins/browser/src/kernel/exec.ts, src/plugins/browser/tests/** | after: none
