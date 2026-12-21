import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { diffTints, Palette } from "@herdr-ade/look";

describe("the palette read from the theme", () => {
  it("returns the theme's color for a name", () => {
    const palette = new Palette({ foreground: "#101010", muted: "#202020" });
    assert.equal(palette.get("muted"), "#202020");
  });

  it("falls back to the foreground color for a name the theme lacks", () => {
    const palette = new Palette({ foreground: "#101010" });
    assert.equal(palette.get("accent"), "#101010");
  });

  it("falls back to the foreground color for a value that is not a hex color", () => {
    const palette = new Palette({ foreground: "#101010", muted: "rgba(0, 0, 0, 0.5)" });
    assert.equal(palette.get("muted"), "#101010");
  });

  it("falls back to another hex color of the theme when it has no foreground", () => {
    const palette = new Palette({ background: "#303030" });
    assert.equal(palette.get("accent"), "#303030");
  });

  it("refuses a theme with no hex color at all", () => {
    assert.throws(() => new Palette({ foreground: "red" }), { message: "the theme has no hex color" });
  });
});

describe("the colors of a diff's changed lines", () => {
  it("are the terminal's solid red and green on a dark theme, with pale text and the theme's red and green as accent", () => {
    const { removed, added } = diffTints({
      background: "#0f1218",
      foreground: "#dfe3ea",
      ansi1: "#f7768e",
      ansi2: "#9ece6a",
    });
    assert.deepEqual(
      { removed, added },
      {
        removed: { line: "#380701", word: "#5f0e04", text: "#f9d2d9", accent: "#f7768e" },
        added: { line: "#0b2700", word: "#194302", text: "#d7f5c9", accent: "#9ece6a" },
      },
    );
  });

  it("are the theme's own red and green at 30% for a line and 35% for a word on a light theme, with its foreground as text", () => {
    const { removed, added } = diffTints({
      background: "#ffffff",
      foreground: "#202020",
      ansi1: "#c0392b",
      ansi2: "#27ae60",
    });
    assert.deepEqual(
      { removed, added },
      {
        removed: { line: "#c0392b4D", word: "#c0392b59", text: "#202020", accent: "#c0392b" },
        added: { line: "#27ae604D", word: "#27ae6059", text: "#202020", accent: "#27ae60" },
      },
    );
  });

  it("read a short or translucent hex color by its six digits", () => {
    const tints = diffTints({ background: "#fff", foreground: "#000000cc", ansi1: "#f00", ansi2: "#00ff0080" });
    assert.deepEqual([tints.removed.line, tints.added.word, tints.added.text], ["#ff00004D", "#00ff0059", "#000000"]);
  });

  it("take a middle grey, dark, for a theme with no background, and for a color that is not hex", () => {
    const tints = diffTints({ ansi1: "red" });
    assert.deepEqual([tints.removed.line, tints.removed.accent], ["#380701", "#808080"]);
  });
});
