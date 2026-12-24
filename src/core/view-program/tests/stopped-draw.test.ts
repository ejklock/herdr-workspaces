// Herdr stops a draw that takes too long from outside (50 to 60 ms in 0.1.21), so no `catch` and no `finally` of the draw
// runs. A `vm` script that runs out of time ends its call the same way.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { reading, type Program, type Sub } from "@herdr-ade/view-program";
import { mountOnScriptedHost } from "@herdr-ade/view-program/testing";

type Msg =
  | { readonly type: "ask" }
  | { readonly type: "add" }
  | { readonly type: "read" }
  | { readonly type: "echoed" }
  | { readonly type: "broken" };
type Command = { readonly type: "echo" };

/** Draws the way Herdr ends a draw that takes too long. */
function stopped(draw: () => unknown): void {
  const context = vm.createContext({ draw });
  assert.throws(() => vm.runInContext("draw()", context, { timeout: 60 }), /timed out/);
}

/** What the program of a test does while it draws. */
type Now = {
  endless: "view" | "reading" | "subscriptions" | undefined;
  reading: number;
  /** Whether the reading's `update` asks for the command. */
  readingAsks: boolean;
  brokenSubscriptions: boolean;
  /** How many times the command ran. */
  ran: number;
  inView: (() => void) | undefined;
};

/** Counts every message but the command's answer; `ask`, and the reading when told to, ask for the command. */
function update(now: Now, model: number, msg: Msg): readonly [number, readonly Command[]] {
  while (msg.type === "read" && now.endless === "reading");
  if (msg.type === "broken") throw new Error("a broken update");
  if (msg.type === "echoed") return [model, []];
  const asks = msg.type === "read" ? now.readingAsks : msg.type === "ask";
  return [model + 1, asks ? [{ type: "echo" }] : []];
}

/** The program's one reading. */
function subscriptions(now: Now): readonly Sub<Msg>[] {
  while (now.endless === "subscriptions");
  if (now.brokenSubscriptions) throw new Error("broken subscriptions");
  return [
    reading(
      "reading",
      () => now.reading,
      (): Msg => ({ type: "read" }),
    ),
  ];
}

/** A mounted program whose view, `subscriptions`, or `update` of a reading runs without end while it is told to. */
function mounted() {
  const now: Now = {
    endless: undefined,
    reading: 0,
    readingAsks: false,
    brokenSubscriptions: false,
    ran: 0,
    inView: undefined,
  };
  let send: (msg: Msg) => void = () => undefined;
  const program: Program<number, Msg, Command> = {
    init: () => [0, []],
    update: (model, msg) => update(now, model, msg),
    subscriptions: () => subscriptions(now),
    view: (model, ctx) => {
      send = ctx.dispatch;
      now.inView?.();
      while (now.endless === "view");
      return String(model);
    },
  };
  const host = mountOnScriptedHost(program, {
    adapters: {
      echo: (): Msg => {
        now.ran += 1;
        return { type: "echoed" };
      },
    },
    commandFailed: (): Msg => ({ type: "echoed" }),
    renderGuard: "defer",
  });
  host.settle();
  return { host, now, send: (msg: Msg) => send(msg) };
}

describe("a draw that Herdr stops", () => {
  it("is warned of once, and the command that waited for it runs", async () => {
    const { host, now, send } = mounted();
    now.endless = "view";
    send({ type: "ask" });
    stopped(() => host.render());
    now.endless = undefined;
    // Each pass runs the timers that are due: a loop that arms a 0 ms timer again on each would warn 200 times.
    for (let turn = 0; turn < 200; turn += 1) host.runDueTimers();
    await host.idle();
    assert.equal(now.ran, 1);
    assert.equal(host.warnings.length, 1);
  });

  it("holds back no redraw: the next change of the model is drawn", () => {
    const { host, now, send } = mounted();
    now.endless = "view";
    stopped(() => host.render());
    now.endless = undefined;
    send({ type: "add" });
    host.advance(1000);
    assert.equal(host.drawn, "2", "the first reading and the message");
    assert.equal(host.activeTimers, 0);
  });

  it("while it handled a reading loses that reading alone: the messages after it are handled", () => {
    const { host, now, send } = mounted();
    send({ type: "add" });
    now.endless = "reading";
    now.reading = 1;
    stopped(() => host.render());
    now.endless = undefined;
    send({ type: "add" });
    host.advance(1000);
    assert.equal(host.drawn, "3", "the first reading and both messages");
    assert.equal(host.activeTimers, 0);
  });

  it("in a reading of a draw nobody asked for, with no timer armed, still takes the next messages", () => {
    const { host, now, send } = mounted();
    now.endless = "reading";
    now.reading = 1;
    stopped(() => host.render());
    now.endless = undefined;
    for (let turn = 0; turn < 5; turn += 1) {
      send({ type: "add" });
      host.advance(5000);
    }
    assert.equal(host.drawn, "6", "the first reading and the five messages");
    assert.equal(host.activeTimers, 0);
  });

  it("in a reading, with a whole draw before any timer, still takes the messages before and after it", () => {
    const { host, now, send } = mounted();
    send({ type: "add" });
    now.endless = "reading";
    now.reading = 1;
    stopped(() => host.render());
    now.endless = undefined;
    send({ type: "add" });
    host.render();
    assert.equal(host.drawn, "3", "the first reading and both messages");
    send({ type: "add" });
    host.advance(5000);
    assert.equal(host.drawn, "4");
    assert.equal(host.activeTimers, 0);
  });

  it("time after time lets the commands run, though each draw begins before the second timer", () => {
    const { host, now, send } = mounted();
    send({ type: "ask" });
    now.endless = "view";
    for (let turn = 0; turn < 3; turn += 1) {
      stopped(() => host.render());
      host.runDueTimers();
    }
    assert.equal(now.ran, 1);
  });

  it("while it asked for the subscriptions leaves the command of the reading to run", async () => {
    const { host, now } = mounted();
    now.readingAsks = true;
    now.reading = 1;
    now.endless = "subscriptions";
    stopped(() => host.render());
    now.endless = undefined;
    host.advance(1000);
    await host.idle();
    assert.equal(now.ran, 1);
  });

  it("is drawn again though the first message handled after it throws", () => {
    const { host, now, send } = mounted();
    now.inView = () => {
      now.inView = undefined;
      send({ type: "add" });
      now.endless = "reading";
      send({ type: "read" });
    };
    stopped(() => host.render());
    now.endless = undefined;
    send({ type: "broken" });
    assert.throws(() => host.advance(1000), /a broken update/);
    host.advance(1000);
    assert.equal(host.drawn, "2", "the first reading and the message");
    assert.equal(host.activeTimers, 0);
  });
});

describe("a draw whose subscriptions throw", () => {
  it("leaves the command of its reading to run", async () => {
    const { host, now } = mounted();
    now.readingAsks = true;
    now.reading = 1;
    now.brokenSubscriptions = true;
    assert.throws(() => host.render(), /broken subscriptions/);
    now.brokenSubscriptions = false;
    host.advance(1000);
    await host.idle();
    assert.equal(now.ran, 1);
  });
});
