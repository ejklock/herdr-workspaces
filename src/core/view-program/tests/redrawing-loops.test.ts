// Test design: which loops Herdr can fade in the window it has drawn (its source, crates/herdr-ui, after 0.1.21).
// | element                                        | found |
// | a box with a background, or an icon, fading    | no    |
// | the same with one thing more to paint or change| yes   |
// | a loop of a place or a size                    | yes   |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { elementTree, redrawingLoops } from "@herdr-ade/view-program/testing";

// The testing entry registers the recording stand-in, so the kit loads after it.
const { div, svg } = await import("gpui-kit");
const { h_flex } = await import("gpui-base");

const FADE = { from: 1, to: 0.4, period: 1000, easing: "ease-in-out" } as const;
const box = () => div().id("mark").size(7).rounded_full().bg("#ff0000");
const icon = () => svg("mods/some/ring.svg").id("mark").size(7).text_color("#ff0000");
const found = (drawn: unknown): number => redrawingLoops(elementTree(drawn as never)).length;

describe("the loops that have Herdr build the view again", () => {
  const inPlace = [
    ["a box with a background", box().loop("opacity", FADE)],
    ["an icon", icon().loop("opacity", FADE)],
    ["an element that holds still", div().border(1).child("text")],
  ] as const;
  for (const [name, drawn] of inPlace) it(`leave out ${name}`, () => assert.equal(found(h_flex().child(drawn)), 0));

  const again = [
    ["a box that holds text", box().child("⏺").loop("opacity", FADE)],
    ["a box with no background", div().id("mark").size(7).loop("opacity", FADE)],
    ["a box with a border", box().border(1).border_color("#00ff00").loop("opacity", FADE)],
    [
      "a box that changes under the pointer",
      box()
        .hover((s) => s)
        .loop("opacity", FADE),
    ],
    ["an icon with a background", icon().bg("#00ff00").loop("opacity", FADE)],
    ["a box that moves", box().loop("left", { ...FADE, to: 40 })],
    [
      "a box with two loops",
      box()
        .loop("opacity", FADE)
        .loop("width", { ...FADE, to: 40 }),
    ],
  ] as const;
  for (const [name, drawn] of again)
    it(`count ${name}, however deep`, () => assert.equal(found(h_flex().child(div().child(drawn))), 1));
});
