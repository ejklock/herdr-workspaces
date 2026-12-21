// Test design: starting a program from script code, under a host whose `View` runs `init` when script code constructs a view.
//
// | Case                    | Scenario                                                         | Asserts                                                            |
// | copy draws              | `startProgram` is called in a hosted init and the host draws     | the copy draws the program's view                                  |
// | copy closes             | the copy has a running source and a tick, and is closed          | the source stopped and no timer is left                            |
// | started once            | `startProgram` is given `started`                                | it ran once with the host's context, before the first command      |
// | one loop per copy       | `mountEachCopy`'s class is constructed in a hosted init          | one `start`, one program `init`, one `started`, and it draws       |
// | each copy its own       | two copies of the class are constructed in hosted inits          | each copy counts its own runs                                      |
// | a root made by the host | `mountEachCopy`'s class is the root the scripted host creates    | one `start` and one program `init`                                 |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ScriptedHost } from "@herdr-ade/view-program/testing";
import { mountEachCopy, programDelegate, startProgram } from "@herdr-ade/view-program";
import type { ProgramCopy } from "@herdr-ade/view-program";
import type { AsyncContext, Context, Element, Entity } from "gpui-kit";
import { INITIAL, makeRig } from "./support.ts";
import type { Command, Model, Msg } from "./support.ts";

// Importing the testing entry registered the resolve hook, so this loads the recording stand-in and not the host's kit.
const { View } = await import("gpui-kit");

const failed = (): Msg => ({ type: "same" });

describe("a program started as a plain copy", () => {
  /** A root view that starts the program as a plain copy, as a delegating view does, and hands its draw and its close to it. */
  function rootOf(start: (props: Record<string, unknown> | undefined, cx: AsyncContext) => ProgramCopy) {
    let copy: ProgramCopy | undefined;
    return class extends View {
      override init(props: Record<string, unknown> | undefined, cx: AsyncContext): void {
        copy = start(props, cx);
      }
      render(): Element | Entity | string {
        return copy?.render() ?? "";
      }
      override close(): void {
        copy?.close();
      }
    };
  }

  it("draws what the program's view draws", () => {
    const rig = makeRig();
    const program = { ...rig.program, init: () => [{ ...INITIAL, log: ["one", "two"] }, []] as const };
    const Root = rootOf((props, cx) =>
      startProgram(program, { adapters: rig.adapters, commandFailed: failed, warn: () => {} }, props, cx),
    );
    const host = new ScriptedHost(Root as never, undefined, {}, []);
    host.settle();
    assert.equal(host.drawn, "one,two");
  });

  it("stops its sources and its timers when it is closed", () => {
    const rig = makeRig();
    const program = { ...rig.program, init: () => [{ ...INITIAL, watching: true, ticking: true }, []] as const };
    const Root = rootOf((props, cx) =>
      startProgram(program, { adapters: rig.adapters, commandFailed: failed, warn: () => {} }, props, cx),
    );
    const host = new ScriptedHost(Root as never, undefined, {}, []);
    host.settle();
    assert.equal(rig.outside.started, 1);
    assert.equal(host.activeTimers, 1);
    host.close();
    assert.equal(rig.outside.stopped, 1);
    assert.equal(host.activeTimers, 0);
  });

  it("calls `started` once with the host's context, before the loop runs its first command", () => {
    const rig = makeRig();
    const program: typeof rig.program = {
      ...rig.program,
      init: () => [INITIAL, [{ type: "echo", text: "first" }]],
    };
    const contexts: AsyncContext[] = [];
    const Root = rootOf((props, cx) =>
      startProgram(
        program,
        {
          adapters: rig.adapters,
          commandFailed: failed,
          warn: () => {},
          started: (startedCx) => {
            rig.events.push("started");
            contexts.push(startedCx);
          },
        },
        props,
        cx,
      ),
    );
    const host = new ScriptedHost(Root as never, undefined, {}, []);
    host.settle();
    assert.equal(contexts.length, 1);
    assert.equal(typeof contexts[0]?.timer.after, "function");
    assert.deepEqual(
      rig.events.filter((event) => event === "started" || event === "run echo first"),
      ["started", "run echo first"],
    );
  });
});

describe("a delegate that runs one program", () => {
  /** A root that constructs the delegate in its own init and calls `init` once, as a delegating view does. */
  function delegating(Delegate: ReturnType<typeof programDelegate>) {
    let delegate: InstanceType<typeof Delegate> | undefined;
    return class extends View {
      override init(props: Record<string, unknown> | undefined, cx: AsyncContext): void {
        delegate = new Delegate();
        delegate.init?.(props, cx);
      }
      render(cx: Context): Element | Entity | string {
        return delegate?.render(cx) ?? "";
      }
      override close(cx: AsyncContext): void {
        void delegate?.close?.(cx);
      }
    };
  }

  it("starts one program when its host constructs it and calls init, draws it and stops its source on close", () => {
    const rig = makeRig();
    const program = { ...rig.program, init: () => [{ ...INITIAL, log: ["shown"], watching: true }, []] as const };
    const Role = programDelegate("the role", (props, cx) =>
      startProgram(program, { adapters: rig.adapters, commandFailed: failed, warn: () => {} }, props, cx),
    );
    const host = new ScriptedHost(delegating(Role) as never, undefined, {}, []);
    host.settle();
    assert.equal(host.drawn, "shown");
    assert.equal(rig.outside.started, 1);
    host.close();
    assert.equal(rig.outside.stopped, 1);
  });

  it("refuses to draw before the host started it", () => {
    const Role = programDelegate("the role", () => ({ render: () => "", close: () => {} }));
    assert.throws(() => new Role().render({} as never), /the role was drawn before the host started it/);
  });
});

describe("the view class made for each copy, constructed from script code", () => {
  type Counts = { starts: number; inits: number; started: number; runs: number[] };

  /** What one `start` makes: a program that counts its `init`, its `started` and the runs of its command, in a closure of its own. */
  function counting(counts: Counts) {
    return () => {
      counts.starts += 1;
      let runs = 0;
      counts.runs.push(0);
      const mine = counts.runs.length - 1;
      return {
        program: {
          init: (): [Model, Command[]] => {
            counts.inits += 1;
            return [INITIAL, [{ type: "echo", text: "x" }]];
          },
          update: (model: Model): [Model, Command[]] => [model, []],
          view: (model: Model) => `runs ${model.log.length}`,
          subscriptions: () => [],
        },
        options: {
          adapters: {
            ...makeRig().adapters,
            echo: () => {
              runs += 1;
              counts.runs[mine] = runs;
              return { type: "same" as const };
            },
          },
          commandFailed: failed,
          warn: () => {},
          started: () => {
            counts.started += 1;
          },
        },
      };
    };
  }

  /** A root that constructs the copy's class from its own init, as a delegating view does, and draws it. */
  function constructing(
    Copy: new () => { render(cx: Context): Element | Entity | string; close?(cx: AsyncContext): void },
  ) {
    let copy: InstanceType<typeof Copy> | undefined;
    return class extends View {
      override init(): void {
        copy = new Copy();
      }
      render(cx: Context): Element | Entity | string {
        return copy?.render(cx) ?? "";
      }
    };
  }

  it("starts exactly one loop for the copy: one start, one program init, one started", async () => {
    const counts: Counts = { starts: 0, inits: 0, started: 0, runs: [] };
    const Root = constructing(mountEachCopy(View, counting(counts)));
    const host = new ScriptedHost(Root as never, undefined, {}, []);
    host.settle();
    await host.idle();
    assert.deepEqual({ ...counts, runs: undefined }, { starts: 1, inits: 1, started: 1, runs: undefined });
    assert.equal(host.drawn, "runs 0");
    assert.deepEqual(counts.runs, [1]);
  });

  it("gives two copies nothing in common: each counts its own command runs", async () => {
    const counts: Counts = { starts: 0, inits: 0, started: 0, runs: [] };
    const Copy = mountEachCopy(View, counting(counts));
    const first = new ScriptedHost(constructing(Copy) as never, undefined, {}, []);
    const second = new ScriptedHost(constructing(Copy) as never, undefined, {}, []);
    first.settle();
    second.settle();
    await first.idle();
    await second.idle();
    assert.deepEqual(counts.runs, [1, 1]);
    assert.equal(counts.starts, 2);
    assert.equal(counts.inits, 2);
  });

  it("starts exactly one loop for a root the scripted host creates itself", async () => {
    const counts: Counts = { starts: 0, inits: 0, started: 0, runs: [] };
    const host = new ScriptedHost(mountEachCopy(View, counting(counts)), undefined, {}, []);
    host.settle();
    await host.idle();
    assert.deepEqual({ ...counts, runs: undefined }, { starts: 1, inits: 1, started: 1, runs: undefined });
  });
});
