import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { RgParser, parseRgOutput } from "../../src/search/rg-parser.ts";
import type { LineMatch, RangePair } from "../../src/search/rg-parser.ts";

const ROOT = "/foo/bar";
const PREVIEW = { charsPerLine: 1000 };
const encoder = new TextEncoder();
const base64 = (bytes: number[]): string => Buffer.from(bytes).toString("base64");

type Sub = { start: number; end: number; match?: object };
type Field = { text: string } | { bytes: string };

/** One rg `--json` match line, the way rg prints it; a submatch with no `match` gets the text between its offsets. */
function rgMatch(path: string | Field, lines: string | Field, lineNumber: number, subs: Sub[]): string {
  const asField = (value: string | Field): Field => (typeof value === "string" ? { text: value } : value);
  const bytes = encoder.encode(typeof lines === "string" ? lines : "");
  return (
    JSON.stringify({
      type: "match",
      data: {
        path: asField(path),
        lines: asField(lines),
        line_number: lineNumber,
        absolute_offset: 0,
        submatches: subs.map((sub) => ({
          start: sub.start,
          end: sub.end,
          match: sub.match ?? { text: new TextDecoder().decode(bytes.slice(sub.start, sub.end)) },
        })),
      },
    }) + "\n"
  );
}

/** The byte offsets of the first `needle` in `text`, as rg reports them. */
function bytesOf(text: string, needle: string): Sub {
  const at = text.indexOf(needle);
  return {
    start: encoder.encode(text.slice(0, at)).length,
    end: encoder.encode(text.slice(0, at + needle.length)).length,
  };
}

const range = (startLine: number, startColumn: number, endLine: number, endColumn: number) => ({
  startLine,
  startColumn,
  endLine,
  endColumn,
});
const pair = (source: RangePair["source"], preview: RangePair["preview"], text = ""): RangePair => ({
  source,
  preview,
  text,
});
const only = (output: string, max = 1000, preview = PREVIEW): LineMatch[] =>
  parseRgOutput(output, ROOT, max, preview).matches;

describe("ripgrep output parser", () => {
  it("reads one match line into a path joined to the root, a 0-based line and the submatch columns", () => {
    const result = parseRgOutput(rgMatch("./app/file1.js", "foobar", 4, [{ start: 3, end: 6 }]), ROOT, 1000, PREVIEW);
    assert.deepEqual(result, {
      matches: [
        {
          path: "/foo/bar/app/file1.js",
          ranges: [pair(range(3, 3, 3, 6), range(0, 3, 0, 6), "bar")],
          previewText: "foobar",
        },
      ],
      truncated: false,
    });
  });

  it("joins a path without ./ and a root that ends in a slash", () => {
    assert.equal(only(rgMatch("file1.js", "x", 1, [{ start: 0, end: 1 }]))[0]?.path, "/foo/bar/file1.js");
    assert.equal(
      parseRgOutput(rgMatch("./a.js", "x", 1, [{ start: 0, end: 1 }]), "/foo/bar/", 1000, PREVIEW).matches[0]?.path,
      "/foo/bar/a.js",
    );
  });

  it("keeps the order of several results across files", () => {
    const output =
      rgMatch("./a.js", "foobar", 4, [{ start: 3, end: 6 }]) + rgMatch("./b/c.js", "foobar", 9, [{ start: 0, end: 3 }]);
    assert.deepEqual(
      only(output).map((match) => [match.path, match.ranges[0]?.source.startLine]),
      [
        ["/foo/bar/a.js", 3],
        ["/foo/bar/b/c.js", 8],
      ],
    );
  });

  it("gives the columns a JS string index gives for ASCII, accented Latin, CJK and an emoji before the match", () => {
    for (const text of ["abc foo", "ação foo", "中文字 foo", "😀 foo", "a😀ação中 foo 😀 foo"]) {
      const [match] = only(rgMatch("./f.txt", text + "\n", 1, [bytesOf(text, "foo")]));
      const column = text.indexOf("foo");
      assert.deepEqual(match?.ranges[0]?.source, range(0, column, 0, column + 3), text);
      assert.deepEqual(match?.ranges[0]?.preview, range(0, column, 0, column + 3), text);
      assert.equal(match?.previewText, text, text);
    }
  });

  it("gives one range per submatch on a line, each from its own end", () => {
    const text = "foobarbazquux";
    const [match] = only(
      rgMatch("./f", text, 4, [
        { start: 0, end: 4 },
        { start: 6, end: 10 },
      ]),
    );
    assert.deepEqual(match?.ranges, [
      pair(range(3, 0, 3, 4), range(0, 0, 0, 4), "foob"),
      pair(range(3, 6, 3, 10), range(0, 6, 0, 10), "bazq"),
    ]);
  });

  it("decodes a match given as bytes, with the columns of the text around invalid UTF-8", () => {
    const line = [0x78, 0xff, 0x62, 0x61, 0x72]; // x, an invalid byte, bar
    const match = only(
      rgMatch("./f", { bytes: base64(line) }, 2, [{ start: 2, end: 5, match: { bytes: base64([0x62, 0x61, 0x72]) } }]),
    )[0];
    assert.equal(match?.previewText, "x�bar");
    assert.deepEqual(match?.ranges[0]?.source, range(1, 2, 1, 5));
  });

  it("decodes a path given as bytes", () => {
    const path = { bytes: base64([...encoder.encode("./na"), 0xc3, 0xaf, ...encoder.encode("ve.txt")]) };
    assert.equal(only(rgMatch(path, "x", 1, [{ start: 0, end: 1 }]))[0]?.path, "/foo/bar/naïve.txt");
  });

  it("gives a multiline match its start and end lines and keeps the whole text as the preview", () => {
    const text = "foo\nbar\nbaz\nquux";
    const [match] = only(
      rgMatch("./f", text, 4, [
        { start: 0, end: 5 },
        { start: 8, end: 13 },
      ]),
    );
    assert.deepEqual(match?.ranges, [
      pair(range(3, 0, 4, 1), range(0, 0, 1, 1), "foo\nb"),
      pair(range(5, 0, 6, 1), range(2, 0, 3, 1), "baz\nq"),
    ]);
    assert.equal(match?.previewText, text);
  });

  it("keeps a line that matched with no submatch as a one-character range, and an empty one as an empty range", () => {
    const [first, second] = only(rgMatch("./f", "foobar", 4, []) + rgMatch("./f", "", 5, []));
    assert.deepEqual(first?.ranges, [pair(range(3, 0, 3, 1), range(0, 0, 0, 1), "f")]);
    assert.deepEqual(second?.ranges, [pair(range(4, 0, 4, 0), range(0, 0, 0, 0), "")]);
  });

  it("ignores begin, end, summary and context lines", () => {
    const output =
      [
        JSON.stringify({ type: "begin", data: { path: { text: "./a" } } }),
        rgMatch("./a", "foo", 1, [{ start: 0, end: 3 }]).trim(),
        JSON.stringify({
          type: "context",
          data: { path: { text: "./a" }, lines: { text: "ctx\n" }, line_number: 2, submatches: [] },
        }),
        JSON.stringify({ type: "end", data: { path: { text: "./a" } } }),
        JSON.stringify({ type: "summary", data: { stats: {} } }),
      ].join("\n") + "\n";
    const result = parseRgOutput(output, ROOT, 1000, PREVIEW);
    assert.equal(result.matches.length, 1);
    assert.equal(result.truncated, false);
  });

  it("drops a final partial line and marks the result truncated", () => {
    const whole = rgMatch("./a", "foo", 1, [{ start: 0, end: 3 }]);
    const cut = rgMatch("./b", "foo", 1, [{ start: 0, end: 3 }]).slice(0, 40);
    const result = parseRgOutput(whole + cut, ROOT, 1000, PREVIEW);
    assert.deepEqual(
      result.matches.map((match) => match.path),
      ["/foo/bar/a"],
    );
    assert.equal(result.truncated, true);
  });

  it("is not truncated when the output ends on a line break", () => {
    assert.equal(parseRgOutput(rgMatch("./a", "foo", 1, [{ start: 0, end: 3 }]), ROOT, 1000, PREVIEW).truncated, false);
    assert.deepEqual(parseRgOutput("", ROOT, 1000, PREVIEW), { matches: [], truncated: false });
  });

  it("throws on a complete line that is not JSON", () => {
    assert.throws(() => parseRgOutput("not json\n", ROOT, 1000, PREVIEW), /malformed line from rg: not json/);
  });

  it("stops counting at the limit, keeps the line that reached it and marks the result truncated", () => {
    const line = (n: number): string => rgMatch("./f", "foo", n, [{ start: 0, end: 3 }]);
    const result = parseRgOutput(line(1) + line(2) + line(3), ROOT, 2, PREVIEW);
    assert.deepEqual(
      result.matches.map((match) => match.ranges[0]?.source.startLine),
      [0, 1],
    );
    assert.equal(result.truncated, true);
    assert.equal(parseRgOutput(line(1), ROOT, 2, PREVIEW).truncated, false);
  });

  it("counts each submatch toward the limit and keeps only the submatches up to it", () => {
    const text = "aaaa";
    const subs = [0, 1, 2, 3].map((start) => ({ start, end: start + 1 }));
    const result = parseRgOutput(rgMatch("./f", text, 1, subs) + rgMatch("./f", text, 2, subs), ROOT, 3, PREVIEW);
    assert.deepEqual(
      result.matches.map((match) => match.ranges.length),
      [3],
    );
    assert.equal(result.truncated, true);
  });

  it("shortens a long line to a fifth of charsPerLine before the match and charsPerLine after, shifting the preview range", () => {
    const text = "a".repeat(100) + "foo" + "b".repeat(100);
    const [match] = only(rgMatch("./f", text, 1, [{ start: 100, end: 103 }]), 1000, { charsPerLine: 10 });
    const elision = "⟪ 98 characters skipped ⟫";
    assert.equal(match?.previewText, elision + "aafoo" + "b".repeat(7));
    assert.deepEqual(match?.ranges[0]?.source, range(0, 100, 0, 103));
    assert.deepEqual(match?.ranges[0]?.preview, range(0, elision.length + 2, 0, elision.length + 5));
  });

  it("keeps a line whose match is near the start whole up to charsPerLine after the match", () => {
    const text = "a".repeat(20) + "foo" + "b".repeat(100);
    const [match] = only(rgMatch("./f", text, 1, [{ start: 20, end: 23 }]), 1000, { charsPerLine: 10 });
    assert.equal(match?.previewText, text.slice(0, 30));
    assert.deepEqual(match?.ranges[0]?.preview, range(0, 20, 0, 23));
  });

  it("keeps each submatch's exact LF-normalized text on every RangePair", () => {
    const single = only(rgMatch("./f", "const foo = 1", 1, [bytesOf("const foo = 1", "foo")]))[0];
    assert.equal(single?.ranges[0]?.text, "foo");

    const multi = only(
      rgMatch("./f", "alpha beta gamma", 1, [
        bytesOf("alpha beta gamma", "alpha"),
        bytesOf("alpha beta gamma", "gamma"),
      ]),
    )[0];
    assert.deepEqual(
      multi?.ranges.map((r) => r.text),
      ["alpha", "gamma"],
    );

    const crlfText = "first\r\nsecond\r\nthird";
    const crlfMatch = only(rgMatch("./f", crlfText, 1, [{ start: 0, end: crlfText.indexOf("\r\nthird") }]))[0];
    assert.equal(crlfMatch?.ranges[0]?.text, "first\nsecond");

    const longMatch = "m".repeat(30);
    const longLine = "a".repeat(100) + longMatch + "b".repeat(50);
    const elided = only(rgMatch("./f", longLine, 1, [{ start: 100, end: 130 }]), 1000, { charsPerLine: 10 })[0];
    assert.ok(elided?.previewText.includes("skipped"));
    assert.equal(elided?.ranges[0]?.text, longMatch);
  });
});

/**
 * Reads `output` the way polling does: a window of `size` bytes from the offset consumed so far, decoded as text; a
 * window with no complete line is widened by `size` for the next read, and the offset only grows by what was consumed.
 */
function readInWindows(
  output: string,
  size: number,
  max = 1000,
): { matches: LineMatch[]; offset: number; truncated: boolean } {
  const bytes = encoder.encode(output);
  const parser = new RgParser(ROOT, max, PREVIEW);
  const matches: LineMatch[] = [];
  let offset = 0,
    window = size;
  while (offset < bytes.length) {
    const { matches: found, consumed } = parser.feed(new TextDecoder().decode(bytes.slice(offset, offset + window)));
    matches.push(...found);
    if (consumed > 0) {
      offset += consumed;
      window = size;
    } else if (offset + window >= bytes.length) break;
    else window += size;
  }
  return { matches, offset, truncated: parser.truncated };
}

describe("ripgrep output parser, fed in chunks", () => {
  const lines = ["abc foo", "ação foo", "中文字 foo", "😀 foo 😀", "a😀ação中 foo"];
  const output =
    lines.map((text, index) => rgMatch(`./f${index}.txt`, text + "\n", index + 1, [bytesOf(text, "foo")])).join("") +
    rgMatch("./raw.bin", { bytes: base64([0x78, 0xff, 0x62, 0x61, 0x72]) }, 2, [
      { start: 2, end: 5, match: { bytes: base64([0x62, 0x61, 0x72]) } },
    ]);
  const whole = parseRgOutput(output, ROOT, 1000, PREVIEW);

  it("gives the matches, columns and previews of the whole output for every window size, cutting inside multibyte characters and JSON lines", () => {
    const total = encoder.encode(output).length;
    assert.equal(whole.matches.length, lines.length + 1);
    for (let size = 1; size <= total + 1; size++) {
      const read = readInWindows(output, size);
      assert.deepEqual(read.matches, whole.matches, `window of ${size} bytes`);
      assert.equal(read.offset, total, `window of ${size} bytes`);
    }
  });

  it("consumes the UTF-8 length of the complete lines and leaves a partial line for the next read", () => {
    const first = rgMatch("./a", "ação\n", 1, [{ start: 0, end: 1 }]);
    const second = rgMatch("./b", "中文\n", 2, [{ start: 0, end: 3 }]);
    const parser = new RgParser(ROOT, 1000, PREVIEW);
    const read = parser.feed(first + second.slice(0, 30));
    assert.equal(read.consumed, encoder.encode(first).length);
    assert.equal(read.matches.length, 1);
    assert.deepEqual(parser.feed(""), { matches: [], consumed: 0 });
    assert.equal(parser.feed(second).consumed, encoder.encode(second).length);
  });

  it("consumes a blank line and a line that is not a match without a result", () => {
    const parser = new RgParser(ROOT, 1000, PREVIEW);
    const text = "\n" + JSON.stringify({ type: "begin", data: { path: { text: "./a" } } }) + "\n";
    assert.deepEqual(parser.feed(text), { matches: [], consumed: encoder.encode(text).length });
  });

  it("throws on a complete line that is not JSON", () => {
    assert.throws(() => new RgParser(ROOT, 1000, PREVIEW).feed("not json\n"), /malformed line from rg: not json/);
  });

  it("stops at the limit across chunks, keeps the line that reached it and adds nothing later", () => {
    const line = (n: number): string => rgMatch("./f", "foo", n, [{ start: 0, end: 3 }]);
    const parser = new RgParser(ROOT, 2, PREVIEW);
    assert.equal(parser.feed(line(1)).matches.length, 1);
    assert.equal(parser.truncated, false);
    const reached = parser.feed(line(2) + line(3));
    assert.deepEqual(
      reached.matches.map((match) => match.ranges[0]?.source.startLine),
      [1],
    );
    assert.equal(reached.consumed, encoder.encode(line(2)).length);
    assert.equal(parser.truncated, true);
    assert.deepEqual(parser.feed(line(4)), { matches: [], consumed: 0 });
    assert.equal(parser.truncated, true);
    for (const size of [1, 7, 40])
      assert.equal(readInWindows(line(1) + line(2) + line(3), size, 2).matches.length, 2, `window of ${size} bytes`);
  });
});
