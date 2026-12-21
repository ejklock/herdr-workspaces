import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Row } from "../../src/changes/diff.ts";
import hljs from "@highlightjs/cdn-assets/es/highlight.js";
import {
  cachedSyntaxLines,
  syntaxLines,
  syntaxPalette,
  sideTexts,
  type Highlighter,
  type SyntaxSpan,
} from "../../src/changes/syntax.ts";

const joined = (line: SyntaxSpan[]): string => line.map((s) => s.text).join("");
const colorOf = (line: SyntaxSpan[], text: string) => line.find((s) => s.text === text)?.color;

function lines(text: string, path: string): SyntaxSpan[][] {
  const result = syntaxLines(hljs, text, path);
  assert.deepEqual(result.map(joined), text.split("\n"), "each line's spans join back to the line");
  return result;
}

describe("syntaxLines", () => {
  it("colors a TypeScript sample by the editor's names", () => {
    const [first, second] = lines('const n: number = 1; // x\nfunction f() { return "s"; }', "src/a.ts");
    assert.ok(first && second);
    assert.equal(colorOf(first, "const"), "keyword");
    assert.equal(colorOf(first, "1"), "number");
    assert.equal(colorOf(first, "// x"), "comment");
    assert.equal(colorOf(second, "function"), "keyword");
    assert.equal(colorOf(second, "return"), "keyword");
    assert.equal(colorOf(second, '"s"'), "string");
    assert.equal(colorOf(second, "f"), "function");
  });

  it("colors a PHP keyword and variable", () => {
    const [line] = lines("<?php $a = new Foo();", "x.php");
    assert.ok(line);
    assert.equal(colorOf(line, "new"), "keyword");
    assert.equal(colorOf(line, "$a"), "variable");
    assert.equal(colorOf(line, "Foo"), "type");
  });

  it("colors every line of a multi-line comment", () => {
    const result = lines("/* one\ntwo\nthree */", "a.js");
    assert.deepEqual(
      result.map((l) => l.map((s) => s.color)),
      [["comment"], ["comment"], ["comment"]],
    );
  });

  it("round-trips escaped characters and quotes", () => {
    const [line] = lines(`a < b && c > "d" + 'e'`, "a.js");
    assert.ok(line);
    assert.equal(colorOf(line, `"d"`), "string");
  });

  it("gives an empty text one line with no colored span", () => {
    const result = lines("", "a.ts");
    assert.equal(result.length, 1);
    assert.equal(joined(result[0] ?? []), "");
  });

  it("keeps a final empty line after a trailing newline", () => {
    const result = lines("let a = 1;\n", "a.ts");
    assert.equal(result.length, 2);
  });

  it("keeps a carriage return inside the line text", () => {
    const result = lines("let a = 1;\r\nlet b = 2;\r\n", "a.ts");
    assert.equal(result.length, 3);
    assert.ok(joined(result[0] ?? []).endsWith("\r"));
  });

  it("leaves an unknown or missing extension uncolored without calling highlight", () => {
    const calls: string[] = [];
    const spy = {
      getLanguage: (name: string) => hljs.getLanguage(name),
      highlight: (...args: Parameters<typeof hljs.highlight>) => {
        calls.push(String(args[1]));
        return hljs.highlight(...args);
      },
    };
    for (const path of ["x.unknownext", "Makefile", "dir.d/LICENSE", ".gitignore"]) {
      const result = syntaxLines(spy, "a b\nc", path);
      assert.deepEqual(result, [[{ text: "a b" }], [{ text: "c" }]], path);
    }
    assert.deepEqual(calls, []);
  });

  it("colors an escape inside a string with the escape name and the rest with the string name", () => {
    const [line] = lines("let c = '\\n';", "a.rs");
    assert.ok(line);
    assert.equal(colorOf(line, "\\n"), "string.escape");
    assert.deepEqual(
      line.filter((s) => s.color === "string").map((s) => s.text),
      ["'", "'"],
    );
  });

  it("colors an interpolation inside a template literal apart from the literal around it", () => {
    const [line] = lines("`a${x}b`", "a.ts");
    assert.deepEqual(line, [
      { text: "`a", color: "string" },
      { text: "${x}", color: "string.escape" },
      { text: "b`", color: "string" },
    ]);
  });

  it("leaves a class with no mapping uncolored and keeps colored children inside it", () => {
    const [line] = lines('<a href="x">t</a>', "a.html");
    assert.ok(line);
    assert.equal(colorOf(line, "a"), undefined);
    assert.equal(colorOf(line, "<"), undefined);
    assert.equal(colorOf(line, "href"), "constant");
    assert.equal(colorOf(line, '"x"'), "string");
  });

  it("gives an unmapped class inside a colored one its parent's color", () => {
    const [line] = lines("/** @param x */", "a.ts");
    assert.equal(colorOf(line ?? [], "@param"), "comment");
  });

  it("maps a built-in name to the type color", () => {
    const [line] = lines("let n: number = 1;", "a.ts");
    assert.equal(colorOf(line ?? [], "number"), "type");
  });

  it("maps a class name to the type color", () => {
    const [line] = lines("new Map();", "a.ts");
    assert.equal(colorOf(line ?? [], "Map"), "type");
  });

  it("finds the language by a case-insensitive extension", () => {
    const [line] = lines("let a = 1;", "A.TS");
    assert.equal(colorOf(line ?? [], "let"), "keyword");
  });
});

describe("syntaxPalette", () => {
  const theme = {
    ansi1: "#010101",
    ansi2: "#020202",
    ansi3: "#030303",
    ansi4: "#040404",
    ansi5: "#050505",
    ansi6: "#060606",
    dim: "#0d0d0d",
    muted: "#0e0e0e",
    foreground: "#0f0f0f",
  };

  it("palette maps each name to the same theme key as the editor", () => {
    assert.deepEqual(syntaxPalette(theme), {
      keyword: "#050505",
      string: "#020202",
      comment: "#0d0d0d",
      function: "#040404",
      type: "#030303",
      number: "#010101",
      constant: "#060606",
      variable: "#0f0f0f",
      operator: "#060606",
      punctuation: "#0e0e0e",
      boolean: "#030303",
      "string.escape": "#060606",
    });
  });

  it("palette leaves out a name whose theme key is missing", () => {
    const { ansi5: _gone, ...rest } = theme;
    const palette = syntaxPalette(rest);
    assert.equal("keyword" in palette, false);
    assert.equal(palette.string, "#020202");
  });

  it("palette leaves out a name whose theme value is not hex", () => {
    const palette = syntaxPalette({ ...theme, ansi5: "magenta", ansi2: "#12" });
    assert.equal("keyword" in palette, false);
    assert.equal("string" in palette, false);
    assert.equal(palette.number, "#010101");
  });

  it("palette accepts short hex values", () => {
    const palette = syntaxPalette({ ansi5: "#abc", ansi2: "#abcd", ansi1: "#abcde" });
    assert.equal(palette.keyword, "#abc");
    assert.equal(palette.string, "#abcd");
    assert.equal("number" in palette, false);
  });
});

describe("sideTexts", () => {
  const cell = (line: number, text: string) => ({ line, text });
  const rows: Row[] = [
    { kind: "same", left: cell(1, "a"), right: cell(1, "a") },
    { kind: "change", block: 0, left: cell(2, "old"), right: cell(2, "new") },
    { kind: "change", block: 0, right: cell(3, "extra") },
    { kind: "same", left: cell(3, "z"), right: cell(4, "z") },
  ];

  it("side text rebuilds the old and the new file from same and change rows", () => {
    assert.deepEqual(sideTexts(rows), { old: "a\nold\nz", new: "a\nnew\nextra\nz" });
  });

  it("side text leaves the old side empty for an added file", () => {
    const added: Row[] = [
      { kind: "change", block: 0, right: cell(1, "x") },
      { kind: "change", block: 0, right: cell(2, "y") },
    ];
    assert.deepEqual(sideTexts(added), { old: "", new: "x\ny" });
  });

  it("side text leaves the new side empty for a deleted file", () => {
    const deleted: Row[] = [
      { kind: "change", block: 0, left: cell(1, "x") },
      { kind: "change", block: 0, left: cell(2, "y") },
    ];
    assert.deepEqual(sideTexts(deleted), { old: "x\ny", new: "" });
  });

  it("side text leaves a blank line where the cells skip a line number", () => {
    const gap: Row[] = [
      { kind: "same", left: cell(1, "a"), right: cell(1, "a") },
      { kind: "same", left: cell(3, "b"), right: cell(3, "b") },
    ];
    assert.deepEqual(sideTexts(gap), { old: "a\n\nb", new: "a\n\nb" });
  });

  it("side text keeps blank lines between cells in place", () => {
    const blank: Row[] = [
      { kind: "same", left: cell(1, "a"), right: cell(1, "a") },
      { kind: "same", left: cell(2, ""), right: cell(2, "") },
      { kind: "same", left: cell(3, "b"), right: cell(3, "b") },
    ];
    assert.deepEqual(sideTexts(blank), { old: "a\n\nb", new: "a\n\nb" });
  });
});

describe("token cache", () => {
  /** A highlighter that counts its highlight calls and wraps each text in a keyword span. */
  function counting(): { hl: Highlighter; calls: () => number } {
    let n = 0;
    const hl: Highlighter = {
      getLanguage: () => ({}),
      highlight: (code) => {
        n++;
        return { value: `<span class="hljs-keyword">${code}</span>` };
      },
    };
    return { hl, calls: () => n };
  }

  it("highlights the same text and language once and returns equal tokens", () => {
    const { hl, calls } = counting();
    const first = syntaxLines(hl, "same-text-once", "a.ts");
    const second = syntaxLines(hl, "same-text-once", "b.ts");
    assert.equal(calls(), 1);
    assert.deepEqual(second, first);
    assert.equal(second, first, "a hit hands back the stored lines");
  });

  it("highlights the same text again under another language", () => {
    const { hl, calls } = counting();
    syntaxLines(hl, "same-text-two-languages", "a.ts");
    syntaxLines(hl, "same-text-two-languages", "a.py");
    assert.equal(calls(), 2);
  });

  it("evicts the oldest entry once 16 are held", () => {
    const { hl, calls } = counting();
    for (let i = 0; i < 17; i++) syntaxLines(hl, `evict-${i}`, "a.ts");
    assert.equal(calls(), 17);
    syntaxLines(hl, "evict-16", "a.ts");
    assert.equal(calls(), 17);
    syntaxLines(hl, "evict-0", "a.ts");
    assert.equal(calls(), 18);
  });

  it("evicts the oldest text once the kept characters pass 4,000,000", () => {
    const { hl } = counting();
    const big = (tag: string): string => tag.padEnd(1_500_000, "x");
    const first = syntaxLines(hl, big("size-a"), "a.ts");
    const second = syntaxLines(hl, big("size-b"), "a.ts");
    const third = syntaxLines(hl, big("size-c"), "a.ts");
    assert.equal(cachedSyntaxLines(big("size-a"), "a.ts"), undefined);
    assert.equal(cachedSyntaxLines(big("size-b"), "a.ts"), second);
    assert.equal(cachedSyntaxLines(big("size-c"), "a.ts"), third);
    assert.notEqual(first, third);
  });

  it("refreshes the age of a big text that is read again", () => {
    const { hl } = counting();
    const big = (tag: string): string => tag.padEnd(1_500_000, "y");
    const first = syntaxLines(hl, big("age-a"), "a.ts");
    syntaxLines(hl, big("age-b"), "a.ts");
    syntaxLines(hl, big("age-a"), "a.ts");
    syntaxLines(hl, big("age-c"), "a.ts");
    assert.equal(cachedSyntaxLines(big("age-a"), "a.ts"), first);
    assert.equal(cachedSyntaxLines(big("age-b"), "a.ts"), undefined);
  });

  it("highlights a text over the bound without keeping it or evicting another", () => {
    const { hl } = counting();
    const small = syntaxLines(hl, "bound-small", "a.ts");
    const text = "w".repeat(4_000_001);
    const result = syntaxLines(hl, text, "a.ts");
    assert.deepEqual(result, [[{ text, color: "keyword" }]]);
    assert.equal(cachedSyntaxLines(text, "a.ts"), undefined);
    assert.equal(cachedSyntaxLines("bound-small", "a.ts"), small);
  });

  it("refreshes an entry when it is read", () => {
    const { hl, calls } = counting();
    syntaxLines(hl, "refresh-kept", "a.ts");
    for (let i = 0; i < 10; i++) syntaxLines(hl, `refresh-a-${i}`, "a.ts");
    syntaxLines(hl, "refresh-kept", "a.ts");
    for (let i = 0; i < 10; i++) syntaxLines(hl, `refresh-b-${i}`, "a.ts");
    assert.equal(calls(), 21);
    syntaxLines(hl, "refresh-kept", "a.ts");
    assert.equal(calls(), 21);
  });

  it("returns the stored lines of a JavaScript sample, equal to the spans written out by hand", () => {
    const sample = 'const cachedSample = "yes";\nreturn 1;';
    syntaxLines(hljs, sample, "x.js");
    const cached = cachedSyntaxLines(sample, "y.js");
    assert.deepEqual(cached, [
      [
        { text: "const", color: "keyword" },
        { text: " cachedSample = " },
        { text: '"yes"', color: "string" },
        { text: ";" },
      ],
      [{ text: "return", color: "keyword" }, { text: " " }, { text: "1", color: "number" }, { text: ";" }],
    ]);
  });

  it("looks up nothing for a text never highlighted and never calls the highlighter", () => {
    const { hl, calls } = counting();
    assert.equal(cachedSyntaxLines("lookup-never-seen", "a.ts"), undefined);
    assert.equal(calls(), 0);
    const stored = syntaxLines(hl, "lookup-seen", "a.ts");
    assert.equal(cachedSyntaxLines("lookup-seen", "b.ts"), stored);
    assert.equal(calls(), 1);
  });

  it("looks up nothing for the same text under another extension", () => {
    const { hl } = counting();
    syntaxLines(hl, "lookup-other-language", "a.ts");
    assert.equal(cachedSyntaxLines("lookup-other-language", "a.py"), undefined);
    assert.equal(cachedSyntaxLines("lookup-other-text", "a.ts"), undefined);
  });
});
