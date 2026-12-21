// Test design: the sidebar's rail helpers, over the stand-in for Herdr that holds the layout, the platform and the shared values.
//
// | Case                     | Scenario                                              | Asserts                                              |
// | find, the root           | the id of the root                                    | the root                                             |
// | find, depth first        | an id under a child, and one id twice                 | the nested block; the first one met going down       |
// | find, absent             | an id nobody has; no layout; no children              | null                                                 |
// | narrow, boundary         | 159 px, 160 px                                        | true, false                                          |
// | narrow, no block         | no sidebar block; a sidebar with no size              | false                                                |
// | toggle, wide             | 268 px on Linux and on macOS                          | the width is kept, collapsed is set, the rail asked  |
// | toggle, the rail         | 44 px with a saved width, and with none               | the saved width, else 268 px, and collapsed clears   |
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register("../ui/switcher/herdr-state-hooks.mjs", import.meta.url);
const stub = await import("../ui/switcher/herdr-state-stub.ts");
const { find, narrow, toggleSidebar } = await import("#adapters/sidebar.ts");

const WIDTH_KEY = "sidebar.width";
const COLLAPSED_KEY = "sidebar.collapsed";

/** A layout whose sidebar block is `px` wide, or has no width when `px` is undefined. */
const layoutWith = (px: number | undefined) => ({
  id: "root",
  children: [{ id: "main" }, { id: "sidebar", ...(px === undefined ? {} : { size: { px } }) }],
});

beforeEach(() => {
  stub.reset();
});

describe("finding a block of the layout", () => {
  const layout = {
    id: "root",
    children: [
      { id: "a", children: [{ id: "deep", tag: "first" }] },
      { id: "b", children: [{ id: "deep", tag: "second" }] },
    ],
  };

  it("gives the node it starts from when that node has the id", () => {
    assert.equal(find(layout, "root"), layout);
  });

  it("gives a block nested under a child, and the first of two with one id going down the children in order", () => {
    assert.equal(find(layout, "a"), layout.children[0]);
    assert.equal(find(layout, "deep"), layout.children[0]?.children[0]);
  });

  it("gives null when no block has the id, when there is no layout and when a block has no children", () => {
    assert.equal(find(layout, "missing"), null);
    assert.equal(find(undefined, "root"), null);
    assert.equal(find({ id: "leaf" }, "root"), null);
  });
});

describe("whether the sidebar is the narrow rail", () => {
  const narrowWith = (px: number | undefined) => {
    stub.state.layout = layoutWith(px);
    return narrow();
  };

  it("is true at 159 px and false at 160 px", () => {
    assert.equal(narrowWith(159), true);
    assert.equal(narrowWith(160), false);
  });

  it("is false when the sidebar has no width and when the layout has no sidebar block", () => {
    assert.equal(narrowWith(undefined), false);
    stub.state.layout = { id: "root", children: [{ id: "main" }] };
    assert.equal(narrow(), false);
    stub.state.layout = undefined;
    assert.equal(narrow(), false);
  });
});

describe("toggling the sidebar between the rail and its width", () => {
  /** Toggles with the sidebar `px` wide and gives what it did to Herdr, in order. */
  function toggled(px: number | undefined, platform = "linux") {
    stub.state.layout = layoutWith(px);
    stub.state.platform = platform;
    toggleSidebar();
    return stub.calls.map((call) => [call.verb, ...call.args]);
  }

  it("keeps the wide width, sets collapsed and asks for the 44 px rail on Linux", () => {
    assert.deepEqual(toggled(268), [
      ["setShared", WIDTH_KEY, 268],
      ["setShared", COLLAPSED_KEY, true],
      ["run", "layout.resize", { id: "sidebar", px: 44 }],
    ]);
  });

  it("asks for the 76 px rail that leaves the traffic lights room on macOS", () => {
    assert.deepEqual(toggled(268, "macos").at(-1), ["run", "layout.resize", { id: "sidebar", px: 76 }]);
  });

  it("widens the rail back to the width it had and clears collapsed", () => {
    stub.state.shared[WIDTH_KEY] = 300;
    assert.deepEqual(toggled(44), [
      ["setShared", COLLAPSED_KEY, false],
      ["run", "layout.resize", { id: "sidebar", px: 300 }],
    ]);
  });

  it("widens the rail to 268 px when no width was kept", () => {
    assert.deepEqual(toggled(44).at(-1), ["run", "layout.resize", { id: "sidebar", px: 268 }]);
  });
});
