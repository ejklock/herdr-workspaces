import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ClockSlots } from "#ui/clocks/slots.ts";

/** A small view as the tests see it: its place, what it reads, and whether it was released. */
type Fake = { key: string; read: () => string; released: boolean; release(): boolean };

/** Slots whose views are fakes, and every view made so far. */
function slots(): { clocks: ClockSlots<Fake>; made: Fake[]; make: (key: string, read: () => string) => Fake } {
  const made: Fake[] = [];
  const make = (key: string, read: () => string): Fake => {
    const fake: Fake = { key, read, released: false, release: () => (fake.released = true) };
    made.push(fake);
    return fake;
  };
  return { clocks: new ClockSlots<Fake>(), made, make };
}

/** One draw that writes the given places' words. */
function draw(clocks: ClockSlots<Fake>, places: Readonly<Record<string, string>>): Record<string, Fake | string> {
  clocks.begin();
  const mounted: Record<string, Fake | string> = {};
  for (const [key, words] of Object.entries(places)) mounted[key] = clocks.slot(key, () => words);
  clocks.end();
  return mounted;
}

describe("the small views of the words that move with the clock", () => {
  it("draws the words themselves, and is due, until the place's view is made", () => {
    const { clocks, made, make } = slots();
    assert.equal(clocks.due(), false);
    assert.deepEqual(draw(clocks, { "card-elapsed": "· 3s" }), { "card-elapsed": "· 3s" });
    assert.equal(clocks.due(), true);
    clocks.settle(make);
    assert.equal(clocks.due(), false);
    assert.equal(made.length, 1);
    assert.equal(made[0]?.read(), "· 3s");
    assert.equal(draw(clocks, { "card-elapsed": "· 3s" })["card-elapsed"], made[0]);
  });

  it("keeps the views it made while the draws write the same places", () => {
    const { clocks, made, make } = slots();
    draw(clocks, { "card-elapsed": "· 3s", "sub-agent-list-a-stats": "2 tool uses · 4 s" });
    clocks.settle(make);
    draw(clocks, { "card-elapsed": "· 4s", "sub-agent-list-a-stats": "2 tool uses · 5 s" });
    assert.equal(clocks.due(), false);
    clocks.settle(make);
    assert.equal(made.length, 2);
    assert.equal(
      made.some((view) => view.released),
      false,
    );
  });

  it("lets a view read the words of the newest draw", () => {
    const { clocks, made, make } = slots();
    draw(clocks, { "card-elapsed": "· 3s" });
    clocks.settle(make);
    draw(clocks, { "card-elapsed": "· 1m 2s" });
    assert.equal(made[0]?.read(), "· 1m 2s");
  });

  it("releases a view once a draw no longer writes its place, as when a sub-agent ends", () => {
    const { clocks, made, make } = slots();
    draw(clocks, { "card-elapsed": "· 3s", "sub-agent-list-a-stats": "4 s" });
    clocks.settle(make);
    draw(clocks, { "card-elapsed": "· 4s" });
    assert.equal(clocks.due(), true);
    clocks.settle(make);
    assert.equal(clocks.due(), false);
    assert.deepEqual(
      made.map((view) => [view.key, view.released]),
      [
        ["card-elapsed", false],
        ["sub-agent-list-a-stats", true],
      ],
    );
    assert.equal(made[1]?.read(), "");
  });

  it("mounts a view once per draw: a place written twice in one draw gets the words the second time", () => {
    const { clocks, made, make } = slots();
    draw(clocks, { "card-elapsed": "· 3s" });
    clocks.settle(make);
    clocks.begin();
    const first = clocks.slot("card-elapsed", () => "· 3s");
    const second = clocks.slot("card-elapsed", () => "· 3s");
    clocks.end();
    assert.equal(first, made[0]);
    assert.equal(second, "· 3s");
  });

  it("releases the view of one place and makes that of another when a draw writes the second in place of the first", () => {
    const { clocks, made, make } = slots();
    draw(clocks, { "sub-agent-list-a-stats": "4 s" });
    clocks.settle(make);
    draw(clocks, { "sub-agent-list-b-stats": "1 s" });
    assert.equal(clocks.due(), true);
    clocks.settle(make);
    assert.deepEqual(
      made.map((view) => [view.key, view.released]),
      [
        ["sub-agent-list-a-stats", true],
        ["sub-agent-list-b-stats", false],
      ],
    );
  });

  it("stays due for the places whose view could not be made, and releases what no draw writes all the same", () => {
    const { clocks, made, make } = slots();
    draw(clocks, { "sub-agent-list-a-stats": "4 s" });
    clocks.settle(make);
    draw(clocks, { "card-elapsed": "· 3s" });
    assert.throws(
      () =>
        clocks.settle(() => {
          throw new Error("no view");
        }),
      /no view/,
    );
    assert.equal(made[0]?.released, true);
    assert.equal(clocks.due(), true);
    clocks.settle(make);
    assert.equal(clocks.due(), false);
  });

  it("releases every view when the chat closes", () => {
    const { clocks, made, make } = slots();
    draw(clocks, { "card-elapsed": "· 3s", "sub-agent-header-stats": "4 s" });
    clocks.settle(make);
    clocks.clear();
    assert.equal(
      made.every((view) => view.released),
      true,
    );
    assert.equal(clocks.due(), false);
  });
});
