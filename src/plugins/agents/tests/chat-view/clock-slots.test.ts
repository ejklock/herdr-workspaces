import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ClockSlots } from "../../src/chat-view/clock-slots.ts";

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
  it("draws the words themselves until the timer made the place's view, then asks for one more draw", () => {
    const { clocks, made, make } = slots();
    assert.deepEqual(draw(clocks, { "card-elapsed": "· 3s" }), { "card-elapsed": "· 3s" });
    assert.equal(clocks.settle(make), true);
    assert.equal(made.length, 1);
    assert.equal(made[0]?.read(), "· 3s");
    assert.equal(draw(clocks, { "card-elapsed": "· 3s" })["card-elapsed"], made[0]);
  });

  it("asks for no draw on a tick that changed nothing, and keeps the views it made", () => {
    const { clocks, made, make } = slots();
    draw(clocks, { "card-elapsed": "· 3s", "sub-agent-list-a-stats": "2 tool uses · 4 s" });
    clocks.settle(make);
    assert.equal(clocks.settle(make), false);
    assert.equal(clocks.settle(make), false);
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
    assert.equal(clocks.settle(make), false);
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

  it("releases every view when the chat closes", () => {
    const { clocks, made, make } = slots();
    draw(clocks, { "card-elapsed": "· 3s", "sub-agent-header-stats": "4 s" });
    clocks.settle(make);
    clocks.clear();
    assert.equal(
      made.every((view) => view.released),
      true,
    );
    assert.equal(clocks.settle(make), false);
  });
});
