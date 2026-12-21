import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { diffTints } from "@herdr-ade/look";

const editorTheme = { ansi1: "#e06c75", ansi2: "#98c379", foreground: "#abb2bf", background: "#ffffff" };
const darkLines = {
  removed: { line: "#380701", word: "#5f0e04" },
  added: { line: "#0b2700", word: "#194302" },
};
const pick = (colors: Record<string, string>) => {
  const tints = diffTints(colors);
  return {
    removed: { line: tints.removed.line, word: tints.removed.word },
    added: { line: tints.added.line, word: tints.added.word },
    filler: tints.filler,
  };
};

describe("the colors of a diff's changed lines", () => {
  it("are the terminal's solid red and green on a dark theme, with pale text and the theme's red and green as accent", () => {
    assert.deepEqual(diffTints({ background: "#0f1218", foreground: "#dfe3ea", ansi1: "#f7768e", ansi2: "#9ece6a" }), {
      removed: { line: "#380701", word: "#5f0e04", text: "#f9d2d9", accent: "#f7768e" },
      added: { line: "#0b2700", word: "#194302", text: "#d7f5c9", accent: "#9ece6a" },
      filler: "#dfe3ea14",
    });
  });

  it("are the theme's own red and green at 30% for a line and 35% for a word on a light theme, with its foreground as text", () => {
    assert.deepEqual(diffTints({ background: "#ffffff", foreground: "#202020", ansi1: "#c0392b", ansi2: "#27ae60" }), {
      removed: { line: "#c0392b4D", word: "#c0392b59", text: "#202020", accent: "#c0392b" },
      added: { line: "#27ae604D", word: "#27ae6059", text: "#202020", accent: "#27ae60" },
      filler: "#20202014",
    });
  });

  it("wash the empty side of a change row with the foreground at 8%", () => {
    assert.equal(diffTints(editorTheme).filler, "#abb2bf14");
  });

  it("derive line, word and filler tints from the theme hues", () => {
    assert.deepEqual(pick(editorTheme), {
      removed: { line: "#e06c754D", word: "#e06c7559" },
      added: { line: "#98c3794D", word: "#98c37959" },
      filler: "#abb2bf14",
    });
  });

  it("keep the digits of an uppercase value", () => {
    assert.equal(diffTints({ ...editorTheme, ansi1: "#E06C75" }).removed.line, "#E06C754D");
  });

  it("expand a short hex", () => {
    assert.equal(diffTints({ ...editorTheme, ansi1: "#abc" }).removed.word, "#aabbcc59");
  });

  it("replace an alpha already present", () => {
    assert.equal(diffTints({ ...editorTheme, ansi1: "#e06c7580" }).removed.line, "#e06c754D");
  });

  it("read a short or translucent hex color by its six digits", () => {
    const tints = diffTints({ background: "#fff", foreground: "#000000cc", ansi1: "#f00", ansi2: "#00ff0080" });
    assert.deepEqual([tints.removed.line, tints.added.word, tints.added.text], ["#ff00004D", "#00ff0059", "#000000"]);
  });

  for (const bad of [undefined, "", "rgb(1,2,3)", "red", "#12", "#1234567"]) {
    it(`fall back to grey for a red of ${JSON.stringify(bad)}`, () => {
      const colors: Record<string, string> = { ansi2: "#98c379", foreground: "#abb2bf", background: "#ffffff" };
      if (bad !== undefined) colors["ansi1"] = bad;
      const tints = diffTints(colors);
      assert.equal(tints.removed.line, "#8080804D");
      assert.equal(tints.removed.accent, "#808080");
    });
  }

  it("fall back to grey for a missing foreground", () => {
    assert.equal(diffTints({ background: "#ffffff" }).filler, "#80808014");
  });

  for (const background of ["#21252b", "#121720", "#bbbbbb", undefined, "not-a-color"]) {
    it(`paint the solid dark palette on background ${JSON.stringify(background)}`, () => {
      const colors: Record<string, string> = { ansi1: "#e06c75", ansi2: "#98c379", foreground: "#abb2bf" };
      if (background !== undefined) colors["background"] = background;
      assert.deepEqual(pick(colors), { ...darkLines, filler: "#abb2bf14" });
    });
  }

  for (const background of ["#ffffff", "#fafafa", "#bcbcbc", "#fff"]) {
    it(`derive the tints from the theme on background ${background}`, () => {
      assert.deepEqual(pick({ ...editorTheme, background }), {
        removed: { line: "#e06c754D", word: "#e06c7559" },
        added: { line: "#98c3794D", word: "#98c37959" },
        filler: "#abb2bf14",
      });
    });
  }

  it("take a middle grey, dark, for a theme with no background, and for a color that is not hex", () => {
    const tints = diffTints({ ansi1: "red" });
    assert.deepEqual([tints.removed.line, tints.removed.accent], ["#380701", "#808080"]);
  });
});
