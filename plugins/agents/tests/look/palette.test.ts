import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Palette } from "../../src/look/palette.ts";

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
