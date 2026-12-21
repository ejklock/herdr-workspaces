import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Program, SourceHost } from "@herdr-ade/view-program";
import { mountOnScriptedHost } from "@herdr-ade/view-program/testing";

type Model = { readonly log: readonly string[]; readonly watching: boolean };
type Msg =
  | { readonly type: "add"; readonly text: string }
  | { readonly type: "watching"; readonly on: boolean }
  | { readonly type: "askBoth" }
  | { readonly type: "askLater" }
  | { readonly type: "answered"; readonly text: string };
type Command = { readonly type: "close" } | { readonly type: "record" } | { readonly type: "later" };

/** What a test's source does when it starts: it gets a way to send text to the program and the host's `spawn`. */
type SourceBody = (send: (text: string) => void, host: SourceHost) => (() => void) | void;

/** Does nothing: what a hand-settled promise and a rig's dispatch do until the real one is set. */
function doNothing(): void {}

/** A promise a test settles by hand. */
function deferred(): { readonly promise: Promise<void>; readonly resolve: () => void } {
  let resolve: () => void = doNothing;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** Mounts a program that logs every `add` and runs `body` as the source it watches while `watching` is on. */
function mountWithSource(body: SourceBody) {
  const events: string[] = [];
  let send: (msg: Msg) => void = doNothing;
  const program: Program<Model, Msg, Command> = {
    init: () => [{ log: [], watching: false }, []],
    update: (model, msg) => {
      events.push(`update ${msg.type}`);
      switch (msg.type) {
        case "add":
          return [{ ...model, log: [...model.log, msg.text] }, []];
        case "answered":
          return [{ ...model, log: [...model.log, `answered:${msg.text}`] }, []];
        case "watching":
          return [{ ...model, watching: msg.on }, []];
        case "askBoth":
          return [model, [{ type: "close" }, { type: "record" }]];
        case "askLater":
          return [model, [{ type: "later" }]];
      }
    },
    subscriptions: (model) =>
      model.watching
        ? [
            {
              key: "watch",
              kind: "source",
              start: (emit, sourceHost) => body((text) => emit({ type: "add", text }), sourceHost) ?? (() => {}),
            },
          ]
        : [],
    view: (model, ctx) => {
      send = ctx.dispatch;
      return model.log.join(",");
    },
  };
  const closing: { current: () => void } = { current: () => {} };
  const later = deferred();
  const host = mountOnScriptedHost(program, {
    adapters: {
      close: () => {
        events.push("run close");
        closing.current();
      },
      record: () => {
        events.push("run record");
      },
      later: async (): Promise<Msg> => {
        events.push("run later");
        await later.promise;
        return { type: "answered", text: "late" };
      },
    },
    commandFailed: (cmd): Msg => ({ type: "add", text: `failed:${cmd.type}` }),
  });
  closing.current = () => host.close();
  host.settle();
  return { host, events, answerLater: later.resolve, dispatch: (msg: Msg) => send(msg) };
}

type Rig = ReturnType<typeof mountWithSource>;

function watch(rig: Rig): void {
  rig.dispatch({ type: "watching", on: true });
  rig.host.settle();
}

function stopWatching(rig: Rig): void {
  rig.dispatch({ type: "watching", on: false });
  rig.host.settle();
}

function drawn(rig: Rig): string {
  return String(rig.host.drawn);
}

function commandsRun(rig: Rig): string[] {
  return rig.events.filter((event) => event.startsWith("run "));
}

/** A `spawn` that fails until the source has started, then is the one the source was given. */
function spawnKeeper(): { readonly body: SourceBody; readonly spawn: SourceHost["spawn"] } {
  let given: SourceHost["spawn"] | undefined;
  return {
    body: (_send, { spawn }) => {
      given = spawn;
    },
    spawn: (body) => {
      if (given === undefined) throw new Error("the source has not started");
      return given(body);
    },
  };
}

const NEVER = () => new Promise<void>(() => {});

/** Makes a task cancel itself on the host and then throw, as a host whose cancel fails halfway would. */
function failCancel(task: ReturnType<SourceHost["spawn"]>, message: string): void {
  const cancel = task.cancel;
  Object.defineProperty(task, "cancel", {
    value: () => {
      cancel();
      throw new Error(message);
    },
  });
}

describe("a source that spawns host tasks", () => {
  it("delivers what a task sends after the messages the source held during start, in order", async () => {
    const gate = deferred();
    const rig = mountWithSource((send, { spawn }) => {
      send("held");
      spawn(async () => {
        await gate.promise;
        send("from task");
      });
    });
    watch(rig);
    assert.equal(rig.host.activeTasks, 1);
    gate.resolve();
    await rig.host.idle();
    assert.equal(drawn(rig), "held,from task");
  });

  it("cancels the still-running task when its key leaves the wanted set, and ignores what the task sends later", async () => {
    const gate = deferred();
    const rig = mountWithSource((send, { spawn }) => {
      spawn(async () => {
        await gate.promise;
        send("too late");
      });
    });
    watch(rig);
    assert.equal(rig.host.activeTasks, 1);
    stopWatching(rig);
    assert.equal(rig.host.activeTasks, 0);
    rig.events.length = 0;
    gate.resolve();
    await rig.host.idle();
    assert.deepEqual(rig.events, []);
  });

  it("cancels the task spawned during start when the view closes", () => {
    const rig = mountWithSource((_send, { spawn }) => {
      spawn(NEVER);
    });
    watch(rig);
    assert.equal(rig.host.activeTasks, 1);
    rig.host.close();
    assert.equal(rig.host.activeTasks, 0);
  });

  it("owns a task the source spawns after start has ended, and cancels it at close", () => {
    const keeper = spawnKeeper();
    const rig = mountWithSource(keeper.body);
    watch(rig);
    keeper.spawn(NEVER);
    assert.equal(rig.host.activeTasks, 1);
    rig.host.close();
    assert.equal(rig.host.activeTasks, 0);
  });

  it("starts no task once the source has stopped", () => {
    const keeper = spawnKeeper();
    const rig = mountWithSource(keeper.body);
    watch(rig);
    stopWatching(rig);
    let ran = false;
    const task = keeper.spawn(async () => {
      ran = true;
    });
    assert.equal(ran, false);
    assert.equal(task.is_done(), true);
    assert.equal(rig.host.activeTasks, 0);
  });

  it("cancels the tasks a source spawned before its start threw", () => {
    const rig = mountWithSource((_send, { spawn }) => {
      spawn(NEVER);
      throw new Error("start failed");
    });
    rig.dispatch({ type: "watching", on: true });
    assert.throws(() => rig.host.settle(), { message: "start failed" });
    assert.equal(rig.host.activeTasks, 0);
  });

  it("cancels its tasks even when its own stop throws, and the error the caller gets is the stop's", () => {
    const rig = mountWithSource((_send, { spawn }) => {
      spawn(NEVER);
      spawn(NEVER);
      return () => {
        throw new Error("stop failed");
      };
    });
    watch(rig);
    assert.equal(rig.host.activeTasks, 2);
    assert.throws(() => stopWatching(rig), { message: "stop failed" });
    assert.equal(rig.host.activeTasks, 0);
  });

  it("gives the error of its stop, not of a cancel, when both throw", () => {
    const rig = mountWithSource((_send, { spawn }) => {
      failCancel(spawn(NEVER), "cancel failed");
      return () => {
        throw new Error("stop failed");
      };
    });
    watch(rig);
    assert.throws(() => stopWatching(rig), { message: "stop failed" });
    assert.equal(rig.host.activeTasks, 0);
  });

  it("cancels every other task when one cancel throws, rethrows the first error and still runs its stop", () => {
    let stopped = false;
    const rig = mountWithSource((_send, { spawn }) => {
      failCancel(spawn(NEVER), "first cancel failed");
      failCancel(spawn(NEVER), "second cancel failed");
      spawn(NEVER);
      return () => {
        stopped = true;
      };
    });
    watch(rig);
    assert.equal(rig.host.activeTasks, 3);
    assert.throws(() => stopWatching(rig), { message: "first cancel failed" });
    assert.equal(rig.host.activeTasks, 0);
    assert.equal(stopped, true);
  });

  it("gives a key wanted again after a stop its own task set, while the old handle starts nothing", () => {
    const handles: SourceHost["spawn"][] = [];
    const rig = mountWithSource((_send, { spawn }) => {
      handles.push(spawn);
      spawn(NEVER);
    });
    watch(rig);
    stopWatching(rig);
    assert.equal(rig.host.activeTasks, 0);
    watch(rig);
    assert.equal(handles.length, 2);
    assert.equal(rig.host.activeTasks, 1);
    const stale = handles[0]?.(NEVER);
    assert.equal(stale?.is_done(), true);
    assert.equal(rig.host.activeTasks, 1);
    rig.host.close();
    assert.equal(rig.host.activeTasks, 0);
  });

  it("fails a task that rejects, so idle throws its error, and the loop keeps running other messages", async () => {
    const rig = mountWithSource((_send, { spawn }) => {
      spawn(async () => {
        throw new Error("source task broke");
      });
    });
    watch(rig);
    await assert.rejects(rig.host.idle(), { message: "source task broke" });
    rig.dispatch({ type: "add", text: "still running" });
    rig.host.settle();
    assert.equal(drawn(rig), "still running");
  });

  it("hands over a rejection the test took, and idle no longer fails", async () => {
    const rig = mountWithSource((_send, { spawn }) => {
      spawn(async () => {
        throw new Error("source task broke");
      });
    });
    watch(rig);
    await rig.host.idle().catch(() => {});
    assert.deepEqual(rig.host.takeTaskErrors(), [new Error("source task broke")]);
    await rig.host.idle();
  });

  it("works unchanged for a source that ignores the host argument", () => {
    const rig = mountWithSource((send) => {
      send("plain");
    });
    watch(rig);
    assert.equal(drawn(rig), "plain");
    assert.equal(rig.host.activeTasks, 0);
  });
});

describe("a command batched before the view closed", () => {
  it("is not run when an earlier command of the same batch closed the view", () => {
    const rig = mountWithSource(() => {});
    rig.dispatch({ type: "askBoth" });
    rig.host.settle();
    assert.deepEqual(commandsRun(rig), ["run close"]);
  });

  it("is not run when the view closes before the flush timer fires", () => {
    const rig = mountWithSource(() => {});
    rig.dispatch({ type: "askBoth" });
    rig.host.close();
    rig.host.settle();
    assert.deepEqual(commandsRun(rig), []);
  });

  it("sends nothing to update when its adapter resolves after the view closed", async () => {
    const rig = mountWithSource(() => {});
    rig.dispatch({ type: "askLater" });
    rig.host.settle();
    assert.deepEqual(commandsRun(rig), ["run later"]);
    rig.host.close();
    rig.events.length = 0;
    rig.answerLater();
    await rig.host.idle();
    assert.deepEqual(rig.events, []);
  });
});
