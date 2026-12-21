import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { AsyncContext, Entity } from "gpui-kit";
import type { Program } from "@herdr-ade/view-program";
import { mountOnScriptedHost } from "@herdr-ade/view-program/testing";

/** What the view does while it draws; a test sets it to make one host call there. */
type InRender = { run: () => void };

/**
 * The root context as a mod uses it. The kit's typings declare `new` as a construct signature, which a context cannot
 * be called through, so the test types the method the host documents.
 */
type RootContext = AsyncContext & { readonly new: (Class: unknown) => Entity };

/** A view that hands its test the root context, and runs `inRender.run` at the start of each draw. */
function start() {
  const inRender: InRender = { run: () => {} };
  const held: { cx: RootContext | null } = { cx: null };
  const program: Program<null, never, { readonly type: string }, null> = {
    init: () => [null, []],
    update: (model) => [model, []],
    subscriptions: () => [],
    handles: (cx) => {
      held.cx = cx as RootContext;
      return null;
    },
    view: () => {
      inRender.run();
      return "";
    },
  };
  const host = mountOnScriptedHost(program, { adapters: {}, commandFailed: () => null as never });
  host.settle();
  const cx = held.cx;
  if (cx === null) throw new Error("the view did not receive the root context");
  return { host, cx, inRender };
}

/** What `cx.new` is given as the child's class; the scripted host never constructs it. */
const Child = { name: "child view" };

describe("the scripted host during a render", () => {
  it("refuses cx.notify", () => {
    const { host, cx, inRender } = start();
    inRender.run = () => cx.notify();
    assert.throws(() => host.render(), { message: "cx.notify() is refused during render" });
  });

  it("refuses cx.new, and offers it outside a render", () => {
    const { host, cx, inRender } = start();
    cx.new(Child);
    inRender.run = () => void cx.new(Child);
    assert.throws(() => host.render(), { message: "cx.new() is refused during render" });
  });

  it("refuses entity.set_props, and takes it outside a render", () => {
    const { host, cx, inRender } = start();
    const child = cx.new(Child);
    child.set_props({});
    inRender.run = () => child.set_props({});
    assert.throws(() => host.render(), { message: "entity.set_props() is refused during render" });
  });

  it("accepts cx.timer.after, and runs its callback outside the render", () => {
    const { host, cx, inRender } = start();
    let fired = false;
    inRender.run = () => {
      cx.timer.after(0, () => {
        fired = true;
      });
    };
    host.render();
    assert.equal(fired, false, "the callback did not run inside the render");
    host.settle();
    assert.equal(fired, true);
  });

  it("runs the first part of a spawned task in the render, where a host call is refused", () => {
    const { host, cx, inRender } = start();
    const phases: string[] = [];
    inRender.run = () => {
      cx.spawn(() => {
        phases.push(cx.phase());
        cx.notify();
      });
    };
    assert.throws(() => host.render(), { message: "cx.notify() is refused during render" });
    assert.deepEqual(phases, ["render"]);
  });

  it("refuses cx.new and entity.set_props from the first part of a spawned task", () => {
    const { host, cx, inRender } = start();
    const child = cx.new(Child);
    inRender.run = () => void cx.spawn(() => cx.new(Child));
    assert.throws(() => host.render(), { message: "cx.new() is refused during render" });
    inRender.run = () => void cx.spawn(() => child.set_props({}));
    assert.throws(() => host.render(), { message: "entity.set_props() is refused during render" });
  });

  it("runs the first part of a task spawned outside a render in the task phase, where a host call is accepted", () => {
    const { host, cx } = start();
    const phases: string[] = [];
    cx.spawn(() => {
      phases.push(cx.phase());
      cx.notify();
    });
    assert.deepEqual(phases, ["task"]);
    host.settle();
  });
});

describe("a task of the scripted host that throws", () => {
  it("fails idle, so a test sees a program defect the task would otherwise swallow", async () => {
    const { host, cx } = start();
    cx.spawn(() => Promise.reject(new Error("task failed")));
    await assert.rejects(host.idle(), { message: "task failed" });
  });

  it("fails idle for an async body that a host call refused in a render", async () => {
    const { host, cx, inRender } = start();
    inRender.run = () => {
      cx.spawn(async () => {
        cx.notify();
      });
    };
    host.render();
    await assert.rejects(host.idle(), { message: "cx.notify() is refused during render" });
  });

  it("lets idle pass once the test has taken the error, and hands the error over once", async () => {
    const { host, cx } = start();
    cx.spawn(() => Promise.reject(new Error("task failed")));
    await assert.rejects(host.idle(), { message: "task failed" });
    const errors = host.takeTaskErrors();
    assert.equal(errors.length, 1);
    assert.equal((errors[0] as Error).message, "task failed");
    await host.idle();
    assert.deepEqual(host.takeTaskErrors(), []);
  });

  it("fails idle with the first error the test has not taken", async () => {
    const { host, cx } = start();
    cx.spawn(() => Promise.reject(new Error("first")));
    await assert.rejects(host.idle(), { message: "first" });
    host.takeTaskErrors();
    cx.spawn(() => Promise.reject(new Error("second")));
    await assert.rejects(host.idle(), { message: "second" });
  });

  it("is thrown by spawn when its first part refuses synchronously, and leaves idle passing", async () => {
    const { host, cx, inRender } = start();
    inRender.run = () => void cx.spawn(() => cx.notify());
    assert.throws(() => host.render(), { message: "cx.notify() is refused during render" });
    inRender.run = () => {};
    await host.idle();
    assert.deepEqual(host.takeTaskErrors(), []);
  });
});

/** Starts a sleep of `ms` and gives whether it has resolved. */
function sleeping(cx: AsyncContext, ms: number): { readonly done: () => boolean } {
  let resolved = false;
  void cx.sleep(ms).then(() => {
    resolved = true;
    return undefined;
  });
  return { done: () => resolved };
}

describe("the scripted host's sleep", () => {
  it("does not resolve one millisecond before its wait is over, and resolves when it is", async () => {
    const { host, cx } = start();
    const wait = sleeping(cx, 100);
    host.advance(99);
    await host.idle();
    assert.equal(wait.done(), false);
    host.advance(1);
    await host.idle();
    assert.equal(wait.done(), true);
  });

  it("keeps each sleep on its own wait", async () => {
    const { host, cx } = start();
    const short = sleeping(cx, 10);
    const long = sleeping(cx, 50);
    host.advance(10);
    await host.idle();
    assert.deepEqual([short.done(), long.done()], [true, false]);
    host.advance(40);
    await host.idle();
    assert.equal(long.done(), true);
  });
});
