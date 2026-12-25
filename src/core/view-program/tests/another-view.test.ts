// Test design: a message that reaches the loop in the call of another view of the mod, as when two copies share a wait.
// | the message                          | the other view            | seen                                   |
// | changes the model                    | goes on                   | the view draws it with no more clock   |
// | changes the model, its notify lost   | goes on                   | the watchdog's next one draws it       |
// | asks for a command, with no redraw   | closes before the command | the next draw has the command run      |
import { it } from "node:test";
import assert from "node:assert/strict";
import { mountOnScriptedHost } from "@herdr-ade/view-program/testing";
import { makeRig, type Msg } from "./support.ts";

/** The rig on a host, drawn once, and a way to send it a message. */
function mounted() {
  const rig = makeRig();
  let send: (msg: Msg) => void = () => assert.fail("the view was not drawn");
  const { program } = rig;
  const host = mountOnScriptedHost(
    {
      ...program,
      view: (model, ctx) => {
        send = ctx.dispatch;
        return program.view(model, ctx);
      },
    },
    {
      adapters: rig.adapters,
      commandFailed: (command, why) => ({ type: "failed" as const, command: command.type, why: String(why) }),
    },
  );
  host.settle();
  return { rig, host, send: (msg: Msg) => send(msg) };
}

it("draws a change that another view's call brought", () => {
  const { host, send } = mounted();
  const before = host.renders;
  host.fromAnotherView(() => send({ type: "add", text: "from the other" }));
  host.settle();
  assert.equal(host.renders, before + 1);
});

it("draws it from the watchdog when the notify is lost", () => {
  const { host, send } = mounted();
  const before = host.renders;
  host.dropNotifies(1);
  host.fromAnotherView(() => send({ type: "add", text: "from the other" }));
  host.settle();
  assert.equal(host.renders, before);
  host.advance(100);
  assert.equal(host.renders, before + 1);
});

it("runs at the next draw a command whose timer went with the other view", async () => {
  const { rig, host, send } = mounted();
  host.fromAnotherView(() => send({ type: "ask", command: { type: "echo", text: "hello" } }));
  host.closeOtherView();
  host.invalidate();
  await host.idle();
  assert.ok(
    rig.events.some((event) => event.includes("hello")),
    rig.events.join("; "),
  );
});
