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
- 2026-12-20 (session, cheap) a view test maps `gpui-kit` and `gpui-base` to the stand-in through a resolve hook registered by the `testing` entry with `node:module` `registerHooks` (in-thread and synchronous; `register` prints DEP0205 on Node 26). Not taken: an alias in every package's `imports`.
- 2026-12-21 (owner: "vale proibirmos lançar processos pesados dos render de tela?", then "ok") no host call starts during a render: besides the cruiser rules that keep `herdr` and adapters out of views and updates, the loop marks its render phase, and a command that reaches an adapter while the mark is set fails the test under the scripted host and, in a mod, is deferred to after the render with a logged warning. Not taken: the static rules alone (legacy code outside the layers would not be covered until its own slice, and an indirect call would not show).
- 2026-12-21 (session, cheap, from the S1 `engine` run, `a358b86`) the loop is the plain loop, not Effect: the plain bundle is 7627 bytes (3016 gzipped) against 288061 (67978 gzipped) for Effect, and the medians to first layout are 35 ms and 33 ms, so Effect buys no time for about 280 KB. The single `engine` run is accepted without a fifth, gate-form run (owner directive: no heavy runs inside the migration).
- 2026-12-21 (session, cheap, from the S1 `loops` run) the loop updates retained children only from `init`, events and tasks: `set_props` is refused in `render` and accepted in every other phase the probe tried. Commands run after the render through `cx.timer.after(0, …)`, where a resolved promise resumed in 0.03 ms; a promise resolved in `render` resumed only 5 to 11 ms later. The loop never uses `setTimeout`, which the shell does not have.
- 2026-12-21 (session, cheap, from the S1 `loops` run) the loop does not count on one notify giving one render: in 0 to 2 of 5 pulsed trials a notify drew nothing within 2 s. The loop keeps a dirty mark that `render` clears, and while the mark stays set a `cx.timer.after` watchdog notifies again. Not taken: one render per notify.
- 2026-12-21 (session, cheap, from the S1 `loops` run) each host reading is its own subscription: `focused()` re-renders on focus only, `panes()` on agent state, pane rename and focus, `terminals()` on agent state, terminal label, new terminal and space rename, `agents()` and `spaces()` on agent state and space rename. A `setShared` write re-renders every mod whatever the key, so the loop compares the shared value it read with the last one before it sends a message.
- 2026-12-21 (session, cheap, from the S3 hand-back) the kernel holds only the shared keys that two or more plugins read (today `chat.panes`). Keys read by several mods of one plugin (`editor.claims`, `editor-diff.targets`, `editor.unsaved`, `chat.pane-buttons`, `usage.want`, `usage.byTerminal`) move into that plugin's own shared module in its own slice. Not taken: every shared key in the kernel.
- 2026-12-21 (session, cheap, from the loop's review) a command answer that `update` throws on is a program defect, not a failed command: the adapter alone runs inside the command's error handling, and a throwing `update` never leaves messages stuck in the queue. The watchdog backs off, doubling up to 2 s, and after three notifies with no render the pending commands run anyway, since they wait only to stay out of a render and a hidden copy may never draw. The scripted host refuses in a render what Herdr refuses there (`notify`, `new`, `set_props`, `spawn`). Whether Herdr accepts `cx.timer.after` during a render, and whether a copy in a hidden tab draws on notify, is asked of the Docker Herdr (S1b) before the loop relies on either. Not taken: an unbounded watchdog; trusting the typings for the render-phase calls.
- 2026-12-21 (session, cheap, from the S1b run, `3af0d3f`) Herdr accepts `cx.timer.after` and `cx.spawn` during a render: a timer callback runs later in a task, while a spawned task's first part runs at once inside the render. So the loop may arm its flush timer at the end of a render, and the scripted host accepts `timer.after` there; it never spawns in a render, and the scripted host runs a spawn's first part in the render phase, refusing host calls there as Herdr's render does. A copy in a hidden tab keeps its timers but does not render on notify until its tab shows (first render 52 ms after the select), which confirms the bounded watchdog and the commands that run after three notifies with no render.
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
- S1b: the loop probe also answers whether `cx.timer.after` and `cx.spawn` are accepted during a render, and whether a copy in a hidden tab renders after a notify (A1). Proof: the `loops` log from the Docker Herdr, read by the session. | files: test/agents/loop-probe/**, test/agents/loop-proof.sh, test/agents/README.md | after: S1
- S2b: the loop's review fixes: a throwing `update` is not a failed command and never strands the queue, a bounded watchdog that lets commands run when no render comes, the scripted host refusing render-phase host calls, `registerHooks` for the kit stand-in, and the render-phase scheduling S1b answers (A3). Proof: the package's tests and typecheck. | files: src/core/view-program/src/**, src/core/view-program/tests/** | after: S2, S1b
- S2c: the loop review's follow-ups: a render resets the unanswered-notify count (a test pins it), a rejected task on the scripted host fails `idle()` unless the test took it with `takeTaskErrors()`, and a source whose start emits a message that `update` throws on is started once and stopped on drop or close (A3). Proof: the package's tests and typecheck. | files: src/core/view-program/src/**, src/core/view-program/tests/** | after: S2b
- S2d: the recording kit stand-in runs a `when` (and `when_some`) callback for a true condition on the same element, as the kit does, records a style callback such as `hover` or `active` as the element its callback builds, and keeps the arguments `svg()` and `image()` are built with, so a plugin test sees what those branches draw (A3). Proof: the package's tests and typecheck; the sidebar plugin's tests stay green. | files: src/core/view-program/src/testing/**, src/core/view-program/tests/**, src/plugins/workspaces/tests/** (helpers only) | after: S2c
- S2e: a source starts with the host's `spawn` beside its timer and `send`, so a source that calls Herdr (a folder watch, a file read) runs inside a host task owned by the view and a rejection fails that task; a command batched before the view closed is not run after it (A3). Proof: the package's tests and typecheck. | files: src/core/view-program/src/**, src/core/view-program/tests/** | after: S2d
- S2f: the recording kit stand-in runs `map(transform)` and returns what `transform` returns, as the kit does, so what a view builds inside `map` reaches the tests (review of 2c8a669). Proof: the package's tests and typecheck. | files: src/core/view-program/src/testing/**, src/core/view-program/tests/** | after: S2e
- S3: wave W4, after issue 0051 S2. The look and the shared kernel hold every token and shared contract that exists today (A4). Proof: both packages' tests and typecheck. | files: src/core/look/src/**, src/core/look/tests/**, src/core/kernel/src/**, src/core/kernel/tests/** | after: none
