import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Program, Sub } from "@herdr-ade/view-program";
import { mountOnScriptedHost } from "@herdr-ade/view-program/testing";

/** What `send` is until the view has drawn once and handed over the real one. */
function nobody(): void {}

type Model = { readonly log: readonly string[]; readonly watching: readonly string[] };

type Msg =
  | { readonly type: "add"; readonly text: string }
  | { readonly type: "ask" }
  | { readonly type: "answer" }
  | { readonly type: "boom" }
  | { readonly type: "burst"; readonly msgs: readonly Msg[] }
  | { readonly type: "watching"; readonly keys: readonly string[] }
  | { readonly type: "unwatch"; readonly key: string }
  | { readonly type: "failed"; readonly why: string };

type Command = { readonly type: "echo" };

/** The model and commands one message leads to; the messages that throw are the program's defects under test. */
function step(model: Model, msg: Msg, send: (msg: Msg) => void): readonly [Model, readonly Command[]] {
  switch (msg.type) {
    case "add":
      return [{ ...model, log: [...model.log, msg.text] }, []];
    case "ask":
      return [model, [{ type: "echo" }]];
    case "answer":
      throw new Error("update bug on answer");
    case "boom":
      throw new Error("update bug on boom");
    case "burst":
      for (const next of msg.msgs) send(next);
      return [model, []];
    case "watching":
      return [{ ...model, watching: msg.keys }, []];
    case "unwatch":
      return [{ ...model, watching: model.watching.filter((key) => key !== msg.key) }, []];
    case "failed":
      return [{ ...model, log: [...model.log, `failed:${msg.why}`] }, []];
  }
}

/**
 * A program with a message whose `update` throws, one that sends more messages, and a source per watched key.
 *
 * @param {Readonly<Record<string, Msg>>} sources - For a watched key, the message its source sends from `start`.
 */
function start(sources: Readonly<Record<string, Msg>> = {}) {
  const updates: string[] = [];
  const started: string[] = [];
  const stopped: string[] = [];
  let send: (msg: Msg) => void = nobody;
  const program: Program<Model, Msg, Command> = {
    init: () => [{ log: [], watching: [] }, []],
    update: (model, msg) => {
      updates.push(msg.type);
      return step(model, msg, (next) => send(next));
    },
    subscriptions: (model): readonly Sub<Msg>[] =>
      model.watching.map((key) => ({
        key,
        kind: "source" as const,
        start: (emit: (msg: Msg) => void) => {
          started.push(key);
          const onStart = sources[key];
          if (onStart !== undefined) emit(onStart);
          return () => {
            stopped.push(key);
          };
        },
      })),
    view: (model, ctx) => {
      send = ctx.dispatch;
      return model.log.join(",");
    },
  };
  const host = mountOnScriptedHost(program, {
    adapters: { echo: (): Msg => ({ type: "answer" }) },
    commandFailed: (_cmd, error): Msg => ({ type: "failed", why: String((error as Error).message) }),
  });
  host.settle();
  return { host, updates, started, stopped, dispatch: (msg: Msg) => send(msg) };
}

describe("a program defect in update", () => {
  it("is not a failed command: update runs once for the answer and the failure message is never made", async () => {
    const { host, updates, dispatch } = start();
    dispatch({ type: "ask" });
    host.settle();
    await host.idle();
    assert.deepEqual(updates, ["ask", "answer"]);
    assert.equal(host.drawn, "");
    assert.equal(typeof host.taskErrors, "object", "the host keeps the errors of its tasks");
    assert.equal(host.taskErrors.length, 1, "the host was told the command's task threw");
    assert.match(String((host.taskErrors[0] as Error).message), /update bug on answer/);
  });

  it("drops only the message it threw on: the rest of the queue is handled and the error comes out of the dispatch", () => {
    const { host, updates, dispatch } = start();
    const failure = (): void =>
      dispatch({
        type: "burst",
        msgs: [{ type: "boom" }, { type: "add", text: "x" }, { type: "add", text: "y" }],
      });
    assert.throws(failure, /update bug on boom/);
    host.settle();
    assert.deepEqual(updates, ["burst", "boom", "add", "add"]);
    assert.equal(host.drawn, "x,y");
  });

  it("leaves the loop working: the next dispatch is handled once and in order", () => {
    const { host, dispatch } = start();
    assert.throws(() => dispatch({ type: "burst", msgs: [{ type: "boom" }, { type: "add", text: "x" }] }));
    host.settle();
    dispatch({ type: "add", text: "z" });
    host.settle();
    assert.equal(host.drawn, "x,z");
  });
});

describe("the sources the loop starts", () => {
  it("end stopped when the start of the source sends a message that drops it", () => {
    const { host, started, stopped, dispatch } = start({ self: { type: "unwatch", key: "self" } });
    dispatch({ type: "watching", keys: ["self"] });
    host.settle();
    assert.deepEqual(started, ["self"]);
    assert.deepEqual(stopped, ["self"]);
  });

  it("never start a source that an earlier source's start dropped", () => {
    const { host, started, stopped, dispatch } = start({ first: { type: "unwatch", key: "second" } });
    dispatch({ type: "watching", keys: ["first", "second"] });
    host.settle();
    assert.deepEqual(started, ["first"]);
    assert.deepEqual(stopped, []);
  });
});

describe("the watchdog that asks for a redraw no render answers", () => {
  it("waits the base time for the first three notifies and then doubles its wait up to two seconds", () => {
    const { host, dispatch } = start();
    host.dropNotifies(1_000_000);
    dispatch({ type: "add", text: "a" });
    host.settle();
    assert.equal(host.notifies, 1);
    for (const wait of [100, 100, 100, 200, 400, 800, 1600, 2000, 2000, 2000]) {
      const before: number = host.notifies;
      host.advance(wait - 1);
      assert.equal(host.notifies, before, `no notify before ${wait} ms have passed`);
      host.advance(1);
      assert.equal(host.notifies, before + 1, `a notify once ${wait} ms have passed`);
    }
  });

  it("lets the pending commands run after three notifies with no render, and not before", async () => {
    const { host, updates, dispatch } = start();
    host.dropNotifies(1_000_000);
    dispatch({ type: "add", text: "a" });
    dispatch({ type: "ask" });
    host.settle();
    host.advance(100);
    assert.equal(host.notifies, 2);
    host.advance(99);
    await host.idle();
    assert.equal(host.notifies, 2);
    assert.ok(!updates.includes("answer"), "the command waited while a render could still come");
    host.advance(1);
    await host.idle();
    assert.equal(host.notifies, 3);
    assert.ok(updates.includes("answer"), "the command ran once the third notify drew nothing");
  });
});
