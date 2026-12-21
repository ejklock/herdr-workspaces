import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { changedWords, type Segment, type WordDiffLine } from "../../src/chat-view/word-diff.ts";

// Which words of a changed line differ from the line it replaced. A line written "-x" is removed, "+x" added, " x" kept.

const linesOf = (...written: string[]): WordDiffLine[] =>
  written.map((line) => ({
    op: line.startsWith("-") ? "remove" : line.startsWith("+") ? "add" : "context",
    text: line.slice(1),
  }));

const same = (text: string): Segment => ({ text, changed: false });
const changed = (text: string): Segment => ({ text, changed: true });

describe("the changed words of a removed line and the added line after it", () => {
  it("are only the digit when [3] becomes [4]", () => {
    assert.deepEqual(changedWords(linesOf("-count = [3]", "+count = [4]")), [
      [same("count = ["), changed("3"), same("]")],
      [same("count = ["), changed("4"), same("]")],
    ]);
  });

  it("are the whole line when every word changed", () => {
    assert.deepEqual(changedWords(linesOf("-alpha beta", "+gamma delta")), [
      [changed("alpha beta")],
      [changed("gamma delta")],
    ]);
  });

  it("join neighbouring changed words with the space between them into one mark", () => {
    assert.deepEqual(changedWords(linesOf("-a b c", "+x y c")), [
      [changed("a b"), same(" c")],
      [changed("x y"), same(" c")],
    ]);
  });

  it("are none when the lines are the same", () => {
    assert.deepEqual(changedWords(linesOf("-same line", "+same line")), [[same("same line")], [same("same line")]]);
  });
});

describe("a line with no partner", () => {
  it("pairs one removed line with the first of two added lines and leaves the second whole", () => {
    assert.deepEqual(changedWords(linesOf("-x = [3]", "+x = [4]", "+y = 5")), [
      [same("x = ["), changed("3"), same("]")],
      [same("x = ["), changed("4"), same("]")],
      [same("y = 5")],
    ]);
  });

  it("leaves a removed line with no added line after it unmarked", () => {
    assert.deepEqual(changedWords(linesOf("-gone", " kept")), [[same("gone")], [same("kept")]]);
  });

  it("does not pair a removed line with an added line that a kept line separates from it", () => {
    assert.deepEqual(changedWords(linesOf("-old value", " kept", "+new value")), [
      [same("old value")],
      [same("kept")],
      [same("new value")],
    ]);
  });
});

describe("empty lines", () => {
  it("pair with each other, so the lines after them still pair in order", () => {
    assert.deepEqual(changedWords(linesOf("-", "-count = [3]", "+", "+count = [4]")), [
      [],
      [same("count = ["), changed("3"), same("]")],
      [],
      [same("count = ["), changed("4"), same("]")],
    ]);
  });
});

describe("a pair too long to compare word by word", () => {
  // "a," is two tokens, so a hundred of them are 200.
  const commas = (count: number): string => "a,".repeat(count);

  it("is still marked at 200 tokens against 200", () => {
    const [before, after] = changedWords(linesOf(`-${commas(100)}`, `+${commas(99)}b,`));
    assert.ok(before?.some((segment) => segment.changed));
    assert.deepEqual(
      after?.filter((segment) => segment.changed),
      [changed("b")],
    );
  });

  it("is left unmarked at 200 tokens against 201", () => {
    const before = commas(100);
    const after = `${commas(99)}b,c`;
    assert.deepEqual(changedWords(linesOf(`-${before}`, `+${after}`)), [[same(before)], [same(after)]]);
  });

  it("is left unmarked when the lines are that long in characters, even as one word each", () => {
    const before = "x".repeat(1001);
    const after = "y".repeat(1001);
    assert.deepEqual(changedWords(linesOf(`-${before}`, `+${after}`)), [[same(before)], [same(after)]]);
  });
});

describe("every line's segments", () => {
  it("join back into the line, whatever changed", () => {
    const written = [
      "-  let a = f(x, y);",
      "-\tb",
      "+  const a = g(x,  y);",
      "+\tb  ",
      " é ü",
      "-a.b.c",
      "+a.d.c",
      "+",
    ];
    const lines = linesOf(...written);
    const joined = changedWords(lines).map((segments) => segments.map((segment) => segment.text).join(""));
    assert.deepEqual(
      joined,
      lines.map((line) => line.text),
    );
  });
});
