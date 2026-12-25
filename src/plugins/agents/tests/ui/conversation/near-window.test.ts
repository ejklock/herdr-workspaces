// Which items of a scroll area a draw builds, and the heights the spaces in place of the others take, from the heights the
// layout gave them: an item far from the screen leaves only once its height is at rest, and comes back at that height.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { NearWindow, REST_MS, type Around, type WindowItem, type WindowPart } from "#ui/conversation/near-window.ts";

const HEIGHT = 100;
const GAP = 10;
const VIEWPORT = 200;

const itemsOf = (count: number): WindowItem[] =>
  Array.from({ length: count }, (_, at) => ({ id: `t${at}`, of: { at } }));

/** An area over a window, laid out by hand, with a clock of its own. */
function area(count: number) {
  const window = new NearWindow();
  const state = { items: itemsOf(count), stamp: "wide", now: 1000, moving: new Set<string>() };
  const draw = (around: Around): readonly WindowPart[] =>
    window.draw(state.items, {
      around,
      viewport: VIEWPORT,
      gap: GAP,
      stamp: state.stamp,
      now: state.now,
      moves: (index) => state.moving.has(state.items[index]?.id ?? ""),
    });
  const measure = (parts: readonly WindowPart[], height = HEIGHT): void => {
    for (const part of parts) if (part.kind === "item") window.measured(`t${part.index}`, height, state.now);
  };
  const rest = (): void => void (state.now += REST_MS);
  /** Draws everything once, lays it out and lets it rest. */
  const settle = (around: Around = "end"): readonly WindowPart[] => {
    measure(draw(around));
    rest();
    return draw(around);
  };
  return { window, state, draw, measure, rest, settle };
}

/** The items a draw builds, by index. */
const built = (parts: readonly WindowPart[]): number[] =>
  parts.flatMap((part) => (part.kind === "item" ? [part.index] : []));

/** How tall the parts are together, with the gaps between them. */
const tall = (parts: readonly WindowPart[]): number =>
  parts.reduce((sum, part) => sum + (part.kind === "item" ? HEIGHT : part.height), 0) + (parts.length - 1) * GAP;

/** The height the first item takes at least; nothing when it is not built. */
const leastOfFirst = (parts: readonly WindowPart[]): unknown =>
  parts.flatMap((part) => (part.kind === "item" && part.index === 0 ? [part.least] : []));

const all = (count: number): number[] => Array.from({ length: count }, (_, at) => at);

describe("the items near the screen", () => {
  it("are all of them until the layout gave each a height, and until that height is at rest", () => {
    const { draw, measure, rest, state } = area(30);
    assert.deepEqual(built(draw("end")), all(30));
    measure(draw("end"));
    state.now += REST_MS - 1;
    assert.deepEqual(built(draw("end")), all(30));
    rest();
    assert.ok(built(draw("end")).length < 30);
  });

  it("are the last ones of an area at its end, under one space as tall as the others and the gaps between them", () => {
    const parts = area(30).settle();
    const [first, ...rest] = parts;
    assert.equal(first?.kind, "space");
    assert.equal(built(rest).length, rest.length);
    assert.equal(built(parts).at(-1), 29);
    assert.ok(rest.length <= 8, `${rest.length} are built`);
    assert.equal(tall(parts), 30 * HEIGHT + 29 * GAP);
  });

  it("keep the area as tall as it was wherever it stands, with what is on screen and a screen each side built", () => {
    for (let offset = 0; offset <= 30 * (HEIGHT + GAP) - VIEWPORT; offset += 70) {
      const parts = area(30).settle({ offset });
      assert.equal(tall(parts), 30 * HEIGHT + 29 * GAP, `at ${offset}`);
      const near = all(30).filter((at) => {
        const top = at * (HEIGHT + GAP);
        return top + HEIGHT >= offset - VIEWPORT && top <= offset + 2 * VIEWPORT;
      });
      assert.deepEqual(
        near.filter((at) => !built(parts).includes(at)),
        [],
        `at ${offset}`,
      );
    }
  });

  it("are those around an item the draw takes the area to", () => {
    const parts = built(area(30).settle({ item: 12 }));
    assert.ok([11, 12, 13].every((at) => parts.includes(at)));
    assert.ok(!parts.includes(0) && !parts.includes(29));
  });

  it("are all of them while the area has no size", () => {
    const { window, settle, state } = area(30);
    settle();
    const context = {
      around: "end",
      viewport: 0,
      gap: GAP,
      stamp: "wide",
      now: state.now,
      moves: () => false,
    } as const;
    assert.deepEqual(built(window.draw(state.items, context)), all(30));
  });
});

describe("an item far from the screen", () => {
  it("is built while its content moves by itself", () => {
    const { state, settle } = area(30);
    state.moving.add("t3");
    assert.ok(built(settle()).includes(3));
  });

  it("is built when it changed, at whatever height it now has, and leaves once that is at rest", () => {
    const { state, draw, measure, rest, settle } = area(30);
    settle();
    state.items[3] = { id: "t3", of: "changed" };
    const parts = draw("end");
    assert.deepEqual(
      parts.find((part) => part.kind === "item" && part.index === 3),
      {
        kind: "item",
        index: 3,
        least: undefined,
      },
    );
    measure(parts);
    rest();
    assert.ok(!built(draw("end")).includes(3));
  });

  it("leaves once it is at rest when it changed while built and kept its height, which the layout does not tell again", () => {
    const { state, draw, measure, rest } = area(30);
    measure(draw("end"));
    rest();
    state.items[3] = { id: "t3", of: "changed" };
    assert.ok(built(draw("end")).includes(3));
    rest();
    assert.ok(!built(draw("end")).includes(3));
  });

  it("is built again when what every height depends on changed", () => {
    const { state, draw, settle } = area(30);
    settle();
    state.stamp = "narrow";
    assert.deepEqual(built(draw("end")), all(30));
  });

  it("is forgotten when it goes, so one that comes back by its id is measured again", () => {
    const { state, draw, settle } = area(30);
    settle();
    const { items } = state;
    state.items = items.slice(1);
    draw("end");
    state.items = items;
    assert.ok(built(draw("end")).includes(0));
  });
});

describe("an item that comes back on screen", () => {
  it("takes at least the height it left with, until its content had the time to be laid out", () => {
    const { draw, rest, settle } = area(30);
    settle();
    assert.deepEqual(leastOfFirst(draw({ offset: 0 })), [HEIGHT]);
    assert.deepEqual(leastOfFirst(draw({ offset: 0 })), [HEIGHT]);
    rest();
    assert.deepEqual(leastOfFirst(draw({ offset: 0 })), [undefined]);
  });
});

describe("a draw of an area", () => {
  it("is due once the items far from the screen are at rest, and not again after it", () => {
    const { window, state, draw, measure, rest } = area(30);
    const due = (): boolean => window.due({ offset: 30 * (HEIGHT + GAP), viewport: VIEWPORT }, state.now);
    draw("end");
    rest();
    assert.equal(due(), false, "before any layout");
    measure(draw("end"));
    assert.equal(due(), false, "just laid out");
    rest();
    assert.equal(due(), true, "at rest");
    draw("end");
    assert.equal(due(), false, "drawn");
    rest();
    assert.equal(due(), false, "still");
  });

  it("is due when the area came near the edge of what is built, and not for a small move", () => {
    const { window, state, settle } = area(60);
    const middle = 30 * (HEIGHT + GAP);
    settle({ offset: middle });
    const due = (offset: number): boolean => window.due({ offset, viewport: VIEWPORT }, state.now);
    assert.deepEqual([due(middle), due(middle - 40), due(middle + 40)], [false, false, false]);
    assert.deepEqual([due(middle - VIEWPORT), due(middle + VIEWPORT)], [true, true]);
  });

  it("is not due at either end of an area whose end is built", () => {
    const top = area(30);
    top.settle({ offset: 0 });
    assert.equal(top.window.due({ offset: 0, viewport: VIEWPORT }, top.state.now), false);
    const end = area(30);
    end.settle();
    const offset = 30 * HEIGHT + 29 * GAP - VIEWPORT;
    assert.equal(end.window.due({ offset, viewport: VIEWPORT }, end.state.now), false);
  });

  it("is never due while every item is near", () => {
    const { window, state, settle } = area(2);
    settle();
    assert.equal(window.due({ offset: 0, viewport: VIEWPORT }, state.now), false);
  });
});
