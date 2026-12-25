// When a settled chat looks at the app in full, over glances and a clock the test sets.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { LookPace, SETTLED_LOOK_MS, type Glance } from "#chat-view/look-pace.ts";

/** The ticks, 100 ms apart, that found a full look due. */
const dueOf = (glances: readonly Glance[], from = 1_000): number[] => {
  const pace = new LookPace();
  return glances.flatMap((glance, tick) => (pace.due(glance, from + tick * 100) ? [tick] : []));
};

describe("a settled chat", () => {
  it("looks in full at its first two ticks, then every 500 ms while no glance moves", () => {
    assert.equal(SETTLED_LOOK_MS, 500);
    assert.deepEqual(dueOf(Array.from({ length: 14 }, () => ["t1", 3])), [0, 1, 6, 11]);
  });

  it("looks in full at the tick whose glance moved, whatever part of it did, and at the next", () => {
    const rest: Glance = ["t1", 3, undefined];
    for (const moved of [
      ["t2", 3, undefined],
      ["t1", 4, undefined],
      ["t1", 3, null],
    ] as const)
      assert.deepEqual(dueOf([rest, rest, rest, moved, moved, moved]), [0, 1, 3, 4]);
  });

  it("takes a value back where it was for a move as well", () => {
    assert.deepEqual(dueOf([[1], [1], [1], [2], [1], [1], [1]]), [0, 1, 3, 4, 5]);
  });

  it("compares a value that is no number with itself, and an object by identity", () => {
    const model = {};
    assert.deepEqual(
      dueOf([
        [Number.NaN, model],
        [Number.NaN, model],
        [Number.NaN, model],
      ]),
      [0, 1],
    );
    assert.deepEqual(dueOf([[model], [model], [model], [{}]]), [0, 1, 3]);
  });

  it("looks in full when the clock was set back, so it does not wait for the old time", () => {
    const pace = new LookPace();
    pace.due([], 10_000);
    pace.due([], 10_100);
    assert.equal(pace.due([], 10_200), false);
    assert.equal(pace.due([], 5_000), true);
    assert.equal(pace.due([], 5_100), false);
  });
});
