// Herdr stops a draw that takes too long from outside (50 to 60 ms in 0.1.21), so no `catch` and no `finally` of the draw
// runs. A `vm` script that runs out of time ends its call the same way.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { reading, type Program } from "@herdr-ade/view-program";
import { mountOnScriptedHost } from "@herdr-ade/view-program/testing";

type Msg =
  | { readonly type: "ask" }
  | { readonly type: "add" }
  | { readonly type: "read" }
  | { readonly type: "echoed" };
type Command = { readonly type: "echo" };

/** Draws the way Herdr ends a draw that takes too long. */
function stopped(draw: () => unknown): void {
  const context = vm.createContext({ draw });
  assert.throws(() => vm.runInContext("draw()", context, { timeout: 60 }), /timed out/);
}

/** A mounted program whose view, or whose `update` of a reading, runs without end while it is told to. */
function mounted() {
  const now = { endless: undefined as "view" | "reading" | undefined, reading: 0, ran: 0 };
  let send: (msg: Msg) => void = () => undefined;
  const program: Program<number, Msg, Command> = {
    init: () => [0, []],
    update: (model, msg) => {
      while (msg.type === "read" && now.endless === "reading");
      if (msg.type === "echoed") return [model, []];
      return [model + 1, msg.type === "ask" ? [{ type: "echo" }] : []];
    },
    subscriptions: () => [
      reading(
        "reading",
        () => now.reading,
        (): Msg => ({ type: "read" }),
      ),
    ],
    view: (model, ctx) => {
      send = ctx.dispatch;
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
});
