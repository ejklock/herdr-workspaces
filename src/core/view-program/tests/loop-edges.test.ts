import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { reading } from "@herdr-ade/view-program";
import type { Program } from "@herdr-ade/view-program";
import { mountOnScriptedHost } from "@herdr-ade/view-program/testing";
import { makeRig } from "./support.ts";
import type { Command, Msg } from "./support.ts";

/** What `send` is until the view has drawn once and handed over the real one. */
function nobody(): void {}

type Pair = { readonly a: number | null; readonly b: number | null };
type PairMsg = { readonly type: "a"; readonly value: number } | { readonly type: "b"; readonly value: number };

/** A program whose second reading is wanted only once the first has been read. */
const pairs: Program<Pair, PairMsg> = {
  init: () => [{ a: null, b: null }, []],
  update: (model, msg) => [msg.type === "a" ? { ...model, a: msg.value } : { ...model, b: msg.value }, []],
  subscriptions: (model) => [
    reading(
      "a",
      () => 1,
      (value): PairMsg => ({ type: "a", value }),
    ),
    ...(model.a === null
      ? []
      : [
          reading(
            "b",
            () => 2,
            (value): PairMsg => ({ type: "b", value }),
          ),
        ]),
  ],
  view: (model) => `a:${model.a} b:${model.b}`,
};

describe("the readings of one render", () => {
  it("include a reading that the model wants only after an earlier reading changed it", () => {
    const host = mountOnScriptedHost(pairs, {
      adapters: {},
      commandFailed: (): PairMsg => ({ type: "a", value: -1 }),
    });
    host.settle();
    assert.equal(host.drawn, "a:1 b:2");
    assert.equal(host.renders, 1);
  });

  it("refuse two subscriptions that share a key", () => {
    const clash: Program<number, never> = {
      init: () => [0, []],
      update: (model) => [model, []],
      subscriptions: () => [
        { key: "same", kind: "tick", ms: 10, toMsg: () => 0 as never },
        { key: "same", kind: "tick", ms: 20, toMsg: () => 0 as never },
      ],
      view: () => "",
    };
    assert.throws(() => mountOnScriptedHost(clash, { adapters: {}, commandFailed: () => 0 as never }), {
      message: 'two subscriptions share the key "same"',
    });
  });
});

describe("a tick", () => {
  it("that finds nothing to tell runs no update, and the next one that does runs one", () => {
    const told: (number | undefined)[] = [undefined, undefined, 7];
    const updates: number[] = [];
    const program: Program<number, number> = {
      init: () => [0, []],
      update: (_model, msg) => {
        updates.push(msg);
        return [msg, []];
      },
      subscriptions: () => [{ key: "tick", kind: "tick", ms: 10, toMsg: () => told.shift() }],
      view: (model) => String(model),
    };
    const host = mountOnScriptedHost(program, { adapters: {}, commandFailed: () => -1 });
    host.settle();
    host.advance(20);
    host.settle();
    assert.deepEqual([updates, host.renders], [[], 1]);
    host.advance(10);
    host.settle();
    assert.deepEqual([updates, host.drawn], [[7], "7"]);
  });
});

describe("the handles of a program", () => {
  it("are made once, when the view starts, and given to every render", () => {
    let made = 0;
    const seen: object[] = [];
    const program: Program<number, never, { readonly type: string }, { readonly focus: object }> = {
      init: () => [0, []],
      update: (model) => [model, []],
      subscriptions: () => [],
      handles: () => {
        made += 1;
        return { focus: {} };
      },
      view: (_model, ctx) => {
        seen.push(ctx.handles.focus);
        return "";
      },
    };
    const host = mountOnScriptedHost(program, { adapters: {}, commandFailed: () => 0 as never });
    host.settle();
    host.invalidate();
    host.settle();
    assert.equal(made, 1);
    assert.equal(seen.length, 2);
    assert.equal(seen[0], seen[1]);
  });
});

describe("a closed mod", () => {
  it("ignores a message sent after the host closed it, and closing twice is harmless", () => {
    const rig = makeRig();
    let send: (msg: Msg) => void = nobody;
    const program: Program<ReturnType<typeof rig.program.init>[0], Msg, Command> = {
      ...rig.program,
      view: (model, ctx) => {
        send = ctx.dispatch;
        return rig.program.view(model, ctx);
      },
    };
    const host = mountOnScriptedHost(program, {
      adapters: rig.adapters,
      commandFailed: (cmd): Msg => ({ type: "failed", command: cmd.type, why: "" }),
    });
    host.settle();
    host.close();
    host.close();
    rig.events.length = 0;
    send({ type: "add", text: "late" });
    host.settle();
    assert.deepEqual(rig.events, []);
  });
});
