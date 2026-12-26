// Which items of a scroll area a draw builds, and the heights the spaces in place of the others take, from the heights the
// layout gave them: an item far from the screen leaves only once its height is at rest, and comes back at that height.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  NearWindow,
  OPENED_AT_ONCE,
  REST_MS,
  type Around,
  type WindowItem,
  type WindowPart,
} from "#ui/conversation/near-window.ts";

const HEIGHT = 100;
const GAP = 10;
const VIEWPORT = 200;

const itemsOf = (count: number): WindowItem[] =>
  Array.from({ length: count }, (_, at) => ({ id: `t${at}`, of: { at } }));

/** An area over a window, laid out by hand, with a clock of its own. */
function area(count: number) {
  const window = new NearWindow();
  const state = {
    items: itemsOf(count),
    stamp: "wide",
    now: 1000,
    moving: new Set<string>(),
    atOnce: false,
    ready: true,
  };
  const draw = (around: Around): readonly WindowPart[] =>
    window.draw(state.items, {
      around,
      viewport: VIEWPORT,
      gap: GAP,
      stamp: state.stamp,
      now: state.now,
      moves: (index) => state.moving.has(state.items[index]?.id ?? ""),
      atOnce: () => state.atOnce,
      ready: state.ready,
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
  parts.reduce((sum, part) => sum + (part.kind === "space" ? part.height : HEIGHT), 0) + (parts.length - 1) * GAP;

/** The height an item takes at least; nothing when it is not built. */
const leastOf = (parts: readonly WindowPart[], index: number): unknown =>
  parts.flatMap((part) => (part.kind === "item" && part.index === index ? [part.least] : []));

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
      ready: true,
    } as const;
    assert.deepEqual(built(window.draw(state.items, context)), all(30));
  });
});

/** The items a draw asks for the blocks of, by index. */
const ahead = (parts: readonly WindowPart[]): number[] =>
  parts.flatMap((part) => (part.kind === "ahead" ? [part.index] : []));

describe("an area that opens at its end", () => {
  const MANY = 3 * OPENED_AT_ONCE;
  const from = (start: number, end = MANY): number[] => all(end).slice(start);

  it("builds its last items, then those before them, each asked for by the draw before", () => {
    const { draw, measure, state } = area(MANY);
    const first = draw("end");
    assert.deepEqual([built(first), ahead(first)], [from(MANY - OPENED_AT_ONCE), []]);
    measure(first);
    const second = draw("end");
    assert.deepEqual(built(second), from(MANY - OPENED_AT_ONCE));
    assert.deepEqual(ahead(second), from(MANY - 2 * OPENED_AT_ONCE, MANY - OPENED_AT_ONCE));
    measure(second);
    const third = draw("end");
    assert.deepEqual([built(third)[0], ahead(third)], [MANY - 2 * OPENED_AT_ONCE, from(0, OPENED_AT_ONCE)]);
    measure(third);
    state.now += REST_MS;
    measure(draw("end"));
    const open = draw("end");
    assert.deepEqual([ahead(open), tall(open)], [[], MANY * HEIGHT + (MANY - 1) * GAP]);
  });

  it("asks again for the blocks of those before them while they are not made, and builds no more", () => {
    const { draw, measure, state } = area(MANY);
    measure(draw("end"));
    const asked = ahead(draw("end"));
    state.ready = false;
    const early = draw("end");
    assert.deepEqual([built(early).at(0), ahead(early)], [MANY - OPENED_AT_ONCE, asked]);
    state.ready = true;
    assert.equal(built(draw("end")).at(0), MANY - 2 * OPENED_AT_ONCE);
  });

  it("asks for those draws one after the other once the first is laid out, and for none after the last", () => {
    const { window, draw, measure, rest, state } = area(MANY);
    const due = (): boolean => window.due({ offset: MANY * (HEIGHT + GAP), viewport: VIEWPORT }, state.now);
    const first = draw("end");
    assert.deepEqual([due(), window.opens, window.unseen], [false, true, true]);
    measure(first);
    assert.equal(due(), true);
    for (let at = 0; at < 4; at += 1) {
      measure(draw("end"));
      rest();
    }
    draw("end");
    assert.deepEqual([due(), window.opens, window.unseen], [false, false, false]);
  });

  it("leaves out what is far from the screen as soon as another draw had it at the same height", () => {
    const { draw, measure, state } = area(MANY);
    measure(draw("end"));
    state.now += REST_MS / 5;
    const farthest = MANY - OPENED_AT_ONCE;
    assert.equal(built(draw("end")).includes(farthest), true);
    assert.equal(built(draw("end")).includes(farthest), false);
  });

  it("leaves out by the next draw what has its last height at once, and not what took another", () => {
    const { window, state, draw, measure } = area(MANY);
    state.atOnce = true;
    const farthest = MANY - OPENED_AT_ONCE;
    measure(draw("end"));
    window.measured(`t${farthest + 1}`, 2 * HEIGHT, state.now);
    const next = built(draw("end"));
    assert.deepEqual([next.includes(farthest), next.includes(farthest + 1)], [false, true]);
  });

  it("keeps for the usual rest an item that takes another height", () => {
    const { window, draw, measure, state } = area(MANY);
    const kept = MANY - OPENED_AT_ONCE;
    measure(draw("end"));
    window.measured(`t${kept}`, 2 * HEIGHT, state.now);
    state.now += REST_MS / 5;
    draw("end");
    assert.ok(built(draw("end")).includes(kept));
  });

  it("goes on a part at a time when the person scrolls up, with what is then on screen built", () => {
    const { draw, measure, settle } = area(MANY);
    measure(draw("end"));
    measure(draw("end"));
    const fromEnd = 20 * (HEIGHT + GAP);
    const parts = draw({ fromEnd });
    assert.deepEqual(ahead(parts), from(0, OPENED_AT_ONCE));
    measure(parts);
    settle({ fromEnd });
    const open = built(draw({ fromEnd }));
    assert.ok([98, 99].every((at) => open.includes(at)));
    assert.ok(!open.includes(0) && !open.includes(MANY - 1));
  });

  it("builds what comes later at once, however much it is", () => {
    const { state, draw, measure } = area(2);
    measure(draw("end"));
    state.items = [...state.items, ...itemsOf(MANY).slice(2)];
    assert.ok(built(draw("end")).length > OPENED_AT_ONCE);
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
    assert.deepEqual(leastOf(parts, 3), [undefined]);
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
    assert.deepEqual(leastOf(draw({ offset: 0 }), 0), [HEIGHT]);
    assert.deepEqual(leastOf(draw({ offset: 0 }), 0), [HEIGHT]);
    rest();
    assert.deepEqual(leastOf(draw({ offset: 0 }), 0), [undefined]);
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

describe("an item left out that changed", () => {
  it("still says where the items after it are, so those on screen stay built", () => {
    const { state, draw, settle } = area(60);
    const offset = 40 * (HEIGHT + GAP);
    settle({ offset });
    for (let at = 0; at < 20; at += 1) state.items[at] = { id: `t${at}`, of: "changed" };
    const shown = built(draw({ offset }));
    assert.deepEqual([shown.includes(40), shown.includes(41), shown.includes(3)], [true, true, true]);
  });
});

/** How tall the header over an item's own list is. */
const INSET = 30;

/** An area whose one item in the middle holds a list of its own, laid out by hand. */
function nested(rows: number) {
  const window = new NearWindow();
  const state = { now: 1000, moving: undefined as number | undefined };
  const outer = itemsOf(3);
  const inner = Array.from({ length: rows }, (_, at) => ({ id: `r${at}`, of: `row ${at}` }));
  const still = { gap: GAP, moves: () => false };
  const tallOf = (index: number): number => (index === 1 ? INSET + rows * (HEIGHT + GAP) - GAP : HEIGHT);
  const known = new Set<string>();
  /** Draws the area and the list, and tells the size of what was not in the frame before. */
  const draw = (around: Around) => {
    const parts = window.draw(outer, { ...still, around, viewport: VIEWPORT, ready: true, stamp: "", now: state.now });
    const holder = parts.find((part) => part.kind === "item" && part.index === 1);
    const list = holder?.kind === "item" ? holder.within : undefined;
    const own = list?.parts(inner, { gap: GAP, moves: (index) => index === state.moving }, INSET) ?? [];
    const before = new Set(known);
    known.clear();
    const lay = (id: string, tell: () => void): void => {
      known.add(id);
      if (!before.has(id)) tell();
    };
    for (const at of built(parts)) lay(`t${at}`, () => window.measured(`t${at}`, tallOf(at), state.now));
    for (const at of built(own)) lay(`r${at}`, () => list?.measured(`r${at}`, HEIGHT, state.now));
    return own;
  };
  const settle = (around: Around): readonly WindowPart[] => {
    draw(around);
    state.now += REST_MS;
    return draw(around);
  };
  return { window, state, draw, settle };
}

describe("a list that an item holds", () => {
  it("builds its items near the screen, by where the item stands, in a list as tall as with all of them", () => {
    const own = nested(60).settle({ offset: HEIGHT + GAP + INSET + 30 * (HEIGHT + GAP) });
    assert.equal(tall(own), 60 * HEIGHT + 59 * GAP);
    assert.deepEqual(
      [29, 30, 31, 32].filter((at) => !built(own).includes(at)),
      [],
    );
    assert.ok(built(own).length <= 8, `${built(own).length} are built`);
  });

  it("asks for a draw once its items are at rest, and as the screen comes near the edge of what is built", () => {
    const { window, state, draw } = nested(60);
    const offset = 30 * (HEIGHT + GAP);
    const due = (at: number): boolean => window.due({ offset: at, viewport: VIEWPORT }, state.now);
    draw({ offset });
    assert.equal(due(offset), false);
    state.now += REST_MS;
    assert.equal(due(offset), true);
    draw({ offset });
    assert.deepEqual([due(offset), due(offset - VIEWPORT), due(offset + VIEWPORT)], [false, true, true]);
  });

  it("keeps an item that moves by itself", () => {
    const { state, settle } = nested(60);
    state.moving = 5;
    assert.ok(built(settle({ offset: 30 * (HEIGHT + GAP) })).includes(5));
  });

  it("comes back with its item, whose rows on screen take the height they left with", () => {
    const { draw, settle } = nested(60);
    settle({ offset: 0 });
    settle({ offset: 100 * (HEIGHT + GAP) });
    const own = draw({ offset: 0 });
    assert.deepEqual(leastOf(own, 0), [HEIGHT]);
    assert.ok(built(own).length < 60);
  });
});
