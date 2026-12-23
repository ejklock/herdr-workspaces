// The adapter that makes and lets go of the small views of the words that move with the clock, over slots whose views are
// fakes: what it answers, and a view that cannot be made ending in no throw.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { clocksAdapters } from "#adapters/clocks.ts";
import { ClockSlots } from "#ui/clocks/slots.ts";

const settle = { type: "clocks.settle" } as const;
const made = { type: "clocksMade" };

/** The adapter over slots, with the words of every view made, the releases, the lines logged and why the next views fail. */
function mounted() {
  const clocks = new ClockSlots<{ release(): boolean }>();
  const words: string[] = [];
  const lines: string[] = [];
  const host: { releases: number; failsAt: string | undefined; why: string } = {
    releases: 0,
    failsAt: undefined,
    why: "no view",
  };
  const adapters = clocksAdapters({
    clocks,
    make: (read) => {
      if (read() === host.failsAt) throw new Error(host.why);
      words.push(read());
      return { release: () => (host.releases += 1) > 0 };
    },
    report: (line) => void lines.push(line),
  });
  const draw = (...places: string[]): void => {
    clocks.begin();
    for (const place of places) clocks.slot(place, () => place);
    clocks.end();
  };
  return { run: () => adapters["clocks.settle"](settle), draw, words, lines, host };
}

describe("the small views of the words that move with the clock", () => {
  it("are made for the places drawn, which it answers, so the chat draws them", () => {
    const { run, draw, words, lines } = mounted();
    draw("card", "agent");
    assert.deepEqual(run(), made);
    assert.deepEqual(words, ["card", "agent"]);
    assert.deepEqual(lines, []);
  });

  it("are let go of for the places drawn no more, which asks for no draw", () => {
    const { run, draw, host } = mounted();
    draw("card", "agent");
    run();
    draw("card");
    assert.equal(run(), undefined);
    assert.equal(host.releases, 1);
  });

  it("answers nothing when the places drawn all have theirs", () => {
    const { run, draw, words } = mounted();
    draw("card");
    run();
    assert.equal(run(), undefined);
    assert.deepEqual(words, ["card"]);
  });

  it("answers those made before one that cannot be, and writes why once until the reason changes", () => {
    const { run, draw, words, lines, host } = mounted();
    host.failsAt = "agent";
    draw("card", "agent");
    assert.deepEqual(run(), made);
    assert.equal(run(), undefined);
    assert.deepEqual(words, ["card"]);
    assert.deepEqual(lines, ['The command "clocks.settle" failed: Error: no view']);
    host.why = "closed";
    run();
    assert.equal(lines.length, 2);
    host.failsAt = undefined;
    assert.deepEqual(run(), made);
    assert.deepEqual(words, ["card", "agent"]);
  });
});
