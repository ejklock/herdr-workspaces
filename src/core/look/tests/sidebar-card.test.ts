import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_SIDEBAR_WIDTH,
  DEFAULT_WORKSPACE_COLOR,
  TASK_CARD,
  WORKSPACE_COLORS,
  badgeFill,
  titleCharactersPerLine,
} from "@herdr-ade/look";

describe("the sidebar's agent card", () => {
  it("keeps the sidebar 268 px wide until the window shares a width", () => {
    assert.equal(DEFAULT_SIDEBAR_WIDTH, 268);
  });

  it("breathes apart without a border: its padding, line gap and margin", () => {
    assert.deepEqual(TASK_CARD, {
      padX: 12,
      padY: 9,
      lineGap: 4,
      marginY: 1,
      titleCharWidth: 7.2,
      listInset: 16,
      timeWidth: 24,
    });
  });

  it("cuts a title where the sidebar's width less the list's padding and the card's own runs out", () => {
    assert.equal(titleCharactersPerLine(268), Math.floor((268 - 16 - 2 * 12) / 7.2));
    assert.equal(titleCharactersPerLine(undefined), 31);
    assert.equal(titleCharactersPerLine(400), 50);
  });
});

describe("the strong hues of a workspace's badge", () => {
  it("names six theme colors with the hue each shows as", () => {
    assert.deepEqual(WORKSPACE_COLORS, {
      ansi6: "#22a99a",
      ansi3: "#e3814f",
      ansi4: "#5b8def",
      ansi5: "#8b7cf6",
      ansi2: "#3fae6a",
      ansi1: "#d9649a",
    });
    assert.equal(DEFAULT_WORKSPACE_COLOR, "ansi6");
  });

  it("fills a badge with its stored hex, its strong hue, its theme color, or the default hue", () => {
    assert.equal(badgeFill("#123456", {}), "#123456");
    assert.equal(badgeFill("ansi4", { ansi4: "#000000" }), "#5b8def");
    assert.equal(badgeFill("accent", { accent: "#abcdef" }), "#abcdef");
    assert.equal(badgeFill("accent", {}), "#22a99a");
    assert.equal(badgeFill(undefined, {}), "#22a99a");
    assert.equal(badgeFill("", {}), "#22a99a");
  });
});
