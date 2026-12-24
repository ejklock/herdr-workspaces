import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { inView, type LayoutNode, type Screen } from "../../src/kernel/in-view.ts";

const block = (id: string, mod: string, over: Partial<LayoutNode> = {}): LayoutNode => ({
  id,
  type: "block",
  content: { mod },
  ...over,
});

/** A window whose sidebar is a stack of the two lists beside the tabs, as the Workspaces layout has them. */
const screen = (active: string | undefined, over: Partial<Screen> = {}): Screen => ({
  layout: {
    id: "root",
    type: "row",
    children: [
      {
        id: "sidebar",
        type: "column",
        children: [
          {
            id: "views",
            type: "stack",
            ...(active === undefined ? {} : { active }),
            children: [block("files", "editor-files"), block("changes", "editor-changes")],
          },
        ],
      },
      { id: "work", type: "block", content: {} },
    ],
  },
  panes: [],
  tab: "t1",
  ...over,
});

describe("a view in the layout", () => {
  it("is on screen while its stack shows it, and not while the stack shows the other", () => {
    assert.equal(inView(screen("files"), "editor-files"), true);
    assert.equal(inView(screen("files"), "editor-changes"), false);
    assert.equal(inView(screen("changes"), "editor-changes"), true);
  });

  it("is on screen as the first that is not hidden when the stack names none it can show, as Herdr picks it", () => {
    for (const active of [undefined, "gone"]) {
      assert.equal(inView(screen(active), "editor-files"), true);
      assert.equal(inView(screen(active), "editor-changes"), false);
    }
    const layout: LayoutNode = {
      type: "stack",
      active: "a",
      children: [block("a", "editor-files", { hidden: true }), block("b", "editor-changes")],
    };
    assert.equal(inView(screen(undefined, { layout }), "editor-files"), false);
    assert.equal(inView(screen(undefined, { layout }), "editor-changes"), true);
  });

  it("is not on screen inside a hidden column, nor in a hidden root", () => {
    const column: LayoutNode = { type: "column", hidden: true, children: [block("files", "editor-files")] };
    assert.equal(inView(screen(undefined, { layout: { type: "row", children: [column] } }), "editor-files"), false);
    assert.equal(inView(screen(undefined, { layout: column }), "editor-files"), false);
  });
});

describe("a view in a pane", () => {
  const panes = [{ mod: "editor-diff", tab: "t2" }, { tab: "t1" }];

  it("is on screen while its tab is shown, or while no tab is named", () => {
    assert.equal(inView(screen("files", { panes }), "editor-diff"), false);
    assert.equal(inView(screen("files", { panes, tab: "t2" }), "editor-diff"), true);
    assert.equal(inView(screen("files", { panes, tab: undefined }), "editor-diff"), true);
  });

  it("is on screen when one of its copies is, wherever the others are", () => {
    const both = screen("files", { panes: [{ mod: "editor-changes", tab: "t1" }] });
    assert.equal(inView(both, "editor-changes"), true);
    assert.equal(inView({ ...both, tab: "t9" }, "editor-changes"), false);
  });
});

describe("a view found nowhere", () => {
  it("counts as on screen, with a layout or with none", () => {
    assert.equal(inView(screen("files"), "editor-diff"), true);
    assert.equal(inView({ layout: undefined, panes: [], tab: undefined }, "editor-files"), true);
  });
});
