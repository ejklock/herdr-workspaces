import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  RowsCache,
  Sequence,
  allTargetsOf,
  clickOf,
  countsOf,
  fileTargetOf,
  matchTargetOf,
  planOf,
  replaceQueryOf,
  requestOf,
  rowsOf,
  segmentsOf,
  summaryOf,
  toggled,
  type PanelRow,
  type ReplacePreview,
  type SearchInputs,
} from "../../src/search/panel.ts";
import { DEFAULT_SEARCH_OPTIONS } from "../../src/search/rg-args.ts";
import type { SearchOutcome } from "../../src/search/run.ts";
import type { LineMatch, Range } from "../../src/search/rg-parser.ts";

const blank: SearchInputs = {
  pattern: "hello",
  matchCase: false,
  wholeWord: false,
  regex: false,
  include: "",
  exclude: "",
};

const range = (line: number, startColumn: number, endLine = line, endColumn = startColumn + 5): Range => ({
  startLine: line,
  startColumn,
  endLine,
  endColumn,
});
const hit = (path: string, line: number, text: string, from = 0, to = 5): LineMatch => ({
  path,
  ranges: [{ source: range(line, from, line, to), preview: range(0, from, 0, to), text: text.slice(from, to) }],
  previewText: text,
});
const results = (files: { path: string; matches: LineMatch[] }[], truncated = false): SearchOutcome => ({
  kind: "results",
  files,
  truncated,
});

describe("the query a panel hands to the search", () => {
  it("carries the pattern and the three toggles", () => {
    const request = requestOf({ ...blank, matchCase: true, wholeWord: true, regex: true });
    assert.deepEqual(request?.query, { pattern: "hello", isCaseSensitive: true, isWordMatch: true, isRegExp: true });
  });

  it("leaves every toggle off by default", () => {
    assert.deepEqual(requestOf(blank)?.query, {
      pattern: "hello",
      isCaseSensitive: false,
      isWordMatch: false,
      isRegExp: false,
    });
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
    {
      path: "/w/src/a.ts",
      matches: [hit("/w/src/a.ts", 2, "const hello = 1", 6, 11), hit("/w/src/a.ts", 9, "hello hello", 0, 5)],
    },
    { path: "/w/b.md", matches: [hit("/w/b.md", 0, "# hello")] },
  ]);

  it("gives one file row, then its match rows, per file", () => {
    const rows = rowsOf(outcome, "/w", new Set());
    assert.deepEqual(
      rows.map((r) => r.kind),
      ["file", "match", "match", "file", "match"],
    );
    assert.deepEqual(rows[0], { kind: "file", key: rows[0]?.key, path: "src/a.ts", count: 2, collapsed: false });
    assert.deepEqual(rows[3], { kind: "file", key: rows[3]?.key, path: "b.md", count: 1, collapsed: false });
  });

  it("numbers a match's line from 1 and carries its preview and highlight", () => {
    const rows = rowsOf(outcome, "/w", new Set());
    assert.deepEqual(rows[1], {
      kind: "match",
      key: rows[1]?.key,
      line: 3,
      text: "const hello = 1",
      marks: [{ start: 6, end: 11 }],
    });
    assert.equal(rows[4]?.kind === "match" && rows[4].line, 1);
  });

  it("counts every submatch of a file in its row", () => {
    const twice: LineMatch = {
      path: "/w/a",
      ranges: [
        { source: range(0, 0), preview: range(0, 0), text: "hello" },
        { source: range(0, 6), preview: range(0, 6), text: "hello" },
      ],
      previewText: "hello hello",
    };
    const rows = rowsOf(results([{ path: "/w/a", matches: [twice] }]), "/w", new Set());
    assert.equal(rows[0]?.kind === "file" && rows[0].count, 2);
    assert.deepEqual(rows[1]?.kind === "match" && rows[1].marks, [
      { start: 0, end: 5 },
      { start: 6, end: 11 },
    ]);
  });

  it("hides a collapsed file's match rows and keeps its count", () => {
    const rows = rowsOf(outcome, "/w", new Set(["src/a.ts"]));
    assert.deepEqual(
      rows.map((r) => r.kind),
      ["file", "file", "match"],
    );
    assert.deepEqual(rows[0], { kind: "file", key: rows[0]?.key, path: "src/a.ts", count: 2, collapsed: true });
  });

  it("gives unique keys, the same ones again on a re-render", () => {
    const keys = rowsOf(outcome, "/w", new Set()).map((r) => r.key);
    assert.equal(new Set(keys).size, keys.length);
    assert.deepEqual(
      rowsOf(outcome, "/w", new Set()).map((r) => r.key),
      keys,
    );
  });

  it("keeps a match row's key when a file above it collapses", () => {
    const open = rowsOf(outcome, "/w", new Set()).find((r) => r.kind === "match" && r.line === 1)?.key;
    const folded = rowsOf(outcome, "/w", new Set(["src/a.ts"])).find((r) => r.kind === "match" && r.line === 1)?.key;
    assert.equal(folded, open);
  });

  it("gives no rows for no results, an error, a missing rg or no outcome", () => {
    for (const none of [results([]), { kind: "no-rg" } as const, { kind: "error", message: "x" } as const, undefined]) {
      assert.deepEqual(rowsOf(none, "/w", new Set()), []);
    }
  });

  it("shows the first line of a multiline match with the highlight cut to it", () => {
    const spanning: LineMatch = {
      path: "/w/a",
      ranges: [{ source: range(3, 4, 5, 2), preview: range(0, 4, 2, 2), text: "x\n  y\n}" }],
      previewText: "let x = {\n  y\n}",
    };
    const row = rowsOf(results([{ path: "/w/a", matches: [spanning] }]), "/w", new Set())[1];
    assert.deepEqual(row, { kind: "match", key: row?.key, line: 4, text: "let x = {", marks: [{ start: 4, end: 9 }] });
  });

  it("leaves out the highlight of a range that starts on a later line of a multiline preview", () => {
    const spanning: LineMatch = {
      path: "/w/a",
      ranges: [
        { source: range(3, 4, 5, 2), preview: range(0, 4, 2, 2), text: "x\n  y\n}" },
        { source: range(6, 1, 6, 4), preview: range(1, 1, 1, 4), text: "bar" },
      ],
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
  const multiline: LineMatch = {
    path: "/w/src/a.ts",
    ranges: [{ source: range(3, 4, 5, 2), preview: range(0, 4, 2, 2), text: "x\ny\nz" }],
    previewText: "x\ny\nz",
  };
  const outcome = results([{ path: "/w/src/a.ts", matches: [hit("/w/src/a.ts", 2, "const hello", 6, 11), multiline] }]);
  const rows = rowsOf(outcome, "/w", new Set());
  const place = { root: "/w", on: "box" };

  it("opens a match at its first range, with the folder, the folder-relative path and the machine", () => {
    assert.deepEqual(clickOf(outcome, rows[1]!.key, place), {
      kind: "show",
      target: { kind: "at", root: "/w", path: "src/a.ts", on: "box", line: 2, column: 6, endLine: 2, endColumn: 11 },
    });
  });

  it("keeps the end line of a match that spans lines", () => {
    assert.deepEqual(clickOf(outcome, rows[2]!.key, place), {
      kind: "show",
      target: { kind: "at", root: "/w", path: "src/a.ts", on: "box", line: 3, column: 4, endLine: 5, endColumn: 2 },
    });
  });

  it("toggles a file row and opens nothing", () => {
    assert.deepEqual(clickOf(outcome, rows[0]!.key, place), { kind: "toggle", path: "src/a.ts" });
  });

  it("gives nothing for a key no row has", () => {
    assert.equal(clickOf(outcome, "nope", place), undefined);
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
  const odd = ['/w/my dir/it\'s "q" $(touch x).txt', "/w/文書/😀.md", "/w/-flag/-a.txt"];
  const preview = "a 'b' \"c\" $(d) `e` 文書 😀";
  const outcome = results(odd.map((path) => ({ path, matches: [hit(path, 0, preview)] })));
  const rows = rowsOf(outcome, "/w", new Set());

  it("renders each path relative to the folder and each preview as it came", () => {
    assert.deepEqual(
      rows.filter((r) => r.kind === "file").map((r) => r.kind === "file" && r.path),
      ['my dir/it\'s "q" $(touch x).txt', "文書/😀.md", "-flag/-a.txt"],
    );
    assert.ok(rows.filter((r) => r.kind === "match").every((r) => r.kind === "match" && r.text === preview));
  });

  it("targets each file by the path the diff pane reads", () => {
    const targets = rows
      .filter((r) => r.kind === "match")
      .map((r) => clickOf(outcome, r.key, { root: "/w", on: null }));
    assert.deepEqual(
      targets.map((t) => t?.kind === "show" && t.target.path),
      ['my dir/it\'s "q" $(touch x).txt', "文書/😀.md", "-flag/-a.txt"],
    );
  });
});

describe("the pieces of a preview line", () => {
  it("cuts the text at the highlighted spans, in order", () => {
    assert.deepEqual(
      segmentsOf("a hello b hello", [
        { start: 2, end: 7 },
        { start: 10, end: 15 },
      ]),
      [
        { text: "a ", hit: false },
        { text: "hello", hit: true },
        { text: " b ", hit: false },
        { text: "hello", hit: true },
      ],
    );
  });

  it("gives the whole text as one piece when nothing is highlighted", () => {
    assert.deepEqual(segmentsOf("plain", []), [{ text: "plain", hit: false }]);
    assert.deepEqual(segmentsOf("", []), []);
  });

  it("clamps a span that runs past the text and skips an empty one", () => {
    assert.deepEqual(
      segmentsOf("abc", [
        { start: 1, end: 99 },
        { start: 2, end: 2 },
      ]),
      [
        { text: "a", hit: false },
        { text: "bc", hit: true },
      ],
    );
  });

  it("orders spans given out of order and does not repeat text where they overlap", () => {
    assert.deepEqual(
      segmentsOf("abcdef", [
        { start: 3, end: 6 },
        { start: 0, end: 4 },
      ]),
      [
        { text: "abcd", hit: true },
        { text: "ef", hit: true },
      ],
    );
  });

  it("keeps a surrogate pair whole when a span covers it", () => {
    assert.deepEqual(segmentsOf("a😀b", [{ start: 1, end: 3 }]), [
      { text: "a", hit: false },
      { text: "😀", hit: true },
      { text: "b", hit: false },
    ]);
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
    assert.equal(
      summaryOf(results([{ path: "/w/a", matches: [hit("/w/a", 0, "hello"), hit("/w/a", 1, "hello")] }])),
      "2 results in 1 file",
    );
  });

  it("says when nothing matched", () => {
    assert.equal(summaryOf(results([])), "No results found");
  });

  it("says the results are truncated beside the count", () => {
    assert.equal(
      summaryOf(results([{ path: "/w/a", matches: [hit("/w/a", 0, "hello")] }], true)),
      "1 result in 1 file. Results are truncated",
    );
  });

  it("says ripgrep is not installed", () => {
    assert.equal(summaryOf({ kind: "no-rg" }), "ripgrep (rg) is not installed on this machine");
  });

  it("shows rg's message for an error", () => {
    assert.equal(
      summaryOf({ kind: "error", message: "Regex parse error: unclosed group" }),
      "Regex parse error: unclosed group",
    );
  });

  it("says it is still searching, with the count so far, while rg runs", () => {
    const running = (files: { path: string; matches: LineMatch[] }[]): SearchOutcome => ({
      kind: "results",
      files,
      truncated: false,
      running: true,
    });
    assert.equal(summaryOf(running([])), "Searching…");
    assert.equal(
      summaryOf(running([{ path: "/w/a", matches: [hit("/w/a", 0, "hello")] }])),
      "Searching… 1 result in 1 file",
    );
    const two = (path: string) => ({ path, matches: [hit(path, 0, "hello"), hit(path, 1, "hello")] });
    assert.equal(summaryOf(running([two("/w/a"), two("/w/b")])), "Searching… 4 results in 2 files");
  });

  it("gives the plain count once the search is no longer running", () => {
    const ended: SearchOutcome = {
      kind: "results",
      files: [{ path: "/w/a", matches: [hit("/w/a", 0, "hello")] }],
      truncated: false,
      running: false,
    };
    assert.equal(summaryOf(ended), "1 result in 1 file");
    assert.equal(summaryOf({ kind: "results", files: [], truncated: false, running: false }), "No results found");
  });
});

describe("the rows kept between renders", () => {
  const empty: ReadonlySet<string> = new Set();
  const a = (line: number): LineMatch => hit("/w/a.ts", line, `a line ${line}`);
  const b = (line: number): LineMatch => hit("/w/b.ts", line, `b line ${line}`);

  /** A search's growing results: appends go to the last file or to a new one, the files array grows in place, and each change gives a new outcome. */
  function growing() {
    const files: { path: string; matches: LineMatch[] }[] = [];
    const outcome = (running = true): SearchOutcome => ({ kind: "results", files, truncated: false, running });
    return {
      files,
      outcome,
      addTo(path: string, matches: LineMatch[]): SearchOutcome {
        const file =
          files.find((f) => f.path === path) ?? (files.push({ path, matches: [] }), files[files.length - 1]!);
        file.matches.push(...matches);
        return outcome();
      },
    };
  }

  const created = (before: readonly PanelRow[], after: readonly PanelRow[]): number =>
    after.filter((row) => !before.includes(row)).length;

  it("gives the same rows, not a rebuilt copy, for a render with nothing changed", () => {
    const search = growing();
    const outcome = search.addTo("/w/a.ts", [a(1), a(2)]);
    const cache = new RowsCache();
    const first = cache.rows(outcome, "/w", empty);
    assert.equal(first.length, 3);
    assert.equal(cache.rows(outcome, "/w", empty), first);
    assert.equal(cache.rows(outcome, "/w", empty), first);
  });

  it("keeps the rows when a poll brought no new match", () => {
    const search = growing();
    const cache = new RowsCache();
    const first = cache.rows(search.addTo("/w/a.ts", [a(1)]), "/w", empty);
    assert.equal(cache.rows(search.outcome(false), "/w", empty), first);
  });

  it("rebuilds once when a file is folded and again unfolded, giving the rows rowsOf gives", () => {
    const search = growing();
    search.addTo("/w/a.ts", [a(1), a(2)]);
    const outcome = search.addTo("/w/b.ts", [b(1)]);
    const cache = new RowsCache();
    const open = cache.rows(outcome, "/w", empty);
    const folded = toggled(empty, "a.ts");
    const closed = cache.rows(outcome, "/w", folded);
    assert.notEqual(closed, open);
    assert.deepEqual(
      closed.map((row) => row.kind),
      ["file", "file", "match"],
    );
    assert.deepEqual(closed, rowsOf(outcome, "/w", folded));
    assert.equal(cache.rows(outcome, "/w", folded), closed);
    const reopened = cache.rows(outcome, "/w", toggled(folded, "a.ts"));
    assert.deepEqual(reopened, open);
  });

  it("makes only the rows of k new matches, and the file's row, when they land in the last file", () => {
    const search = growing();
    const cache = new RowsCache();
    search.addTo("/w/a.ts", [a(1), a(2)]);
    const before = cache.rows(search.addTo("/w/b.ts", [b(1)]), "/w", empty);
    const after = cache.rows(search.addTo("/w/b.ts", [b(2), b(3), b(4)]), "/w", empty);
    assert.equal(after.length, before.length + 3);
    assert.equal(created(before, after), 3 + 1);
    assert.deepEqual(after.slice(0, 3), before.slice(0, 3));
    assert.ok(after.slice(0, 3).every((row, index) => row === before[index]));
    const fileRow = after[3];
    assert.equal(fileRow?.kind === "file" && fileRow.count, 4);
    assert.deepEqual(after, rowsOf(search.outcome(), "/w", empty));
  });

  it("makes only the rows of a new file and its matches when they land in a file after the last", () => {
    const search = growing();
    const cache = new RowsCache();
    const before = cache.rows(search.addTo("/w/a.ts", [a(1), a(2)]), "/w", empty);
    const after = cache.rows(search.addTo("/w/b.ts", [b(1), b(2)]), "/w", empty);
    assert.equal(created(before, after), 1 + 2);
    assert.ok(before.every((row, index) => row === after[index]));
    assert.deepEqual(after, rowsOf(search.outcome(), "/w", empty));
  });

  it("counts a folded file's new matches without showing them", () => {
    const search = growing();
    const cache = new RowsCache();
    const folded = toggled(empty, "a.ts");
    cache.rows(search.addTo("/w/a.ts", [a(1)]), "/w", folded);
    const rows = cache.rows(search.addTo("/w/a.ts", [a(2), a(3)]), "/w", folded);
    assert.deepEqual(
      rows.map((row) => row.kind),
      ["file"],
    );
    assert.equal(rows[0]?.kind === "file" && rows[0].count, 3);
  });

  it("starts over for a new search and for an outcome that is not results", () => {
    const first = growing();
    const cache = new RowsCache();
    cache.rows(first.addTo("/w/a.ts", [a(1), a(2)]), "/w", empty);
    const second = growing();
    const rows = cache.rows(second.addTo("/w/b.ts", [b(1)]), "/w", empty);
    assert.deepEqual(
      rows.map((row) => row.kind),
      ["file", "match"],
    );
    assert.deepEqual(rows, rowsOf(second.outcome(), "/w", empty));
    assert.deepEqual(cache.rows({ kind: "error", message: "no" }, "/w", empty), []);
    assert.deepEqual(cache.rows(undefined, "/w", empty), []);
    assert.equal(cache.click(rows[1]!.key, { root: "/w", on: null }), undefined);
  });

  it("resolves a key to its match without reading the results again, also for matches that came in later polls and for a folded file", () => {
    let reads = 0;
    const files = new Proxy<{ path: string; matches: LineMatch[] }[]>([], {
      get: (target, key, receiver) => {
        reads += 1;
        return Reflect.get(target, key, receiver);
      },
    });
    const outcome = (): SearchOutcome => ({ kind: "results", files, truncated: false, running: true });
    const cache = new RowsCache();
    files.push({ path: "/w/a.ts", matches: [a(1)] });
    const first = cache.rows(outcome(), "/w", empty);
    files[0]?.matches.push(a(7));
    files.push({ path: "/w/b.ts", matches: [b(3)] });
    const rows = cache.rows(outcome(), "/w", empty);
    const place = { root: "/w", on: "box" };
    reads = 0;
    assert.deepEqual(cache.click(first[1]!.key, place), {
      kind: "show",
      target: { kind: "at", root: "/w", path: "a.ts", on: "box", line: 1, column: 0, endLine: 1, endColumn: 5 },
    });
    assert.deepEqual(cache.click(rows[2]!.key, place), {
      kind: "show",
      target: { kind: "at", root: "/w", path: "a.ts", on: "box", line: 7, column: 0, endLine: 7, endColumn: 5 },
    });
    assert.deepEqual(cache.click(rows[4]!.key, place), {
      kind: "show",
      target: { kind: "at", root: "/w", path: "b.ts", on: "box", line: 3, column: 0, endLine: 3, endColumn: 5 },
    });
    assert.deepEqual(cache.click(rows[0]!.key, place), { kind: "toggle", path: "a.ts" });
    assert.equal(cache.click("nope", place), undefined);
    assert.equal(reads, 0);
    const folded = cache.rows(outcome(), "/w", toggled(empty, "a.ts"));
    assert.equal(folded.length, 3);
    assert.deepEqual(cache.click(rows[2]!.key, place), {
      kind: "show",
      target: { kind: "at", root: "/w", path: "a.ts", on: "box", line: 7, column: 0, endLine: 7, endColumn: 5 },
    });
  });

  it("keeps a match row's key as more matches come in", () => {
    const search = growing();
    const cache = new RowsCache();
    const first = cache.rows(search.addTo("/w/a.ts", [a(1)]), "/w", empty);
    const later = cache.rows(search.addTo("/w/a.ts", [a(2)]), "/w", empty);
    assert.equal(later[1]?.key, first[1]?.key);
    assert.notEqual(later[2]?.key, first[1]?.key);
  });
});

describe("which reply of a stopped search is kept", () => {
  it("drops the polls of a search once a stop has taken the next number", () => {
    const runs = new Sequence();
    const searching = runs.begin();
    assert.equal(runs.accepts(searching), true);
    runs.begin();
    assert.equal(runs.accepts(searching), false);
  });
});

describe("replace preview clicks and target extraction", () => {
  const pair0 = { source: range(1, 0, 1, 3), preview: range(0, 0, 0, 3), text: "foo" };
  const pair1 = { source: range(1, 5, 1, 8), preview: range(0, 5, 0, 8), text: "FOO" };
  const pair2 = { source: range(4, 2, 4, 5), preview: range(0, 20, 0, 23), text: "Foo" };
  const fileA: LineMatch[] = [
    { path: "/w/src/a.ts", ranges: [pair0, pair1], previewText: "foo  FOO" },
    { path: "/w/src/a.ts", ranges: [pair2], previewText: "⟪ 10 characters skipped ⟫Foo" },
  ];
  const pairB = { source: range(0, 0, 0, 3), preview: range(0, 0, 0, 3), text: "foo" };
  const fileB: LineMatch[] = [{ path: "/w/b.ts", ranges: [pairB], previewText: "foo" }];
  const outcome = results([
    { path: "/w/src/a.ts", matches: fileA },
    { path: "/w/b.ts", matches: fileB },
  ]);
  const preview: ReplacePreview = {
    query: replaceQueryOf({ ...blank, pattern: "foo", matchCase: false, wholeWord: true, regex: false }),
    replace: "bar",
    preserveCase: true,
  };
  const place = { root: "/w", on: "box" };

  it("opens a ReplaceTarget with all file ranges, exact texts and focused match index when in replace mode", () => {
    const rows = rowsOf(outcome, "/w", new Set());
    const clickSecondLine = clickOf(outcome, rows[2]!.key, place, preview);
    assert.deepEqual(clickSecondLine, {
      kind: "show",
      target: {
        kind: "replace",
        root: "/w",
        path: "src/a.ts",
        on: "box",
        query: preview.query,
        replace: "bar",
        preserveCase: true,
        matches: [pair0.source, pair1.source, pair2.source],
        texts: ["foo", "FOO", "Foo"],
        focus: 2,
      },
    });
    const clickFirstLine = clickOf(outcome, rows[1]!.key, place, preview);
    assert.equal(
      clickFirstLine?.kind === "show" && clickFirstLine.target.kind === "replace" && clickFirstLine.target.focus,
      0,
    );
  });

  it("keeps find-mode clicks returning AtTarget and file-row clicks toggling collapse in replace mode", () => {
    const rows = rowsOf(outcome, "/w", new Set());
    assert.deepEqual(clickOf(outcome, rows[2]!.key, place), {
      kind: "show",
      target: { kind: "at", root: "/w", path: "src/a.ts", on: "box", line: 4, column: 2, endLine: 4, endColumn: 5 },
    });
    assert.deepEqual(clickOf(outcome, rows[0]!.key, place, preview), { kind: "toggle", path: "src/a.ts" });
  });

  it("extracts match, file and all-files replace targets and occurrence/file counts", () => {
    const cache = new RowsCache();
    const rows = cache.rows(outcome, "/w", new Set(["src/a.ts"]));
    const fileRowKey = rows[0]!.key;
    const unfolded = rowsOf(outcome, "/w", new Set());
    const firstMatchKey = unfolded[1]!.key;
    const secondMatchKey = unfolded[2]!.key;

    assert.equal(cache.rowKind(fileRowKey), "file");
    assert.equal(cache.rowKind(firstMatchKey), "match");
    assert.equal(cache.rowKind("missing"), undefined);

    assert.deepEqual(matchTargetOf(outcome, "/w", firstMatchKey), {
      fullPath: "/w/src/a.ts",
      path: "src/a.ts",
      ranges: [pair0, pair1],
    });
    assert.deepEqual(matchTargetOf(outcome, "/w", secondMatchKey), {
      fullPath: "/w/src/a.ts",
      path: "src/a.ts",
      ranges: [pair2],
    });
    assert.equal(matchTargetOf(outcome, "/w", fileRowKey), undefined);

    assert.deepEqual(fileTargetOf(outcome, "/w", fileRowKey), {
      fullPath: "/w/src/a.ts",
      path: "src/a.ts",
      ranges: [pair0, pair1, pair2],
    });
    assert.deepEqual(fileTargetOf(outcome, "/w", secondMatchKey), {
      fullPath: "/w/src/a.ts",
      path: "src/a.ts",
      ranges: [pair0, pair1, pair2],
    });

    assert.deepEqual(allTargetsOf(outcome, "/w"), [
      { fullPath: "/w/src/a.ts", path: "src/a.ts", ranges: [pair0, pair1, pair2] },
      { fullPath: "/w/b.ts", path: "b.ts", ranges: [pairB] },
    ]);
    assert.deepEqual(countsOf(outcome), { occurrences: 4, files: 2 });
    assert.deepEqual(cache.totals(), { occurrences: 4, files: 2 });
    assert.deepEqual(countsOf(undefined), { occurrences: 0, files: 0 });
  });

  it("normalizes trailing slashes on target.root for replace and find clicks while preserving root", () => {
    const slashedPlace = { root: "/w///", on: "box" };
    const slashedRows = rowsOf(outcome, slashedPlace.root, new Set());
    const replaceClick = clickOf(outcome, slashedRows[1]!.key, slashedPlace, preview);
    assert.equal(
      replaceClick?.kind === "show" && replaceClick.target.kind === "replace" && replaceClick.target.root,
      "/w",
    );
    const findClick = clickOf(outcome, slashedRows[1]!.key, slashedPlace);
    assert.equal(findClick?.kind === "show" && findClick.target.kind === "at" && findClick.target.root, "/w");

    const rootOutcome = results([{ path: "/top.ts", matches: [hit("/top.ts", 0, "foo", 0, 3)] }]);
    const rootRows = rowsOf(rootOutcome, "/", new Set());
    const rootClick = clickOf(rootOutcome, rootRows[1]!.key, { root: "/", on: null }, preview);
    assert.equal(rootClick?.kind === "show" && rootClick.target.kind === "replace" && rootClick.target.root, "/");
  });
});
