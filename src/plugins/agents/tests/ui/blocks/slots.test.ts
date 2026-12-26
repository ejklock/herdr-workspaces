// The small views of a conversation's blocks: which a draw mounts, and which the task after it makes, has drawn again and
// releases.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { BlockSlots, type BlockHost } from "#ui/blocks/slots.ts";

/** A small view as the tests see it: what it draws, how often it was drawn again, and whether it was released. */
type Fake = { read: () => string | undefined; refreshed: number; released: boolean; release(): boolean };

/** Slots whose views are fakes, every view made so far, and why the next one fails. */
function slots() {
  const made: Fake[] = [];
  const fails: { why: string | undefined } = { why: undefined };
  const host: BlockHost<Fake, string> = {
    make: (read) => {
      if (fails.why !== undefined) throw new Error(fails.why);
      const fake: Fake = { read, refreshed: 0, released: false, release: () => (fake.released = true) };
      made.push(fake);
      return fake;
    },
    refresh: (view) => void (view.refreshed += 1),
  };
  return { blocks: new BlockSlots<Fake, string>(), made, host, fails };
}

/** One draw of blocks, each named by its place and stamped with what it is drawn from, and what it mounts for each. */
function draw(
  blocks: BlockSlots<Fake, string>,
  places: Readonly<Record<string, string>>,
  look = "dark",
): (Fake | string | undefined)[] {
  blocks.begin(look);
  return Object.entries(places).map(([place, stamp]) => blocks.slot(place, stamp, () => `${place} ${stamp} ${look}`));
}

const many = (count: number, name: string): Record<string, string> =>
  Object.fromEntries(Array.from({ length: count }, (_, index) => [`${name}${index}`, "ran"]));

describe("the small views of a conversation's blocks", () => {
  it("are left out of the draw that first asks for them, and mounted by the next one", () => {
    const { blocks, made, host } = slots();
    assert.deepEqual(draw(blocks, { a: "runs" }), [undefined]);
    assert.equal(blocks.whole, false);
    assert.equal(blocks.due(), true);
    assert.equal(blocks.settle(host), true);
    assert.deepEqual(draw(blocks, { a: "runs" }), [made[0]]);
    assert.equal(blocks.whole, true);
    assert.equal(blocks.due(), false);
    assert.equal(made[0]?.read(), "a runs dark");
  });

  it("are made ahead for a later draw, while the one that asks lacks nothing", () => {
    const { blocks, made, host } = slots();
    blocks.begin("dark");
    blocks.ahead(() => void blocks.slot("a", "ran", () => "a"));
    assert.deepEqual([blocks.whole, blocks.due()], [true, true]);
    assert.equal(blocks.settle(host), true);
    assert.deepEqual(draw(blocks, { a: "ran", b: "ran" }), [made[0], undefined]);
    assert.equal(blocks.whole, false);
  });

  it("tell a draw that comes before their views were made", () => {
    const { blocks, host } = slots();
    const settled: boolean[] = [];
    for (const settles of [false, true, true]) {
      blocks.begin("dark");
      settled.push(blocks.settled);
      blocks.ahead(() => void blocks.slot("a", "ran", () => "a"));
      if (settles) blocks.settle(host);
    }
    assert.deepEqual(settled, [true, false, true]);
  });

  it("are not drawn again while nothing they are drawn from changes", () => {
    const { blocks, made, host } = slots();
    draw(blocks, { a: "ran", b: "runs" });
    blocks.settle(host);
    draw(blocks, { a: "ran", b: "ran" });
    assert.equal(blocks.due(), true);
    assert.equal(blocks.settle(host), false);
    assert.deepEqual(
      made.map((view) => view.refreshed),
      [0, 1],
    );
    assert.equal(made[1]?.read(), "b ran dark");
    assert.equal(blocks.due(), false);
  });

  it("are all drawn again when the theme changes", () => {
    const { blocks, made, host } = slots();
    draw(blocks, { a: "ran", b: "ran" });
    blocks.settle(host);
    draw(blocks, { a: "ran", b: "ran" }, "light");
    blocks.settle(host);
    assert.deepEqual(
      made.map((view) => view.refreshed),
      [1, 1],
    );
  });

  it("come back as they were after a draw of another conversation", () => {
    const { blocks, made, host } = slots();
    draw(blocks, { a: "ran" });
    blocks.settle(host);
    draw(blocks, { sub: "ran" });
    blocks.settle(host);
    assert.deepEqual(draw(blocks, { a: "ran" }), [made[0]]);
    assert.equal(blocks.whole, true);
    assert.equal(blocks.due(), false);
  });

  it("are released, the oldest first, once more than 500 are unused", () => {
    const { blocks, made, host } = slots();
    for (const name of ["a", "b", "c"]) {
      draw(blocks, many(200, name));
      blocks.settle(host);
    }
    draw(blocks, { last: "ran" });
    assert.equal(blocks.due(), true);
    blocks.settle(host);
    assert.equal(made.filter((view) => view.released).length, 100);
    assert.equal(
      made.slice(0, 100).every((view) => view.released && view.read() === undefined),
      true,
    );
    draw(blocks, { last: "ran" });
    assert.equal(blocks.due(), false);
  });

  it("are released by when they were last drawn, so the conversation gone back to keeps its own", () => {
    const { blocks, made, host } = slots();
    const main = many(150, "main");
    draw(blocks, main);
    blocks.settle(host);
    for (const name of ["a", "b", "c", "d", "e", "f"]) {
      draw(blocks, many(120, name));
      blocks.settle(host);
      draw(blocks, main);
      assert.equal(blocks.whole, true, `back from ${name}`);
      blocks.settle(host);
    }
    assert.equal(
      made.slice(0, 150).some((view) => view.released),
      false,
    );
    // The draw of the last sub-agent kept 500 beside its own 120: the 150 of the main conversation and 350 of the others.
    assert.equal(made.filter((view) => view.released).length, 5 * 120 - 350);
  });

  it("are let go of once even when a release throws", () => {
    const { blocks, made, host } = slots();
    for (const name of ["a", "b", "c"]) {
      draw(blocks, many(200, name));
      blocks.settle(host);
    }
    const [first] = made;
    assert.ok(first !== undefined);
    first.release = () => {
      throw new Error("gone");
    };
    draw(blocks, { last: "ran" });
    assert.throws(() => blocks.settle(host), /gone/);
    blocks.settle(host);
    draw(blocks, { last: "ran" });
    assert.equal(blocks.due(), false);
  });

  it("are made 200 at a time, the rest due after the draw that mounts those", () => {
    const { blocks, made, host } = slots();
    for (const total of [200, 400, 450]) {
      draw(blocks, many(450, "a"));
      assert.equal(blocks.due(), true);
      assert.equal(blocks.settle(host), true);
      assert.equal(made.length, total);
    }
    draw(blocks, many(450, "a"));
    assert.equal(blocks.whole, true);
    assert.equal(blocks.due(), false);
  });

  it("give way to blocks drawn in place once one cannot be made, those made before kept", () => {
    const { blocks, made, host, fails } = slots();
    draw(blocks, { a: "ran" });
    blocks.settle(host);
    draw(blocks, { a: "ran", b: "ran" });
    fails.why = "no view";
    assert.throws(() => blocks.settle(host), /no view/);
    assert.deepEqual(draw(blocks, { a: "ran", b: "ran" }), [made[0], "b ran dark"]);
    assert.equal(blocks.whole, true);
    assert.equal(blocks.due(), false);
  });

  it("are mounted once in a draw: a place asked for again is drawn in place", () => {
    const { blocks, made, host } = slots();
    draw(blocks, { a: "ran" });
    blocks.settle(host);
    blocks.begin("dark");
    assert.equal(
      blocks.slot("a", "ran", () => "first"),
      made[0],
    );
    assert.equal(
      blocks.slot("a", "ran", () => "second"),
      "second",
    );
  });

  it("are all released as the chat closes, and none is made after", () => {
    const { blocks, made, host } = slots();
    draw(blocks, { a: "ran" });
    blocks.settle(host);
    draw(blocks, { a: "ran", b: "ran" });
    blocks.clear();
    assert.equal(blocks.settle(host), false);
    assert.deepEqual(
      made.map((view) => view.released),
      [true],
    );
  });
});
