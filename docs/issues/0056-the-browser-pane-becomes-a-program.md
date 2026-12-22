---
type: Issue
title: The browser pane becomes a program
description: The browser pane becomes one program fed by the browser session as a keyed source.
status: closed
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
- 2026-12-21 (session, cheap, from the review of 9dc3177) accepted differences of the program: a copy keeps its claim when another copy's write dropped its entry, and writes it back; a copy without a pane settles its claim on the 500 ms reading instead of at the next render; closing cancels a copy sweep still running, which the next copy's sweep covers. The import-rule test is not retired whole: like the editor's, it keeps the rules the cruiser does not cover (`pane/` and `kernel/` import no host or kit module, the kernel imports only kernel siblings and `@herdr-ade/kernel`, a role imports no `node:` module, a mod entry re-exports nothing from `herdr`).

### Acceptance

- A1: The pane behaves as before; `tests/pane` and `tests/kernel` pass and the mod opens from a scratch app home.
- A2: The program's `update` has table tests for the claim, the stamp, the resize wait and the address bar.
- A3: A pointer move over the page causes no redraw (a test against the scripted host).
- A4: The cruiser's baseline has no entry under `src/plugins/browser`.

### Plan

Approach: one slice; there is no browser harness, so the proof is the plugin's tests and a scratch app home, and that limit is stated here.

- S1 (done, 9dc3177): wave W9, after issue 0051 S3 and issue 0053 S2 and S3. The browser pane is a program fed by the browser session, importing the look and the shared kernel from the core (A1, A2, A3, A4). Proof: the plugin's tests and typecheck. | files: src/plugins/browser/src/ui/**, src/plugins/browser/src/adapters/**, src/plugins/browser/src/mods/**, src/plugins/browser/src/pane/main.ts, the importers of src/plugins/browser/src/kernel/exec.ts, src/plugins/browser/tests/** | after: none
- S2 (done, 1169998): the review follow-ups of 9dc3177: an import-rule test for the rules the cruiser does not cover in the browser (`pane/` and `kernel/` import no `herdr`, kit, `websocket`, `fs/promises`, `buffer` or `node:` module except where the kernel's process code needs one, named; the kernel imports only kernel siblings and `@herdr-ade/kernel`; a role imports no `node:` module; a mod entry re-exports nothing from `herdr`), each planted case refused; the loop's warning goes to a browser log through the kernel's `LogWriter` instead of being dropped; README lines 9 and 16 say the claim settles on the 500 ms reading and the stamp is checked every second and written every 5 s; the brief's kernel test commands drop `--test-timeout=10000` (the watchdog tests need longer). Proof: the plugin's tests and typecheck, `npm run arch`. | files: src/plugins/browser/tests/**, src/plugins/browser/src/adapters/loop-options.ts, src/plugins/browser/src/roles/**, src/plugins/browser/README.md, README.md | after: S1
- S3 (done, 0cbdd6d): the review follow-ups of 1169998: a mounted-pane test drives a command that reaches the host during a render and finds one `browser:` line in `<app home>/logs/browser.log` through the stub's files map, so the wiring in `roles/browser.ts` (Herdr's three calls, the view's sleep, `warn`) is proved; the import test's header says its kernel and entry allowlists also refuse what the cruiser refuses (Herdr and the kit in the kernel, relative cross-folder imports); the root README names `browser.log` as a sentence of the log bullet beside `editor.log` instead of its own bullet under the workspaces mod. Proof: the plugin's tests and typecheck. | files: src/plugins/browser/tests/**, README.md | after: S2
