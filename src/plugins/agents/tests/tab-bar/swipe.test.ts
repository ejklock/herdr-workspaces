// How far a touchpad moves over the tab bar before a tab changes.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { NO_SWIPE, swiped } from "../../src/tab-bar/swipe.ts";

const NOW = 1_800_000_000_000;

/** The commands a run of moves gives, each move `every` ms after the one before. */
function commands(moves: readonly number[], every: number): (string | undefined)[] {
  let swipe = NO_SWIPE;
  return moves.map((pixels, at) => {
    const [next, command] = swiped(swipe, pixels, at === 0, NOW + at * every);
    swipe = next;
    return command;
  });
}

describe("a swipe over the tab bar", () => {
  it("changes one tab once it went 20 pixels, and no sooner", () => {
    assert.deepEqual(commands([-19], 10), [undefined]);
    assert.deepEqual(commands([-10, -10], 10), [undefined, "tab.next"]);
  });

  it("goes to the tab before when it moves the other way", () => {
    assert.deepEqual(commands([20], 10), ["tab.prev"]);
  });

  it("needs 60 more pixels for each tab after the first", () => {
    assert.deepEqual(commands([-20, -59, -1], 110), ["tab.next", undefined, "tab.next"]);
  });

  it("waits 100 ms between two tabs, so that each shows", () => {
    assert.deepEqual(commands([-20, -60, 0], 50), ["tab.next", undefined, "tab.next"]);
  });

  it("starts anew after a pause, and when it turns round", () => {
    assert.deepEqual(commands([-15, -15], 251), [undefined, undefined]);
    assert.deepEqual(commands([-15, 15], 10), [undefined, undefined]);
  });
});
