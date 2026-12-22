// The adapters of the scroll's commands, over a scroll handle, a session and a clock that are fakes: where each command
// takes the area, what it answers, and a host that throws ending in no throw.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ENTER_DELAY_MS } from "@herdr-ade/look";
import { scrollAdapters, type ScrollDeps } from "#adapters/scroll.ts";

/** A clock the test moves: a sleep ends once the time asked for has passed, and not before. */
function fakeClock() {
  let now = 0;
  const sleeping: { at: number; wake: () => void }[] = [];
  return {
    sleep: (ms: number) => new Promise<void>((wake) => void sleeping.push({ at: now + ms, wake })),
    advance: async (ms: number) => {
      now += ms;
      for (const sleeper of sleeping) if (sleeper.at <= now) sleeper.wake();
      await new Promise((resolve) => setImmediate(resolve));
    },
  };
}

/** The adapters over fakes that record what they were told, with the lines written to the log and what the host holds. */
function mounted() {
  const told: unknown[] = [];
  const lines: string[] = [];
  const clock = fakeClock();
  const host: { newest: number | undefined; broken: string | undefined } = { newest: 5, broken: undefined };
  const does = (what: unknown): void => {
    if (host.broken !== undefined) throw new Error(host.broken);
    told.push(what);
  };
  const deps: ScrollDeps = {
    session: { loadEarlier: () => does(["loadEarlier"]) },
    screen: {
      handle: () => ({ scroll_to_item: (index: number) => does(["scroll", index]) }),
      newestItem: () => host.newest,
      askDraw: () => void told.push(["draw"]),
    },
    sleep: clock.sleep,
    report: (line) => void lines.push(line),
  };
  return { adapters: scrollAdapters(deps), deps, told, lines, clock, host };
}

const toNewest = { type: "scroll.toNewest" } as const;
const loadEarlier = { type: "scroll.loadEarlier", anchor: 4 } as const;
const earlierAsked = { type: "scroll", msg: { type: "earlierAsked", anchor: 4 } };
const entranceStarted = { type: "scroll", msg: { type: "entranceStarted" } };

describe("the scroll to the newest row", () => {
  it("goes to the newest item there is when it runs, not when it was asked", () => {
    const { adapters, told, host } = mounted();
    host.newest = 3;
    adapters["scroll.toNewest"](toNewest);
    assert.deepEqual(told[0], ["scroll", 3]);
  });

  it("asks for the draw that lays it out, after the handle was asked", () => {
    const { adapters, told } = mounted();
    adapters["scroll.toNewest"](toNewest);
    assert.deepEqual(told, [["scroll", 5], ["draw"]]);
  });

  it("moves nothing while there is no conversation", () => {
    const { adapters, told, host } = mounted();
    host.newest = undefined;
    adapters["scroll.toNewest"](toNewest);
    assert.deepEqual(told, []);
  });
});

describe("the ask for earlier turns", () => {
  it("asks the session once and answers with the turn count it was asked at", () => {
    const { adapters, told } = mounted();
    assert.deepEqual(adapters["scroll.loadEarlier"](loadEarlier), earlierAsked);
    assert.deepEqual(told, [["loadEarlier"]]);
  });

  it("still answers when the session throws, and writes why", () => {
    const { adapters, lines, host } = mounted();
    host.broken = "closed";
    assert.deepEqual(adapters["scroll.loadEarlier"](loadEarlier), earlierAsked);
    assert.deepEqual(lines, ['The command "scroll.loadEarlier" failed: Error: closed']);
  });
});

describe("the wait before the turns that arrived enter", () => {
  it("answers once the delay has passed, and not one millisecond before", async () => {
    const { adapters, clock } = mounted();
    let answer: unknown;
    const entering = Promise.resolve(adapters["scroll.enter"]({ type: "scroll.enter" })).then((msg) => (answer = msg));
    await clock.advance(ENTER_DELAY_MS - 1);
    assert.equal(answer, undefined);
    await clock.advance(1);
    await entering;
    assert.deepEqual(answer, entranceStarted);
  });

  it("answers too when the wait fails", async () => {
    const { deps } = mounted();
    const adapters = scrollAdapters({ ...deps, sleep: () => Promise.reject(new Error("no timer")) });
    assert.deepEqual(await adapters["scroll.enter"]({ type: "scroll.enter" }), entranceStarted);
  });
});

describe("a scroll handle that throws", () => {
  it("ends in no throw, and the reason is written once until it changes", () => {
    const { adapters, told, lines, host } = mounted();
    host.broken = "released";
    assert.doesNotThrow(() => adapters["scroll.toNewest"](toNewest));
    assert.doesNotThrow(() => adapters["scroll.toNewest"](toNewest));
    host.broken = "gone";
    adapters["scroll.toNewest"](toNewest);
    assert.deepEqual(told, []);
    assert.deepEqual(lines, [
      'The command "scroll.toNewest" failed: Error: released',
      'The command "scroll.toNewest" failed: Error: gone',
    ]);
  });
});
