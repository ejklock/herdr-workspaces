// The adapters of the scroll's commands, over a session, a screen and a clock that are fakes: what each command tells
// them, what it answers, and a host that throws ending in no throw. No command moves the area: the draw does.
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
  const host: { broken: string | undefined } = { broken: undefined };
  const does = (what: unknown): void => {
    if (host.broken !== undefined) throw new Error(host.broken);
    told.push(what);
  };
  const deps: ScrollDeps = {
    session: {
      loadEarlier: () => does(["loadEarlier"]),
      awaitSent: (sentAt) => does(["awaitSent", sentAt]),
    },
    screen: { askRecheckDraw: () => does(["recheckDraw"]) },
    sleep: clock.sleep,
    report: (line) => void lines.push(line),
  };
  return { adapters: scrollAdapters(deps), deps, told, lines, clock, host };
}

const loadEarlier = { type: "scroll.loadEarlier", anchor: 4 } as const;
const earlierAsked = { type: "scroll", msg: { type: "earlierAsked", anchor: 4 } };
const entranceStarted = { type: "scroll", msg: { type: "entranceStarted" } };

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

describe("the session told when the messages not yet shown were sent", () => {
  const awaitSent = { type: "scroll.awaitSent", sentAt: [1000, 2000] } as const;

  it("is told once, with the times, and nothing is answered", () => {
    const { adapters, told } = mounted();
    assert.equal(adapters["scroll.awaitSent"](awaitSent), undefined);
    assert.deepEqual(told, [["awaitSent", [1000, 2000]]]);
  });

  it("throws nothing when the session throws, and writes why", () => {
    const { adapters, lines, host } = mounted();
    host.broken = "closed";
    assert.equal(adapters["scroll.awaitSent"](awaitSent), undefined);
    assert.deepEqual(lines, ['The command "scroll.awaitSent" failed: Error: closed']);
  });
});

describe("the draw that carries a due recheck", () => {
  const drawRecheck = { type: "scroll.drawRecheck" } as const;

  it("is asked once, and nothing is answered", () => {
    const { adapters, told } = mounted();
    assert.equal(adapters["scroll.drawRecheck"](drawRecheck), undefined);
    assert.deepEqual(told, [["recheckDraw"]]);
  });

  it("throws nothing when the screen cannot be asked, and writes why", () => {
    const { adapters, lines, host } = mounted();
    host.broken = "closed";
    assert.equal(adapters["scroll.drawRecheck"](drawRecheck), undefined);
    assert.deepEqual(lines, ['The command "scroll.drawRecheck" failed: Error: closed']);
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

describe("a host that keeps throwing", () => {
  it("ends in no throw, and the reason is written once until it changes", () => {
    const { adapters, told, lines, host } = mounted();
    const drawRecheck = { type: "scroll.drawRecheck" } as const;
    host.broken = "released";
    assert.doesNotThrow(() => adapters["scroll.drawRecheck"](drawRecheck));
    assert.doesNotThrow(() => adapters["scroll.drawRecheck"](drawRecheck));
    host.broken = "gone";
    adapters["scroll.drawRecheck"](drawRecheck);
    assert.deepEqual(told, []);
    assert.deepEqual(lines, [
      'The command "scroll.drawRecheck" failed: Error: released',
      'The command "scroll.drawRecheck" failed: Error: gone',
    ]);
  });
});
