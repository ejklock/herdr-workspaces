---
type: Issue
title: A shared view loop, the look and the shared kernel
description: The loop that runs every view as a program, the tokens and the shared contracts become core packages, after two probes of the host.
status: open
timestamp: 2026-12-20T20:30:48Z
---

## 0053. A shared view loop, the look and the shared kernel

One loop runs every view as a program, and the tokens and the shared contracts get one home. Implements [ADR 0012](../adr/0012-views-are-programs-with-a-pure-update-run-by-one-loop-per-mod.md).

### Scope

- `src/core/view-program`: the contract (`Program`, `Cmd`, `Sub`, `ViewCtx`), `mount`, and a `testing` entry with a driver for `update`, a recording stand-in for the kit and a scripted host.
- `src/core/look`: every token that exists today, gathered: the motion policies and the palette of `plugins/agents/src/look/`, the editor's and the browser's theme colors, the sidebar's type scale, orb, status looks and loops.
- `src/core/kernel`: the `Exec` contract, the rule that names this computer's machines, and the names and parsers of the shared keys more than one plugin reads.
- Two probe mods in the Docker harness, before the loop is written.
- Not included: any plugin's switch to these packages; each plugin does that in its own first slice.

### Decision

- 2026-12-20 (session, cheap) the packages arrive as new files only; the copies in the plugins stay until each plugin's own slice removes them. Not taken: one slice that edits all four plugins.
- 2026-12-20 (session, cheap) a view test maps `gpui-kit` and `gpui-base` to the stand-in through a resolve hook registered by the `testing` entry. Not taken: an alias in every package's `imports`.
- 2026-12-21 (owner: "vale proibirmos lançar processos pesados dos render de tela?", then "ok") no host call starts during a render: besides the cruiser rules that keep `herdr` and adapters out of views and updates, the loop marks its render phase, and a command that reaches an adapter while the mark is set fails the test under the scripted host and, in a mod, is deferred to after the render with a logged warning. Not taken: the static rules alone (legacy code outside the layers would not be covered until its own slice, and an indirect call would not show).
- Not yet specified: the loop's size budget per bundle, set once the first measurement exists.

### Acceptance

- A1: The probes' logs answer, in the Docker Herdr: whether a promise resolved in `render` resumes a task right after it, which phases accept `set_props`, and which readings re-render the root.
- A2: The same sidebar-sized view is measured on a plain loop and on an Effect loop: bytes of each bundle and time to first draw.
- A3: The loop's tests pass against the scripted host: ordered messages, one redraw per drained queue, no redraw for an unchanged model, subscriptions started and stopped by key, commands run after the render, everything released at close.
- A4: The look and the shared kernel import nothing of ours, and the loop imports neither (the cruiser rules `look-is-a-leaf`, `kernel-package-depends-on-nothing`, `loop-knows-no-look-and-no-kernel`).

### Plan

Approach: measure the host first, then build the loop on the answers; the two data packages are written beside it.

- S1: wave W3. Two probe mods answer what the loop is built on: the three host behaviors, and the cost of Effect as the engine (A1, A2). Proof: both logs from the Docker Herdr, read by the session before wave W4. | files: test/agents/loop-probe/**, test/agents/loop-proof.sh, test/agents/engine-probe/**, test/agents/engine-proof.sh | after: none
- S2: wave W4, after issue 0051 S2. The loop: the contract, `mount` and `testing` (A3). Proof: the package's tests and typecheck. | files: src/core/view-program/src/**, src/core/view-program/tests/** | after: S1
- S3: wave W4, after issue 0051 S2. The look and the shared kernel hold every token and shared contract that exists today (A4). Proof: both packages' tests and typecheck. | files: src/core/look/src/**, src/core/look/tests/**, src/core/kernel/src/**, src/core/kernel/tests/** | after: none
