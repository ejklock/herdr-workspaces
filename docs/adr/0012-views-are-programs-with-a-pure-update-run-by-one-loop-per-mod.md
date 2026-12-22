---
type: ADR
title: Views are programs with a pure update, run by one loop per mod
description: Every view is a program with a pure update and data commands, run by one shared loop per mod; Effect is not its engine.
owner: Evaldo Klock
status: Accepted
timestamp: 2026-12-20T20:30:48Z
---

# 0012. Views are programs with a pure update, run by one loop per mod

## Context

The mods' views keep their state in class fields, in shared keys and in closures, and call Herdr from the functions that draw. The chat view is one class of 1,601 lines with about 75 fields (`plugins/agents/src/chat-view/main.ts`); the changes list is 1,070 lines with 49 host calls (`plugins/editor/src/list/main.ts`). A visual change edits loose numbers spread across files, and a state bug needs the app to reproduce. On 2026-12-20 the owner asked to organize every view in the Elm Architecture while the sidebar moves to TypeScript ([issue 0050](../issues/0050-mods-workspaces-moves-to-typescript-with-a-build.md)).

The host sets the limits (`gpui-kit.d.ts`, `herdr.d.ts`): `render` runs when a view is invalidated, not every frame; `cx.notify` and `cx.new` throw during `render`; a retained nested view redraws only on `cx.notify(entity)` or `set_props`; a change of shared state re-renders the mod's root; focus handles, scroll handles and field state are retained host objects made outside `render`; an element belongs to the render pass that built it; Herdr freezes the built-in prototypes.

Effect 4.2.1 already runs in the agents plugin under the "Visible gain only" rule of 2026-12-19 ([issue 0038](../issues/0038-chat-view-beside-a-running-agent-read-from-its-transcript.md)). Its measured cost there: the chat-view bundle grew from 239,496 to 348,986 bytes, and the spike of 2026-12-17 drew first at 54 ms instead of 35 ms.

## Decision

We will write every view as a program: a `Model`, a `Msg` union, `init`, a pure `update(model, msg)` returning the next model and a list of commands, a pure `view(model, ctx)` that only builds elements, and `subscriptions(model)`.

- One program is mounted per mod copy, as its root. The parts of a screen (a card, a row, a menu) are view functions of that program; their messages are members of its flat `Msg` union.
- A child program, kept as a retained nested view, is the exception: it is declared as a slot, never created in `view`, and added only where a measurement shows the root redraw costs frames. A child reports to its parent with a report command; the parent passes props.
- Commands and subscriptions are plain data. A subscription is a reading of a value Herdr holds (a shared key, the agents list), a recurring tick, or a long-lived source with a key; the loop starts and stops them as the model's wanted set changes. Readings are taken at the root's render and compared; a changed one runs `update` before `view`.
- Retained host objects are named `handles` of a program, attached in `view` and moved by commands, with two exceptions. A scroll is applied inside the draw, before layout, from a numbered intent the model holds, since the kit consumes a scroll request after layout and a command runs after the draw. The keyboard asked for by no press on a handle (the opening, a click, the pane's own focus, the request card) is a numbered want in the model, given by a command once a frame drew what takes it, a click's even before that. It moves at once, without a want, where the next key can come before any draw or command: choosing a sub-agent (`choose`), editing a queued message (`editQueued`) and the request card's own-words key (`pressRequestKey`); the commands of the composer and of the request card that end such a move from the keyboard act on the same handles.
- One loop, in a shared package, runs every program: it queues messages, redraws once per drained queue, skips the redraw when the model is the same object, and runs commands through the mod's adapters.
- Only adapters, mod entries and the loop import Herdr. Adapters receive Herdr's own functions and are typed from `herdr.d.ts`; no interface mirrors the host.
- Motion stays declarative: the model holds states, `view` maps them to gpui-kit's `transition` and `loop` with policies from the look package (ADR 0013 gives the packages their place; ADR 0014 enforces the boundaries).
- Effect is not the loop's engine. It runs only inside an adapter, as the body of a source or the runner of one command, under issue 0038's four conditions. A command or a message never carries an Effect value.
- Code names describe behavior: no file, package or symbol is named after the pattern or a library.

This amends [ADR 0006](0006-arms-isolated-around-a-pure-kernel-with-injected-ports.md): its clause that the view API, `shared`/`setShared`, `watchFolder` and timers "are not wrapped" becomes "are reached only as commands and subscriptions run by adapters"; its pure kernel, its injected ports and its rule that arms never import each other stand. It keeps [ADR 0010](0010-agent-integrations-live-in-one-agents-plugin-with-an-adapter-per-harness.md): each harness stays one adapter, reached through one registry.

Rejected: every component as its own retained program (the session's first draft). A retained child does not redraw when shared state changes, cannot be created during `render`, and a list of them would trail the data by a frame.

Rejected: Effect as the engine (a command as an `Effect`, a subscription as a `Stream`, ports in a `Layer`, `Schema` at the boundaries). The loop fixes no failure a person can see; stopping a subscription is a map from key to a stop function; a loop that interrupts commands would interrupt a send; and Effect would enter every bundle. An opaque command also ends table tests of `update`.

Rejected: Effect UI. Same pattern, but no host draws in Herdr and the library is in preview.

Rejected: React through a custom reconciler. Two trees per frame, about 100 KB, and every gpui-kit event and motion mapped by hand.

Rejected: the Elm language compiled to a worker. No synchronous call into the existing TypeScript kernel, the view-model crossing a port as JSON on every update, a second compiler in the build, and gates that do not read `.elm`.

Rejected: an npm runtime. `raj` 1.0.0 (2018) is 33 lines with effects as functions and no subscriptions; `@typescript-tea/core` 0.6.0 (2022) is the closest but pushes a view after each update, which gpui elements do not allow, and has had no release in four years; `tea-cup-core` 3.0.3 has no loop of its own. Each covers the dispatch loop and none the host-specific part.

Rejected: keeping the current views. Their state stays spread and their tests need the app.

## Consequences

**Easier / gained:**
- `update` is tested by tables with `node --test` and no Herdr; the loop is tested against a scripted host; a view through a recording stand-in for the kit.
- A visual change edits one token or one view file.
- A Herdr API change reaches the adapters and the loop only.
- Timers and watches become declared subscriptions that end with their view.

**Harder / accepted trade-offs:**
- A loop of our own to keep, about 300 lines, with its tests.
- A dispatch rebuilds the root's element tree, as the views do today; high-rate messages (pointer, wheel, row heights) need the identity skip and batching.
- A child redraw that follows a reading arrives one task late.
- Views that work are rewritten, slice by slice.
- The stand-in kit shows no layout, motion or focus; the Docker harness stays the proof of what a person sees.

**Follow-ups:**
- Issue 0053: the loop, the look and the shared kernel, with the two probes first.
- Issue 0050 for the sidebar; issues 0054, 0055 and 0056 for the chat view, the editor and the browser.

## Verification

**Implementation impact:** `src/core/view-program/`, `src/core/look/`, then `src/plugins/{workspaces,agents,editor,browser}/src/{ui,adapters,mods}/`.

**Verification criteria:**
- The dependency-cruiser rules `pure-code-reaches-no-host`, `view-builds-elements-only`, `herdr-only-at-the-edge`, `kit-values-only-in-views-and-the-loop` and `effect-only-in-adapters` report no error.
- Every program's `update` has tests that import neither the kit nor Herdr.
- A probe mod records, in the Docker Herdr, the three host behaviors the loop relies on (a task resumed by a promise resolved in `render`, the phases that accept `set_props`, which readings re-render the root) before the loop is built on them.
- A second probe records the bytes and the time to first draw of a sidebar-sized view on a plain loop and on an Effect loop. The Effect clause is revisited only if a failure a person can see appears that issue 0038's first three conditions cover.
