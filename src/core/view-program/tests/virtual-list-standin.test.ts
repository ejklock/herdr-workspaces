// Test design: what `gpui-base` answers under test for a virtual list: the list, its scrollbar and its scroll handle, shaped
// as the kit declares them.
//
// | Case              | Scenario                                              | Asserts                                                        |
// | list record       | a view draws `v_virtual_list(id, count, height, ...)` | the node is `v_virtual_list` and keeps the id, count, row height |
// | lazy rows         | the list is drawn                                     | no row is built by the draw                                    |
// | list calls        | `track_scroll`, `on_item_click` and `size_full`       | the node keeps each call with its arguments                    |
// | scrollbar         | `new`, `horizontal` and `vertical` of the paired name | a `Scrollbar` node keeps the id and the calls made on it       |
// | handle scrolls    | a handle is asked for rows, with and without a place  | it records each in order, with `top` where none is given       |
// | handles apart     | two handles are made                                  | each keeps its own scrolls; forgetting drops them all          |
// | release           | a handle is released                                  | it says it was                                                 |
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { elementTree, findNode, forgetScrollHandles, scrollHandles } from "@herdr-ade/view-program/testing";

// Importing the testing entry registered the resolve hook, so this loads the recording stand-in and not the host's kit.
const base = await import("gpui-base");

beforeEach(() => forgetScrollHandles());

/** The key reader a list is built with. */
const rowKey = (index: number): string => `row:${index}`;

/** The first element of a drawn tree with this tag. */
function tagged(drawn: unknown, tag: string) {
  return findNode(elementTree(drawn), (node) => node.tag === tag);
}

describe("the recording virtual list", () => {
  it("keeps the id, the item count and the row height it was built with", () => {
    const list = base.v_virtual_list("rows", 40, 20, rowKey, () => []);
    const args = tagged(list, "v_virtual_list")?.args ?? [];
    assert.equal(args[0], "rows");
    assert.equal(args[1], 40);
    assert.equal(args[2], 20);
    assert.equal(args[3], rowKey);
  });

  it("builds no row when it is drawn", () => {
    const built: number[] = [];
    base.v_virtual_list(
      "rows",
      100,
      20,
      (index) => `row:${index}`,
      (range) => {
        for (let index = range.start; index < range.end; index += 1) built.push(index);
        return [] as never;
      },
    );
    assert.deepEqual(built, [], "drawing the list builds no row");
  });

  it("keeps the calls a view makes on it, with their arguments", () => {
    const handle = base.VirtualListScrollHandle.new();
    const list = base
      .v_virtual_list(
        "rows",
        1,
        20,
        () => "k",
        () => [],
      )
      .track_scroll(handle)
      .size_full();
    assert.deepEqual(tagged(list, "v_virtual_list")?.calls, [
      { name: "track_scroll", args: [handle] },
      { name: "size_full", args: [] },
    ]);
  });
});

describe("the recording scrollbar", () => {
  it("is a `Scrollbar` element that keeps the id of the list it is paired with and the calls made on it", () => {
    const bar = base.Scrollbar.vertical("rows").viewport_from_layout().absolute();
    assert.deepEqual(elementTree(bar), {
      tag: "Scrollbar",
      args: ["rows"],
      calls: [
        { name: "viewport_from_layout", args: [] },
        { name: "absolute", args: [] },
      ],
      children: [],
    });
  });

  it("is made by `new`, `horizontal` and `vertical`, each keeping its id", () => {
    for (const make of [base.Scrollbar.new, base.Scrollbar.horizontal, base.Scrollbar.vertical]) {
      assert.deepEqual(tagged(make("pane-list"), "Scrollbar")?.args, ["pane-list"]);
    }
  });
});

describe("the recording virtual list scroll handle", () => {
  it("records each row it is asked to show, in order, with where it is placed", () => {
    const handle = base.VirtualListScrollHandle.new();
    handle.scroll_to_item(12, "center");
    handle.scroll_to_item(3);
    assert.deepEqual(scrollHandles()[0]?.scrolls, [
      { index: 12, align: "center" },
      { index: 3, align: "top" },
    ]);
  });

  it("keeps the scrolls of each handle apart, and forgets them all on request", () => {
    const first = base.VirtualListScrollHandle.new();
    const second = base.VirtualListScrollHandle.new();
    first.scroll_to_item(1);
    second.scroll_to_item(2, "center");
    assert.deepEqual(
      scrollHandles().map((handle) => handle.scrolls),
      [[{ index: 1, align: "top" }], [{ index: 2, align: "center" }]],
    );
    forgetScrollHandles();
    assert.deepEqual(scrollHandles(), []);
  });

  it("says it was released", () => {
    assert.equal(base.VirtualListScrollHandle.new().release(), true);
  });
});
