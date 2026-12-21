import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { GREY, Palette, diagramColors, themeHex, themeHexColors } from "@herdr-ade/look";

describe("the palette read from the theme", () => {
  it("returns the theme's color for a name", () => {
    assert.equal(new Palette({ foreground: "#101010", muted: "#202020" }).get("muted"), "#202020");
  });

  it("falls back to the foreground color for a name the theme lacks", () => {
    assert.equal(new Palette({ foreground: "#101010" }).get("accent"), "#101010");
  });

  it("falls back to the foreground color for a value that is not a hex color", () => {
    assert.equal(new Palette({ foreground: "#101010", muted: "rgba(0, 0, 0, 0.5)" }).get("muted"), "#101010");
  });

  it("falls back to another hex color of the theme when it has no foreground", () => {
    assert.equal(new Palette({ background: "#303030" }).get("accent"), "#303030");
  });

  it("refuses a theme with no hex color at all", () => {
    assert.throws(() => new Palette({ foreground: "red" }), { message: "the theme has no hex color" });
  });
});

describe("the theme colors of the editor and the browser, with their fallback to a middle grey", () => {
  it("names the grey the editor and the browser fall back to", () => {
    assert.equal(GREY, "#808080");
  });

  it("returns the theme's hex color for a name", () => {
    assert.equal(themeHex({ muted: "#7f848e" }, "muted"), "#7f848e");
    assert.equal(themeHex({ border: "#ffffff18" }, "border"), "#ffffff18");
  });

  it("falls back to grey for a missing name and for a value that is not hex", () => {
    for (const theme of [{}, { muted: "rgb(1,2,3)" }, { muted: "red" }, { muted: "" }]) {
      assert.equal(themeHex(theme, "muted"), "#808080", JSON.stringify(theme));
    }
  });

  it("gives every named color a hex value, grey where the theme's is not hex", () => {
    assert.deepEqual(themeHexColors({ a: "#111111", b: "red", c: "#22222280" }), {
      a: "#111111",
      b: "#808080",
      c: "#22222280",
    });
  });

  it("gives an empty theme no colors", () => {
    assert.deepEqual(themeHexColors({}), {});
  });

  it("keeps for a diagram only its six names, and only where the theme's value is hex", () => {
    const theme = {
      background: "#101010",
      raised: "#111111",
      surface: "rgb(0,0,0)",
      border: "#ffffff18",
      foreground: "#eeeeee",
      dim: "#555555",
      accent: "#ff0000",
      muted: "#777777",
    };
    assert.deepEqual(diagramColors(theme), {
      background: "#101010",
      raised: "#111111",
      border: "#ffffff18",
      foreground: "#eeeeee",
      dim: "#555555",
    });
  });
});
