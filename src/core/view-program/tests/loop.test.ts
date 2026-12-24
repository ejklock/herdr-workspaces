import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { RENOTIFY_MS } from "@herdr-ade/view-program";
import type { Program } from "@herdr-ade/view-program";
import { mountOnScriptedHost } from "@herdr-ade/view-program/testing";
import type { ScriptedHost } from "@herdr-ade/view-program/testing";
import { makeRig } from "./support.ts";
import type { Command, Model, Msg } from "./support.ts";

/** What `send` is until the view has drawn once and handed over the real one. */
function nobody(): void {}

/** A mounted rig, and a `dispatch` that sends from outside a render, the way an event handler does. */
function start(
  options: { timersFirst?: boolean; renderGuard?: "throw" | "defer"; onScreen?: (model: Model) => boolean } = {},
) {
  const rig = makeRig();
  let send: (msg: Msg) => void = nobody;
  const program: Program<Model, Msg, Command> = {
    init: rig.program.init,
    update: rig.program.update,
    subscriptions: rig.program.subscriptions,
    view: (model, ctx) => {
      send = ctx.dispatch;
      return rig.program.view(model, ctx);
    },
    ...(options.onScreen === undefined ? {} : { onScreen: options.onScreen }),
  };
  const host = mountOnScriptedHost(
    program,
    {
      adapters: rig.adapters,
      commandFailed: (cmd, error): Msg => ({
        type: "failed",
        command: cmd.type,
        why: String((error as Error).message),
      }),
      ...(options.renderGuard === undefined ? {} : { renderGuard: options.renderGuard }),
    },
    { timersFirst: options.timersFirst ?? false },
  );
  host.settle();
  return { rig, host, dispatch: (msg: Msg) => send(msg) };
}

/** The text the last render drew: the program's log, joined. */
function drawn(host: ScriptedHost): unknown {
  return host.drawn;
}

describe("the messages the loop runs", () => {
  it("run through update in the order they were dispatched", () => {
    const { host, dispatch } = start();
    dispatch({ type: "add", text: "a" });
    dispatch({ type: "add", text: "b" });
    dispatch({ type: "add", text: "c" });
    host.settle();
    assert.equal(drawn(host), "a,b,c");
  });

  it("keep their order when a command's answer arrives between two dispatches", async () => {
    const { rig, host, dispatch } = start();
    dispatch({ type: "ask", command: { type: "later", text: "q" } });
    host.settle();
    dispatch({ type: "add", text: "x" });
    host.settle();
    rig.answerLater();
    await host.idle();
    dispatch({ type: "add", text: "y" });
    host.settle();
    assert.equal(drawn(host), "x,answered:q:late,y");
  });

  it("give one redraw for three messages sent in one turn", () => {
    const { host, dispatch } = start();
    const before = host.renders;
    const notifiesBefore = host.notifies;
    dispatch({ type: "add", text: "a" });
    dispatch({ type: "add", text: "b" });
    dispatch({ type: "add", text: "c" });
    host.settle();
    assert.equal(host.renders - before, 1);
    assert.equal(host.notifies - notifiesBefore, 1, "one notify asked for that redraw");
  });

  it("give no redraw when update returns the same model object", () => {
    const { rig, host, dispatch } = start();
    const rendersBefore = host.renders;
    const notifiesBefore = host.notifies;
    dispatch({ type: "same" });
    dispatch({ type: "same" });
    host.settle();
    assert.equal(rig.events.filter((event) => event === "update same").length, 2, "update ran for both messages");
    assert.equal(host.renders, rendersBefore);
    assert.equal(host.notifies, notifiesBefore);
  });
});

describe("the subscriptions the loop keeps", () => {
  it("start a source when its key appears, keep it while the key stays and stop it when the key leaves", () => {
    const { rig, host, dispatch } = start();
    assert.deepEqual([rig.outside.started, rig.outside.stopped], [0, 0]);
    dispatch({ type: "watching", on: true });
    host.settle();
    assert.deepEqual([rig.outside.started, rig.outside.stopped], [1, 0]);
    dispatch({ type: "add", text: "other change" });
    host.settle();
    assert.deepEqual([rig.outside.started, rig.outside.stopped], [1, 0]);
    dispatch({ type: "watching", on: false });
    host.settle();
    assert.deepEqual([rig.outside.started, rig.outside.stopped], [1, 1]);
    dispatch({ type: "watching", on: true });
    host.settle();
    assert.deepEqual([rig.outside.started, rig.outside.stopped], [2, 1]);
  });

  it("run a tick at its interval while its key stays and not after it leaves", () => {
    const { host, dispatch } = start();
    dispatch({ type: "ticking", on: true });
    host.settle();
    host.advance(3000);
    assert.equal(drawn(host), "tick,tick,tick");
    dispatch({ type: "ticking", on: false });
    host.settle();
    host.advance(5000);
    assert.equal(drawn(host), "tick,tick,tick");
    assert.equal(host.activeTimers, 0);
  });
});

describe("the commands the loop runs", () => {
  it("run after the render that draws the model that asked for them, never inside it", () => {
    const { rig, host, dispatch } = start();
    rig.events.length = 0;
    dispatch({ type: "add", text: "a" });
    dispatch({ type: "ask", command: { type: "echo", text: "e" } });
    host.settle();
    const render = rig.events.indexOf("view a");
    const run = rig.events.indexOf("run echo e");
    assert.ok(render >= 0, `the view drew: ${rig.events.join(" | ")}`);
    assert.ok(run > render, `the command ran after the view: ${rig.events.join(" | ")}`);
  });

  it("still wait for the render when the host runs its timer before it draws", () => {
    const { rig, host, dispatch } = start({ timersFirst: true });
    rig.events.length = 0;
    dispatch({ type: "add", text: "a" });
    dispatch({ type: "ask", command: { type: "echo", text: "e" } });
    host.settle();
    assert.ok(rig.events.indexOf("run echo e") > rig.events.indexOf("view a"), rig.events.join(" | "));
  });

  it("run, without any redraw, when the model they came with did not change", () => {
    const { rig, host, dispatch } = start();
    const before = host.renders;
    dispatch({ type: "ask", command: { type: "never" } });
    host.settle();
    assert.ok(rig.events.includes("run never"));
    assert.equal(host.renders, before);
  });

  it("answer into update, and the answer is drawn", async () => {
    const { host, dispatch } = start();
    dispatch({ type: "ask", command: { type: "echo", text: "e" } });
    host.settle();
    await host.idle();
    assert.equal(drawn(host), "answered:e");
  });

  it("throw under the scripted host when one reaches the adapters during a render", () => {
    const { rig, host, dispatch } = start();
    dispatch({ type: "ask", command: { type: "echo", text: "e" } });
    rig.onView = () => host.runDueTimers();
    assert.throws(() => host.render(), /during a render/);
    assert.ok(!rig.events.includes("run echo e"), "the command never reached its adapter");
  });

  it("are deferred to after the render with one warning when the mod's guard defers", () => {
    const { rig, host, dispatch } = start({ renderGuard: "defer" });
    dispatch({ type: "ask", command: { type: "echo", text: "e" } });
    let tried = false;
    rig.onView = () => {
      if (tried) return;
      tried = true;
      host.runDueTimers();
    };
    host.render();
    assert.ok(!rig.events.includes("run echo e"), "nothing ran inside the render");
    assert.equal(host.warnings.length, 1);
    host.settle();
    assert.ok(rig.events.includes("run echo e"), "the command ran once the render was over");
    assert.equal(host.warnings.length, 1);
  });

  it("send a failure to update as a message and never throw out of the loop", async () => {
    const { host, dispatch } = start();
    dispatch({ type: "ask", command: { type: "explode" } });
    host.settle();
    await host.idle();
    dispatch({ type: "ask", command: { type: "reject" } });
    host.settle();
    await host.idle();
    assert.equal(drawn(host), "failed:explode:exploded,failed:reject:rejected");
  });
});

describe("the redraw the loop insists on", () => {
  it("is asked again by the watchdog when a notify draws nothing, and the watchdog stops once a render clears the mark", () => {
    const { host, dispatch } = start();
    host.dropNotifies(1);
    const rendersBefore = host.renders;
    dispatch({ type: "add", text: "a" });
    host.settle();
    assert.equal(host.notifies, 1);
    assert.equal(host.renders, rendersBefore, "the first notify drew nothing");
    host.advance(RENOTIFY_MS - 1);
    assert.equal(host.notifies, 1, "not before the watchdog's wait is over");
    host.advance(1);
    assert.equal(host.notifies, 2);
    assert.equal(host.renders, rendersBefore + 1);
    host.advance(RENOTIFY_MS * 10);
    assert.equal(host.notifies, 2, "no notify once the render cleared the mark");
    assert.equal(host.activeTimers, 0);
  });

  it("is asked again for as long as every notify draws nothing", () => {
    const { host, dispatch } = start();
    host.dropNotifies(3);
    dispatch({ type: "add", text: "a" });
    host.settle();
    host.advance(RENOTIFY_MS * 3);
    assert.equal(host.notifies, 4);
    assert.equal(drawn(host), "a");
  });
});

/** A mounted rig whose program is off screen from the line "hide" to the line "show". */
function startHideable() {
  return start({ onScreen: ({ log }) => log.lastIndexOf("hide") <= log.lastIndexOf("show") });
}

describe("a program off screen", () => {
  it("asks for no redraw when it leaves nor when it changes there, and for one when it is back", () => {
    const { host, dispatch } = startHideable();
    const { notifies } = host;
    dispatch({ type: "add", text: "hide" });
    dispatch({ type: "add", text: "a" });
    host.advance(RENOTIFY_MS * 100);
    assert.equal(host.notifies, notifies);
    assert.equal(host.activeTimers, 0, "nothing waits for a draw");

    dispatch({ type: "add", text: "show" });
    host.settle();
    assert.equal(host.notifies, notifies + 1);
    assert.equal(drawn(host), "hide,a,show");
  });

  it("has what it became there drawn when the host draws it", () => {
    const { host, dispatch } = startHideable();
    dispatch({ type: "add", text: "hide" });
    dispatch({ type: "add", text: "a" });
    host.invalidate();
    host.settle();
    assert.equal(drawn(host), "hide,a");
  });

  it("runs the commands of a change without a draw", async () => {
    const { host, rig, dispatch } = startHideable();
    dispatch({ type: "add", text: "hide" });
    dispatch({ type: "ask", command: { type: "echo", text: "x" } });
    dispatch({ type: "add", text: "a" });
    const { renders } = host;
    host.settle();
    await host.idle();
    assert.ok(rig.events.includes("run echo x"));
    assert.equal(host.renders, renders);
  });

  it("stops asking for the redraw it was owed before it left", async () => {
    const { host, rig, dispatch } = startHideable();
    host.dropNotifies(1_000_000);
    dispatch({ type: "add", text: "a" });
    dispatch({ type: "ask", command: { type: "echo", text: "x" } });
    host.settle();
    dispatch({ type: "add", text: "hide" });
    const { notifies } = host;
    host.advance(RENOTIFY_MS * 100);
    await host.idle();
    assert.equal(host.notifies, notifies);
    assert.ok(rig.events.includes("run echo x"), "the command still waits for the redraw");
    assert.equal(host.activeTimers, 0);
  });
});

describe("the host readings the loop takes", () => {
  it("send the first value, and no message while the value is unchanged however often the mod is redrawn", () => {
    const { rig, host, dispatch } = start();
    dispatch({ type: "reading", on: true });
    host.settle();
    assert.equal(drawn(host), "read:1");
    const updatesBefore = rig.events.filter((event) => event === "update read").length;
    host.invalidate();
    host.settle();
    host.invalidate();
    host.settle();
    assert.equal(rig.events.filter((event) => event === "update read").length, updatesBefore);
    assert.equal(drawn(host), "read:1");
  });

  it("run update on a changed value before the view of that same render", () => {
    const { rig, host, dispatch } = start();
    dispatch({ type: "reading", on: true });
    host.settle();
    rig.outside.value = 2;
    rig.events.length = 0;
    host.invalidate();
    host.settle();
    assert.deepEqual(rig.events, ["update read", "view read:1,read:2"]);
  });
});

describe("closing the mod", () => {
  it("stops every subscription, timer and pending command", () => {
    const { rig, host, dispatch } = start();
    dispatch({ type: "ticking", on: true });
    dispatch({ type: "watching", on: true });
    host.settle();
    host.dropNotifies(1);
    dispatch({ type: "add", text: "a" });
    dispatch({ type: "ask", command: { type: "echo", text: "pending" } });
    assert.ok(host.activeTimers >= 2, "a tick, the watchdog and the command timer are armed");
    host.close();
    assert.equal(rig.outside.stopped, 1);
    assert.equal(host.activeTimers, 0);
    assert.equal(host.activeTasks, 0);
    const notifies = host.notifies;
    host.advance(RENOTIFY_MS * 10);
    host.settle();
    assert.ok(!rig.events.includes("run echo pending"), "the pending command never ran");
    assert.equal(host.notifies, notifies);
  });

  it("ignores the answer of a command that was still running", async () => {
    const { rig, host, dispatch } = start();
    dispatch({ type: "ask", command: { type: "later", text: "q" } });
    host.settle();
    assert.ok(rig.events.includes("run later q"));
    host.close();
    const rendersBefore = host.renders;
    const notifies = host.notifies;
    rig.answerLater();
    await host.idle();
    assert.equal(host.renders, rendersBefore);
    assert.equal(host.notifies, notifies);
  });
});
