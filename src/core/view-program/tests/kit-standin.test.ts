import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { elementTree, mountOnScriptedHost } from "@herdr-ade/view-program/testing";

// Importing the testing entry registered the resolve hook, so the names below load the recording stand-in and not the host's kit.
const kit = await import("gpui-kit");
const base = await import("gpui-base");

describe("the recording stand-in for the kit", () => {
  it("answers `gpui-kit` and `gpui-base` once the testing entry is loaded", () => {
    assert.equal(typeof kit.div, "function");
    assert.equal(typeof kit.View, "function");
    assert.equal(typeof base.h_flex, "function");
  });

  it("records the element tree a view builds: tags, style calls and children in order", () => {
    const drawn = kit
      .div()
      .id("card")
      .w(120)
      .child("title")
      .child(base.h_flex().gap_2().child(base.v_flex().child("deep")))
      .child(kit.div().child("tail"));
    assert.deepEqual(elementTree(drawn), {
      tag: "div",
      calls: [
        { name: "id", args: ["card"] },
        { name: "w", args: [120] },
      ],
      children: [
        "title",
        {
          tag: "h_flex",
          calls: [{ name: "gap_2", args: [] }],
          children: [{ tag: "v_flex", calls: [], children: ["deep"] }],
        },
        { tag: "div", calls: [], children: ["tail"] },
      ],
    });
  });

  it("flattens the lists a view gives to `children`", () => {
    const drawn = kit.div().children([kit.div().child("a"), "b"]);
    assert.deepEqual(elementTree(drawn), {
      tag: "div",
      calls: [],
      children: [{ tag: "div", calls: [], children: ["a"] }, "b"],
    });
  });

  it("lets a program's view draw elements, and the scripted host shows the tree it drew", () => {
    const host = mountOnScriptedHost(
      {
        init: () => [0, []],
        update: (count: number) => [count + 1, []],
        subscriptions: () => [],
        view: (count: number) => kit.div().id("counter").child(`count ${count}`),
      },
      { adapters: {}, commandFailed: () => 0 },
    );
    host.settle();
    assert.deepEqual(host.drawn, {
      tag: "div",
      calls: [{ name: "id", args: ["counter"] }],
      children: ["count 0"],
    });
  });

  it("makes a view class that a mod can extend like the host's own", () => {
    class Greeting extends kit.View {
      override render() {
        return kit.div().child("hello");
      }
    }
    assert.deepEqual(elementTree(new Greeting().render()), {
      tag: "div",
      calls: [],
      children: ["hello"],
    });
  });
});
