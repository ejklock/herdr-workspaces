import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { elementTree, findNode, type ElementNode } from "@herdr-ade/view-program/testing";

// Importing the testing entry registered the resolve hook, so the name below loads the recording stand-in.
const kit = await import("gpui-kit");

/** The tree of an element the stand-in kit built, which is never text. */
function nodeOf(drawn: unknown): ElementNode {
  const tree = elementTree(drawn);
  assert.equal(typeof tree, "object");
  return tree as ElementNode;
}

/** An element drawn with a conditional inside a conditional, each held or not as told. */
const nestedConditionals = (outer: boolean, inner: boolean) =>
  kit.div().when(outer, (el) => el.child("outer").when(inner, (nested) => nested.child(kit.div().id("inner")).w(4)));

/** Accepts the element with a call whose first argument is `name`, as an `id` call is. */
const isNamed = (name: string) => (node: ElementNode) => node.calls.some((call) => call.args[0] === name);

const tagOrText = (child: ElementNode | string): string => (typeof child === "string" ? child : child.tag);

describe("a conditional branch on the recording stand-in", () => {
  it("adds what the branch draws to the element when the condition holds", () => {
    const drawn = kit
      .div()
      .id("row")
      .when(true, (el) => el.child("shown").bg("#f00"));
    assert.deepEqual(elementTree(drawn), {
      tag: "div",
      calls: [
        { name: "id", args: ["row"] },
        { name: "bg", args: ["#f00"] },
      ],
      children: ["shown"],
    });
  });

  it("adds nothing, and does not run the branch, when the condition is false", () => {
    let ran = false;
    const drawn = kit.div().when(0, (el) => {
      ran = true;
      return el.child("hidden");
    });
    assert.equal(ran, false);
    assert.deepEqual(elementTree(drawn), { tag: "div", calls: [], children: [] });
  });

  it("applies a conditional inside a conditional only when both conditions hold", () => {
    const both = nodeOf(nestedConditionals(true, true));
    assert.deepEqual(both.children.map(tagOrText), ["outer", "div"]);
    assert.deepEqual(both.calls, [{ name: "w", args: [4] }]);
    assert.deepEqual(nodeOf(nestedConditionals(true, false)).children, ["outer"]);
    assert.deepEqual(nodeOf(nestedConditionals(false, true)).children, []);
  });

  it("yields what the branch returns when the condition holds, even when that is another element", () => {
    const drawn = kit.div().when(true, () => kit.svg("o.svg"));
    assert.deepEqual(elementTree(drawn), { tag: "svg", args: ["o.svg"], calls: [], children: [] });
  });

  it("yields what a map inside the branch returns when the condition holds", () => {
    const drawn = kit.div().when(true, (el) => el.map(() => kit.svg("m.svg")));
    assert.deepEqual(elementTree(drawn), { tag: "svg", args: ["m.svg"], calls: [], children: [] });
  });

  it("yields the same element when the branch returns the element it was given", () => {
    const element = kit.div().id("row");
    assert.equal(
      element.when(true, (el) => el.child("shown")),
      element,
    );
  });

  it("returns the element itself, without running the branch, when the condition is false", () => {
    let ran = false;
    const element = kit.div();
    const drawn = element.when(false, () => {
      ran = true;
      return kit.svg("never.svg");
    });
    assert.equal(ran, false);
    assert.equal(drawn, element);
  });

  it("is found by a predicate once its branch has added the element", () => {
    const drawn = kit.div().child(kit.div().when(true, (el) => el.child(kit.div().id("chat"))));
    assert.equal(findNode(elementTree(drawn), isNamed("chat"))?.calls[0]?.name, "id");
    assert.equal(findNode(elementTree(drawn), isNamed("missing")), undefined);
  });
});

describe("a map on the recording stand-in", () => {
  it("passes the element to the transform, so what the transform adds is recorded on it", () => {
    const element = kit.div().map((el) => el.child("x"));
    assert.deepEqual(elementTree(element), { tag: "div", calls: [], children: ["x"] });
  });

  it("returns what the transform returns, even when that is another element", () => {
    const other = kit.svg("other.svg").size(3);
    const drawn = kit
      .div()
      .id("first")
      .map(() => other);
    assert.equal(drawn, other);
    assert.deepEqual(elementTree(drawn), {
      tag: "svg",
      args: ["other.svg"],
      calls: [{ name: "size", args: [3] }],
      children: [],
    });
  });

  it("applies inside a conditional whose condition holds, and is not recorded as a call", () => {
    const drawn = kit.div().when(true, (el) => el.map((same) => same.child("mapped")));
    assert.deepEqual(elementTree(drawn), { tag: "div", calls: [], children: ["mapped"] });
  });

  it("does not run the transform inside a conditional whose condition is false", () => {
    let ran = false;
    const drawn = kit.div().when(false, (el) =>
      el.map((same) => {
        ran = true;
        return same;
      }),
    );
    assert.equal(ran, false);
    assert.deepEqual(elementTree(drawn), { tag: "div", calls: [], children: [] });
  });
});

describe("a style callback on the recording stand-in", () => {
  it("records the styles a hover callback sets as the calls of one element in the hover call", () => {
    const node = nodeOf(kit.div().hover((el) => el.bg("#222").text_color("#fff")));
    assert.equal(node.calls.length, 1);
    assert.equal(node.calls[0]?.name, "hover");
    const style = node.calls[0]?.args[0] as ElementNode;
    assert.deepEqual(style.calls, [
      { name: "bg", args: ["#222"] },
      { name: "text_color", args: ["#fff"] },
    ]);
  });

  it("keeps the style a callback sets whether it returns the element or nothing", () => {
    const node = nodeOf(
      kit.div().active((el) => {
        el.opacity(0.5);
      }),
    );
    const style = node.calls[0]?.args[0] as ElementNode;
    assert.deepEqual(style.calls, [{ name: "opacity", args: [0.5] }]);
  });

  it("does not add a style element to the children", () => {
    assert.deepEqual(nodeOf(kit.div().hover((el) => el.bg("#222"))).children, []);
  });
});

describe("the builders on the recording stand-in", () => {
  it("keeps the path an svg is built with", () => {
    const node = nodeOf(kit.svg("mods/workspaces/check.svg").size(15));
    assert.equal(node.tag, "svg");
    assert.deepEqual(node.args, ["mods/workspaces/check.svg"]);
    assert.deepEqual(node.calls, [{ name: "size", args: [15] }]);
  });

  it("keeps the source an image is built with", () => {
    const node = nodeOf(kit.image("mods/workspaces/logo.png"));
    assert.equal(node.tag, "image");
    assert.deepEqual(node.args, ["mods/workspaces/logo.png"]);
  });

  it("shows no arguments for an element built with none", () => {
    assert.equal("args" in nodeOf(kit.div()), false);
  });
});
