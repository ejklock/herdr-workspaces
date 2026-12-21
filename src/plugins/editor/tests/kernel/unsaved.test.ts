import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { nextUnsaved, parseUnsaved, UNSAVED_KEY } from "../../src/kernel/unsaved.ts";

const a = { path: "/w/a.ts", on: null };
const b = { path: "/w/b.ts", on: "box" };

describe("parsing the unsaved files", () => {
  it("names the shared key the editor writes", () => {
    assert.equal(UNSAVED_KEY, "editor.unsaved");
  });

  it("returns a map of valid entries as it is", () => {
    assert.deepEqual(parseUnsaved({ p1: a, p2: b }), { p1: a, p2: b });
  });

  it("drops an entry whose path is not a string", () => {
    assert.deepEqual(parseUnsaved({ p1: { path: 3, on: null }, p2: b }), { p2: b });
  });

  it("drops an entry whose machine is neither a string nor null, and one with no machine", () => {
    assert.deepEqual(
      parseUnsaved({ p1: { path: "/x", on: 5 }, p2: { path: "/x" }, p3: { path: "/x", on: undefined }, p4: a }),
      { p4: a },
    );
  });

  it("drops an entry that is not an object, including an array and null", () => {
    assert.deepEqual(parseUnsaved({ p1: "x", p2: ["/x", null], p3: null, p4: 7, p5: a }), { p5: a });
  });

  it("gives an empty map for a value that is not an object", () => {
    for (const value of [undefined, null, "x", 4, true, [a]]) assert.deepEqual(parseUnsaved(value), {});
  });
});

describe("the next unsaved files", () => {
  it("adds the entry of a pane that became unsaved", () => {
    assert.deepEqual(nextUnsaved({ p2: b }, "p1", a, ["p1", "p2"]), { p1: a, p2: b });
  });

  it("removes the entry of a pane that was saved", () => {
    assert.deepEqual(nextUnsaved({ p1: a, p2: b }, "p1", undefined, ["p1", "p2"]), { p2: b });
  });

  it("gives undefined when the same entry is set again", () => {
    assert.equal(nextUnsaved({ p1: a }, "p1", { ...a }, ["p1"]), undefined);
  });

  it("gives undefined when a pane with no entry stays saved", () => {
    assert.equal(nextUnsaved({ p2: b }, "p1", undefined, ["p1", "p2"]), undefined);
  });

  it("replaces the entry of a pane that switched files", () => {
    assert.deepEqual(nextUnsaved({ p1: a }, "p1", b, ["p1"]), { p1: b });
  });

  it("replaces the entry of a pane whose machine changed", () => {
    assert.deepEqual(nextUnsaved({ p1: a }, "p1", { path: a.path, on: "box" }, ["p1"]), {
      p1: { path: a.path, on: "box" },
    });
  });

  it("drops the entries of panes that are not open any more", () => {
    assert.deepEqual(nextUnsaved({ p1: a, gone: b }, "p1", a, ["p1"]), { p1: a });
  });

  it("gives a new map when only closed panes were dropped", () => {
    assert.deepEqual(nextUnsaved({ p1: a, gone: b }, "p2", undefined, ["p1", "p2"]), { p1: a });
  });

  it("gives undefined when nothing else changed", () => {
    assert.equal(nextUnsaved({ p1: a, p2: b }, "p1", a, ["p1", "p2"]), undefined);
  });

  it("treats a missing or garbage previous value as an empty map", () => {
    for (const previous of [undefined, null, "x", 3, [a]]) {
      assert.deepEqual(nextUnsaved(previous, "p1", a, ["p1"]), { p1: a });
      assert.equal(nextUnsaved(previous, "p1", undefined, ["p1"]), undefined);
    }
  });

  it("keeps both entries of two panes on the same file", () => {
    assert.deepEqual(nextUnsaved({ p1: a }, "p2", a, ["p1", "p2"]), { p1: a, p2: a });
  });

  it("does not change the previous value", () => {
    const previous = { p1: a };
    nextUnsaved(previous, "p2", b, ["p1", "p2"]);
    assert.deepEqual(previous, { p1: a });
  });
});
