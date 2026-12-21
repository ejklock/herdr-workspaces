import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { diffTarget, nextSeq, nextTargets, paneProps, renamedKey } from "../../src/kernel/diff-pane.ts";

const diff = (path: string, seq: number) => ({ root: "/w", path, on: null, seq });
const at = (path: string, seq: number) => ({
  kind: "at" as const,
  root: "/w",
  path,
  on: null,
  seq,
  line: 4,
  column: 2,
  endLine: 4,
  endColumn: 7,
});
const pane = (id: string, tab: string, mod = "editor-diff") => ({ pane: id, tab, mod });

describe("the shared target map of the diff pane", () => {
  it("replaces the focused space's entry with a file-at-line target one seq above its diff entry", () => {
    const next = nextTargets(
      { A: diff("old.ts", 3) },
      "A",
      { kind: "at", root: "/w", path: "a.ts", on: null, line: 4, column: 2, endLine: 4, endColumn: 7 },
      ["A"],
    );
    assert.deepEqual(next, { A: at("a.ts", 4) });
  });

  it("grows the seq from a file-at-line entry the same way", () => {
    const next = nextTargets({ A: at("old.ts", 9) }, "A", { root: "/w", path: "a.ts", on: null }, ["A"]);
    assert.deepEqual(next, { A: diff("a.ts", 10) });
  });

  it("keeps other open spaces' entries of either kind and drops closed ones", () => {
    const previous = { A: diff("x.ts", 1), B: at("b.ts", 5), Z: diff("z.ts", 2) };
    const next = nextTargets(previous, "A", { root: "/w", path: "a.ts", on: null }, ["A", "B"]);
    assert.deepEqual(next, { A: diff("a.ts", 2), B: at("b.ts", 5) });
  });

  it("drops an at entry whose range is not valid and starts that space at seq 1", () => {
    const broken = { ...at("a.ts", 6), endLine: 1 };
    assert.deepEqual(nextTargets({ A: broken, B: broken }, "A", { root: "/w", path: "a.ts", on: null }, ["A", "B"]), {
      A: diff("a.ts", 1),
    });
  });

  it("counts a previous value that is not a map as empty", () => {
    for (const previous of [undefined, null, "x", [diff("a.ts", 1)]]) {
      assert.deepEqual(nextTargets(previous, "A", { root: "/w", path: "a.ts", on: null }, ["A"]), {
        A: diff("a.ts", 1),
      });
    }
  });

  it("grows the seq from any object that has one", () => {
    assert.equal(nextSeq({ kind: "at", seq: 7 }), 8);
    assert.equal(nextSeq({ seq: "7" }), 1);
    assert.equal(nextSeq(undefined), 1);
  });

  it("reads the new key's value even when false, else the earlier one", () => {
    assert.equal(renamedKey(false, true), false);
    assert.equal(renamedKey(undefined, true), true);
  });

  it("gives a pane the space and every field of a file-at-line target", () => {
    assert.deepEqual(paneProps("A", at("a.ts", 4)), { space: "A", ...at("a.ts", 4) });
    assert.deepEqual(paneProps("A", diff("a.ts", 4)), { space: "A", root: "/w", path: "a.ts", on: null, seq: 4 });
  });
});

describe("where a click on a file opens the diff pane", () => {
  it("does nothing with nothing focused", () => {
    assert.equal(diffTarget({ panes: [pane("d", "t1")], focused: null }), undefined);
  });

  it("focuses a diff pane of the focused tab, the first in order", () => {
    const panes = [pane("p1", "t1", "x"), pane("d1", "t1"), pane("d2", "t1")];
    assert.deepEqual(diffTarget({ panes, focused: { tab: "t1", pane: "p1" } }), { kind: "focus", pane: "d1" });
  });

  it("prefers the focused tab's diff pane over one in another tab of the space", () => {
    const panes = [pane("d2", "t2"), pane("d1", "t1")];
    assert.deepEqual(diffTarget({ panes, focused: { tab: "t1", pane: null }, tabs: ["t1", "t2"] }), {
      kind: "focus",
      pane: "d1",
    });
  });

  it("focuses a diff pane in another tab of the focused space", () => {
    assert.deepEqual(
      diffTarget({ panes: [pane("d2", "t2")], focused: { tab: "t1", pane: "p1" }, tabs: ["t1", "t2"] }),
      { kind: "focus", pane: "d2" },
    );
  });

  it("ignores a diff pane in a tab outside the space and splits right of the focused pane", () => {
    assert.deepEqual(diffTarget({ panes: [pane("d2", "t9")], focused: { tab: "t1", pane: "p1" }, tabs: ["t1"] }), {
      kind: "split",
      pane: "p1",
    });
  });

  it("opens a new tab when focus is on a layout block", () => {
    assert.deepEqual(diffTarget({ panes: [pane("p1", "t1", "x")], focused: { tab: "t1", pane: null } }), {
      kind: "tab",
    });
  });
});
