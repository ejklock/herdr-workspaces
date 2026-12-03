import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Sequence, clickOf, planOf, requestOf, rowsOf, segmentsOf, summaryOf, toggled, type SearchInputs } from "../../src/search/panel.ts";
import { DEFAULT_SEARCH_OPTIONS } from "../../src/search/rg-args.ts";
import type { SearchOutcome } from "../../src/search/run.ts";
import type { LineMatch, Range } from "../../src/search/rg-parser.ts";

const blank: SearchInputs = { pattern: "hello", matchCase: false, wholeWord: false, regex: false, include: "", exclude: "" };

const range = (line: number, startColumn: number, endLine = line, endColumn = startColumn + 5): Range => ({ startLine: line, startColumn, endLine, endColumn });
const hit = (path: string, line: number, text: string, from = 0, to = 5): LineMatch => ({
  path,
  ranges: [{ source: range(line, from, line, to), preview: range(0, from, 0, to) }],
  previewText: text,
});
const results = (files: { path: string; matches: LineMatch[] }[], truncated = false): SearchOutcome => ({ kind: "results", files, truncated });

describe("the query a panel hands to the search", () => {
  it("carries the pattern and the three toggles", () => {
    const request = requestOf({ ...blank, matchCase: true, wholeWord: true, regex: true });
    assert.deepEqual(request?.query, { pattern: "hello", isCaseSensitive: true, isWordMatch: true, isRegExp: true });
  });

  it("leaves every toggle off by default", () => {
    assert.deepEqual(requestOf(blank)?.query, { pattern: "hello", isCaseSensitive: false, isWordMatch: false, isRegExp: false });
  });

  it("splits the include and exclude globs on commas, trims them and drops empty entries", () => {
    const request = requestOf({ ...blank, include: " src/**, ,*.ts ,", exclude: "dist , ,**/*.map" });
    assert.deepEqual(request?.options.includes, ["src/**", "*.ts"]);
    assert.deepEqual(request?.options.excludes.slice(-2), ["dist", "**/*.map"]);
  });

  it("keeps the default excludes beside the typed ones and the other default options", () => {
    const request = requestOf({ ...blank, exclude: "dist" });
    assert.deepEqual(request?.options.excludes, [...DEFAULT_SEARCH_OPTIONS.excludes, "dist"]);
    assert.deepEqual(request?.options.useIgnoreFiles, DEFAULT_SEARCH_OPTIONS.useIgnoreFiles);
    assert.equal(requestOf(blank)?.options.includes.length, 0);
  });

  it("separates globs at every comma", () => {
    assert.deepEqual(requestOf({ ...blank, include: "a,b" })?.options.includes, ["a", "b"]);
  });

  it("runs nothing for an empty or whitespace-only pattern", () => {
    assert.equal(requestOf({ ...blank, pattern: "" }), undefined);
    assert.equal(requestOf({ ...blank, pattern: " \t " }), undefined);
  });

  it("keeps the spaces of a pattern that has other characters", () => {
    assert.equal(requestOf({ ...blank, pattern: " a b " })?.query.pattern, " a b ");
  });
});

describe("what the panel does with its fields and the focused space's folder", () => {
  it("runs the request when there is a folder", () => {
    assert.deepEqual(planOf(blank, "/w"), { kind: "run", request: requestOf(blank) });
  });

  it("clears when the pattern is empty, whatever the folder", () => {
    assert.deepEqual(planOf({ ...blank, pattern: " " }, "/w"), { kind: "clear" });
    assert.deepEqual(planOf({ ...blank, pattern: "" }, undefined), { kind: "clear" });
  });

  it("reports no folder for a typed query in a space without one, and runs it once a space has a folder", () => {
    assert.deepEqual(planOf(blank, undefined), { kind: "no-folder" });
    assert.equal(planOf(blank, "/other")?.kind, "run");
  });

  it("says no folder in the summary", () => {
    assert.equal(summaryOf({ kind: "no-folder" }), "No folder");
    assert.deepEqual(rowsOf({ kind: "no-folder" }, "", new Set()), []);
  });
});

describe("which reply of a search is kept", () => {
  it("numbers each run one above the last", () => {
    const sequence = new Sequence();
    assert.deepEqual([sequence.begin(), sequence.begin(), sequence.begin()], [1, 2, 3]);
  });

  it("keeps the reply of the latest run", () => {
    const sequence = new Sequence();
    sequence.begin();
    const latest = sequence.begin();
    assert.equal(sequence.accepts(latest), true);
  });

  it("drops a reply older than the latest run", () => {
    const sequence = new Sequence();
    const first = sequence.begin();
    sequence.begin();
    assert.equal(sequence.accepts(first), false);
  });

  it("drops a reply that equals a number once a newer run has begun", () => {
    const sequence = new Sequence();
    sequence.begin();
    const second = sequence.begin();
    sequence.begin();
    assert.equal(sequence.accepts(second), false);
  });

  it("drops the reply of a run once a later begin, such as the one that clears an emptied field, has taken a number", () => {
    const sequence = new Sequence();
    const running = sequence.begin();
    sequence.begin();
    assert.equal(sequence.accepts(running), false);
  });
});

describe("the rows of a search outcome", () => {
  const outcome = results([
    { path: "/w/src/a.ts", matches: [hit("/w/src/a.ts", 2, "const hello = 1", 6, 11), hit("/w/src/a.ts", 9, "hello hello", 0, 5)] },
    { path: "/w/b.md", matches: [hit("/w/b.md", 0, "# hello")] },
  ]);

  it("gives one file row, then its match rows, per file", () => {
    const rows = rowsOf(outcome, "/w", new Set());
    assert.deepEqual(rows.map(r => r.kind), ["file", "match", "match", "file", "match"]);
    assert.deepEqual(rows[0], { kind: "file", key: rows[0]?.key, path: "src/a.ts", count: 2, collapsed: false });
    assert.deepEqual(rows[3], { kind: "file", key: rows[3]?.key, path: "b.md", count: 1, collapsed: false });
  });

  it("numbers a match's line from 1 and carries its preview and highlight", () => {
    const rows = rowsOf(outcome, "/w", new Set());
    assert.deepEqual(rows[1], { kind: "match", key: rows[1]?.key, line: 3, text: "const hello = 1", marks: [{ start: 6, end: 11 }] });
    assert.equal(rows[4]?.kind === "match" && rows[4].line, 1);
  });

  it("counts every submatch of a file in its row", () => {
    const twice: LineMatch = { path: "/w/a", ranges: [{ source: range(0, 0), preview: range(0, 0) }, { source: range(0, 6), preview: range(0, 6) }], previewText: "hello hello" };
    const rows = rowsOf(results([{ path: "/w/a", matches: [twice] }]), "/w", new Set());
    assert.equal(rows[0]?.kind === "file" && rows[0].count, 2);
    assert.deepEqual(rows[1]?.kind === "match" && rows[1].marks, [{ start: 0, end: 5 }, { start: 6, end: 11 }]);
  });

  it("hides a collapsed file's match rows and keeps its count", () => {
    const rows = rowsOf(outcome, "/w", new Set(["src/a.ts"]));
    assert.deepEqual(rows.map(r => r.kind), ["file", "file", "match"]);
    assert.deepEqual(rows[0], { kind: "file", key: rows[0]?.key, path: "src/a.ts", count: 2, collapsed: true });
  });

  it("gives unique keys, the same ones again on a re-render", () => {
    const keys = rowsOf(outcome, "/w", new Set()).map(r => r.key);
    assert.equal(new Set(keys).size, keys.length);
    assert.deepEqual(rowsOf(outcome, "/w", new Set()).map(r => r.key), keys);
  });

  it("keeps a match row's key when a file above it collapses", () => {
    const open = rowsOf(outcome, "/w", new Set()).find(r => r.kind === "match" && r.line === 1)?.key;
    const folded = rowsOf(outcome, "/w", new Set(["src/a.ts"])).find(r => r.kind === "match" && r.line === 1)?.key;
    assert.equal(folded, open);
  });

  it("gives no rows for no results, an error, a missing rg or no outcome", () => {
    for (const none of [results([]), { kind: "no-rg" } as const, { kind: "error", message: "x" } as const, undefined]) {
      assert.deepEqual(rowsOf(none, "/w", new Set()), []);
    }
  });

  it("shows the first line of a multiline match with the highlight cut to it", () => {
    const spanning: LineMatch = { path: "/w/a", ranges: [{ source: range(3, 4, 5, 2), preview: range(0, 4, 2, 2) }], previewText: "let x = {\n  y\n}" };
    const row = rowsOf(results([{ path: "/w/a", matches: [spanning] }]), "/w", new Set())[1];
    assert.deepEqual(row, { kind: "match", key: row?.key, line: 4, text: "let x = {", marks: [{ start: 4, end: 9 }] });
  });

  it("leaves out the highlight of a range that starts on a later line of a multiline preview", () => {
    const spanning: LineMatch = {
      path: "/w/a",
      ranges: [{ source: range(3, 4, 5, 2), preview: range(0, 4, 2, 2) }, { source: range(6, 1, 6, 4), preview: range(1, 1, 1, 4) }],
      previewText: "let x = {\n  y\n}",
    };
    const row = rowsOf(results([{ path: "/w/a", matches: [spanning] }]), "/w", new Set())[1];
    assert.deepEqual(row?.kind === "match" && row.marks, [{ start: 4, end: 9 }]);
  });

  it("toggles a file in and out of the collapsed set without changing the set it was given", () => {
    const collapsed = new Set<string>();
    const folded = toggled(collapsed, "src/a.ts");
    assert.deepEqual([...folded], ["src/a.ts"]);
    assert.equal(collapsed.size, 0);
    assert.equal(toggled(folded, "src/a.ts").size, 0);
  });
});

describe("what a click on a row does", () => {
  const multiline: LineMatch = { path: "/w/src/a.ts", ranges: [{ source: range(3, 4, 5, 2), preview: range(0, 4, 2, 2) }], previewText: "x\ny\nz" };
  const outcome = results([{ path: "/w/src/a.ts", matches: [hit("/w/src/a.ts", 2, "const hello", 6, 11), multiline] }]);
  const rows = rowsOf(outcome, "/w", new Set());
  const place = { root: "/w", on: "box" };

  it("opens a match at its first range, with the folder, the folder-relative path and the machine", () => {
    assert.deepEqual(clickOf(outcome, rows[1]!.key, place), { kind: "show", target: { kind: "at", root: "/w", path: "src/a.ts", on: "box", line: 2, column: 6, endLine: 2, endColumn: 11 } });
  });

  it("keeps the end line of a match that spans lines", () => {
    assert.deepEqual(clickOf(outcome, rows[2]!.key, place), { kind: "show", target: { kind: "at", root: "/w", path: "src/a.ts", on: "box", line: 3, column: 4, endLine: 5, endColumn: 2 } });
  });

  it("toggles a file row and opens nothing", () => {
    assert.deepEqual(clickOf(outcome, rows[0]!.key, place), { kind: "toggle", path: "src/a.ts" });
  });

  it("gives nothing for a key no row has", () => {
    assert.equal(clickOf(outcome,"nope", place), undefined);
  });

  it("targets this machine when the space has none", () => {
    const click = clickOf(outcome, rows[1]!.key, { root: "/w", on: null });
    assert.equal(click?.kind === "show" && click.target.on, null);
  });

  it("reads a folder written with a trailing slash the same way", () => {
    const slashed = rowsOf(outcome, "/w/", new Set());
    assert.equal(slashed[0]?.kind === "file" && slashed[0].path, "src/a.ts");
  });
});

describe("hostile paths and previews", () => {
  const odd = ["/w/my dir/it's \"q\" $(touch x).txt", "/w/文書/😀.md", "/w/-flag/-a.txt"];
  const preview = "a 'b' \"c\" $(d) `e` 文書 😀";
  const outcome = results(odd.map(path => ({ path, matches: [hit(path, 0, preview)] })));
  const rows = rowsOf(outcome, "/w", new Set());

  it("renders each path relative to the folder and each preview as it came", () => {
    assert.deepEqual(rows.filter(r => r.kind === "file").map(r => r.kind === "file" && r.path), ["my dir/it's \"q\" $(touch x).txt", "文書/😀.md", "-flag/-a.txt"]);
    assert.ok(rows.filter(r => r.kind === "match").every(r => r.kind === "match" && r.text === preview));
  });

  it("targets each file by the path the diff pane reads", () => {
    const targets = rows.filter(r => r.kind === "match").map(r => clickOf(outcome, r.key, { root: "/w", on: null }));
    assert.deepEqual(targets.map(t => t?.kind === "show" && t.target.path), ["my dir/it's \"q\" $(touch x).txt", "文書/😀.md", "-flag/-a.txt"]);
  });
});

describe("the pieces of a preview line", () => {
  it("cuts the text at the highlighted spans, in order", () => {
    assert.deepEqual(segmentsOf("a hello b hello", [{ start: 2, end: 7 }, { start: 10, end: 15 }]), [
      { text: "a ", hit: false }, { text: "hello", hit: true }, { text: " b ", hit: false }, { text: "hello", hit: true },
    ]);
  });

  it("gives the whole text as one piece when nothing is highlighted", () => {
    assert.deepEqual(segmentsOf("plain", []), [{ text: "plain", hit: false }]);
    assert.deepEqual(segmentsOf("", []), []);
  });

  it("clamps a span that runs past the text and skips an empty one", () => {
    assert.deepEqual(segmentsOf("abc", [{ start: 1, end: 99 }, { start: 2, end: 2 }]), [{ text: "a", hit: false }, { text: "bc", hit: true }]);
  });

  it("orders spans given out of order and does not repeat text where they overlap", () => {
    assert.deepEqual(segmentsOf("abcdef", [{ start: 3, end: 6 }, { start: 0, end: 4 }]), [{ text: "abcd", hit: true }, { text: "ef", hit: true }]);
  });

  it("keeps a surrogate pair whole when a span covers it", () => {
    assert.deepEqual(segmentsOf("a😀b", [{ start: 1, end: 3 }]), [{ text: "a", hit: false }, { text: "😀", hit: true }, { text: "b", hit: false }]);
  });
});

describe("the summary line", () => {
  it("shows nothing for an empty field", () => {
    assert.equal(summaryOf(undefined), undefined);
  });

  it("counts results and files, singular and plural", () => {
    assert.equal(summaryOf(results([{ path: "/w/a", matches: [hit("/w/a", 0, "hello")] }])), "1 result in 1 file");
    const two = (path: string) => ({ path, matches: [hit(path, 0, "hello"), hit(path, 1, "hello")] });
    assert.equal(summaryOf(results([two("/w/a"), two("/w/b")])), "4 results in 2 files");
    assert.equal(summaryOf(results([{ path: "/w/a", matches: [hit("/w/a", 0, "hello"), hit("/w/a", 1, "hello")] }])), "2 results in 1 file");
  });

  it("says when nothing matched", () => {
    assert.equal(summaryOf(results([])), "No results found");
  });

  it("says the results are truncated beside the count", () => {
    assert.equal(summaryOf(results([{ path: "/w/a", matches: [hit("/w/a", 0, "hello")] }], true)), "1 result in 1 file. Results are truncated");
  });

  it("says ripgrep is not installed", () => {
    assert.equal(summaryOf({ kind: "no-rg" }), "ripgrep (rg) is not installed on this machine");
  });

  it("shows rg's message for an error", () => {
    assert.equal(summaryOf({ kind: "error", message: "Regex parse error: unclosed group" }), "Regex parse error: unclosed group");
  });
});
