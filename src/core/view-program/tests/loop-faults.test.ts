import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Program, Sub } from "@herdr-ade/view-program";
import { mountOnScriptedHost } from "@herdr-ade/view-program/testing";

/** What `send` is until the view has drawn once and handed over the real one. */
function nobody(): void {}

type Model = { readonly log: readonly string[]; readonly watching: readonly string[] };

type Msg =
  | { readonly type: "add"; readonly text: string }
  | { readonly type: "ask"; readonly command: Command }
  | { readonly type: "echoed" }
  | { readonly type: "answer" }
  | { readonly type: "boom" }
  | { readonly type: "burst"; readonly msgs: readonly Msg[] }
  | { readonly type: "watching"; readonly keys: readonly string[] }
  | { readonly type: "unwatch"; readonly key: string }
  | { readonly type: "failed"; readonly why: string };

/** An `echo` is answered with a message that is fine; a `defect` with one whose `update` throws. */
type Command = { readonly type: "echo" } | { readonly type: "defect" };

/** The model and commands one message leads to; the messages that throw are the program's defects under test. */
function step(model: Model, msg: Msg, send: (msg: Msg) => void): readonly [Model, readonly Command[]] {
  const entry = logEntry(msg);
  if (entry !== null) return [{ ...model, log: [...model.log, entry] }, []];
  switch (msg.type) {
    case "ask":
      return [model, [msg.command]];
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
    default:
      return [model, []];
  }
}

/** The line a message leaves in the log, or `null` for a message that leaves none. */
function logEntry(msg: Msg): string | null {
  switch (msg.type) {
    case "add":
      return msg.text;
    case "echoed":
      return "echoed";
    case "failed":
      return `failed:${msg.why}`;
    default:
      return null;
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
    adapters: { echo: (): Msg => ({ type: "echoed" }), defect: (): Msg => ({ type: "answer" }) },
    commandFailed: (_cmd, error): Msg => ({ type: "failed", why: String((error as Error).message) }),
  });
  host.settle();
  return { host, updates, started, stopped, dispatch: (msg: Msg) => send(msg) };
}

describe("a program defect in update", () => {
  it("is not a failed command: update runs once for the answer and the failure message is never made", async () => {
    const { host, updates, dispatch } = start();
    dispatch({ type: "ask", command: { type: "defect" } });
    host.settle();
    await assert.rejects(host.idle(), /update bug on answer/);
    assert.deepEqual(updates, ["ask", "answer"]);
    assert.equal(host.drawn, "");
    const errors = host.takeTaskErrors();
    assert.equal(errors.length, 1, "the host was told the command's task threw");
    assert.match(String((errors[0] as Error).message), /update bug on answer/);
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

/** Settles the host and keeps what it throws, so a test can count the throws instead of stopping at the first. */
function settleKeepingFailures(host: { settle: () => void }, failures: unknown[]): void {
  try {
    host.settle();
  } catch (error) {
    failures.push(error);
  }
}

describe("a source whose start sends a message that update throws on", () => {
  it("is started once however often the loop settles, and the error of the message still comes out", () => {
    const { host, started, dispatch } = start({ flaky: { type: "boom" } });
    const failures: unknown[] = [];
    dispatch({ type: "watching", keys: ["flaky"] });
    settleKeepingFailures(host, failures);
    for (const text of ["a", "b"]) {
      dispatch({ type: "add", text });
      settleKeepingFailures(host, failures);
    }
    assert.deepEqual(started, ["flaky"]);
    assert.equal(failures.length, 1, "only the start's message threw");
    assert.match(String((failures[0] as Error).message), /update bug on boom/);
    assert.equal(host.drawn, "a,b");
  });

  it("is stopped once when the program drops it", () => {
    const { host, started, stopped, dispatch } = start({ flaky: { type: "boom" } });
    const failures: unknown[] = [];
    dispatch({ type: "watching", keys: ["flaky"] });
    settleKeepingFailures(host, failures);
    dispatch({ type: "unwatch", key: "flaky" });
    settleKeepingFailures(host, failures);
    settleKeepingFailures(host, failures);
    assert.deepEqual(started, ["flaky"]);
    assert.deepEqual(stopped, ["flaky"]);
  });

  it("is stopped once when the view closes", () => {
    const { host, started, stopped, dispatch } = start({ flaky: { type: "boom" } });
    const failures: unknown[] = [];
    dispatch({ type: "watching", keys: ["flaky"] });
    settleKeepingFailures(host, failures);
    host.close();
    assert.deepEqual(started, ["flaky"]);
    assert.deepEqual(stopped, ["flaky"]);
  });
});

describe("a source whose start sends a message that update accepts", () => {
  it("delivers the message, started once and stopped when it is dropped", () => {
    const { host, started, stopped, dispatch } = start({ greeter: { type: "add", text: "hello" } });
    dispatch({ type: "watching", keys: ["greeter"] });
    host.settle();
    assert.equal(host.drawn, "hello");
    assert.deepEqual(started, ["greeter"]);
    dispatch({ type: "unwatch", key: "greeter" });
    host.settle();
    assert.deepEqual(stopped, ["greeter"]);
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
    dispatch({ type: "ask", command: { type: "echo" } });
    host.settle();
    host.advance(100);
    assert.equal(host.notifies, 2);
    host.advance(99);
    await host.idle();
    assert.equal(host.notifies, 2);
    assert.ok(!updates.includes("echoed"), "the command waited while a render could still come");
    host.advance(1);
    await host.idle();
    assert.equal(host.notifies, 3);
    assert.ok(updates.includes("echoed"), "the command ran once the third notify drew nothing");
  });

  it("counts the unanswered notifies from zero after a render: a later command waits again until three go unanswered", async () => {
    const { host, updates, dispatch } = start();
    host.dropNotifies(1_000_000);
    dispatch({ type: "add", text: "a" });
    host.settle();
    host.advance(200);
    assert.equal(host.notifies, 3, "three notifies went unanswered");
    host.render();
    dispatch({ type: "add", text: "b" });
    dispatch({ type: "ask", command: { type: "echo" } });
    host.settle();
    await host.idle();
    assert.equal(host.notifies, 4, "the first notify after the render");
    assert.ok(
      !updates.includes("echoed"),
      "the command waits for a render, as the first notify after the render is unanswered",
    );
    host.advance(100);
    await host.idle();
    assert.equal(host.notifies, 5);
    assert.ok(!updates.includes("echoed"), "two unanswered notifies are not enough");
    host.advance(100);
    await host.idle();
    assert.equal(host.notifies, 6);
    assert.ok(updates.includes("echoed"), "the command ran after three notifies went unanswered again");
  });
});

describe("a redraw the host refuses with a throw", () => {
  it("does not come out of the dispatch, whose message is handled", () => {
    const { host, updates, dispatch } = start();
    host.refuseNotifies("no redraw now");
    dispatch({ type: "add", text: "a" });
    assert.deepEqual(updates, ["add"]);
  });

  it("is asked for again until the host takes one, and the view is drawn then", () => {
    const { host, dispatch } = start();
    host.refuseNotifies("no redraw now");
    dispatch({ type: "add", text: "a" });
    host.advance(1000);
    assert.equal(host.drawn, "");
    host.refuseNotifies(undefined);
    host.advance(2000);
    assert.equal(host.drawn, "a");
  });

  it("holds the commands only as long as a redraw that draws nothing does", async () => {
    const { host, updates, dispatch } = start();
    host.refuseNotifies("no redraw now");
    dispatch({ type: "add", text: "a" });
    dispatch({ type: "ask", command: { type: "echo" } });
    host.advance(199);
    await host.idle();
    assert.ok(!updates.includes("echoed"), "the command waited while a render could still come");
    host.advance(1);
    await host.idle();
    assert.ok(updates.includes("echoed"), "the command never ran");
  });

  it("is warned of once for each reason, and again after a draw", () => {
    const { host, dispatch } = start();
    const lines = (): readonly string[] => host.warnings;
    host.refuseNotifies("no redraw now");
    dispatch({ type: "add", text: "a" });
    host.advance(1000);
    assert.deepEqual(lines(), ["the host refused a redraw: no redraw now"]);
    host.refuseNotifies("the view is gone");
    host.advance(2000);
    assert.deepEqual(lines().slice(1), ["the host refused a redraw: the view is gone"]);
    host.render();
    dispatch({ type: "add", text: "b" });
    assert.deepEqual(lines().slice(2), ["the host refused a redraw: the view is gone"]);
  });
});

/** A program that logs every `add`; `starts` has the `start` body of the source each key watches, once `watching` names it. */
function logging(starts: Readonly<Record<string, (emit: (msg: Msg) => void) => void>>) {
  let send: (msg: Msg) => void = nobody;
  const program: Program<Model, Msg, Command> = {
    init: () => [{ log: [], watching: [] }, []],
    update: (model, msg) => step(model, msg, (next) => send(next)),
    subscriptions: (model): readonly Sub<Msg>[] =>
      model.watching.map((key) => ({
        key,
        kind: "source" as const,
        start: (emit: (msg: Msg) => void) => {
          starts[key]?.(emit);
          return () => {};
        },
      })),
    view: (model, ctx) => {
      send = ctx.dispatch;
      return model.log.join(",");
    },
  };
  const host = mountOnScriptedHost(program, {
    adapters: { echo: (): Msg => ({ type: "echoed" }), defect: (): Msg => ({ type: "answer" }) },
    commandFailed: (): Msg => ({ type: "failed", why: "" }),
  });
  host.settle();
  return { host, watch: (keys: readonly string[]) => send({ type: "watching", keys }) };
}

describe("a source whose start sends messages", () => {
  it("still delivers the messages sent before it throws and every one sent later, and the error of start comes out", () => {
    let later: (msg: Msg) => void = nobody;
    const { host, watch } = logging({
      broken: (emit) => {
        later = emit;
        emit({ type: "add", text: "x" });
        throw new Error("start failed");
      },
    });
    watch(["broken"]);
    assert.throws(() => host.settle(), /start failed/);
    host.render();
    assert.equal(host.drawn, "x");
    later({ type: "add", text: "late" });
    host.render();
    assert.equal(host.drawn, "x,late");
  });

  it("delivers the two messages it sends and does not throw, in the order they were sent", () => {
    const { host, watch } = logging({
      pair: (emit) => {
        emit({ type: "add", text: "first" });
        emit({ type: "add", text: "second" });
      },
    });
    watch(["pair"]);
    host.settle();
    assert.equal(host.drawn, "first,second");
  });
});
