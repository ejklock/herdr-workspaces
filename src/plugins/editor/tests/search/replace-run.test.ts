import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  REMOTE_UNSUPPORTED,
  replaceAllCounts,
  replaceConfirmPrompt,
  replaceFiles,
  replaceSummaryNote,
  unsavedPathsOf,
  type FileToReplace,
  type OpenPane,
  type ReplacePorts,
} from "../../src/search/replace-run.ts";
import { parseRgOutput } from "../../src/search/rg-parser.ts";
import type { SearchQuery } from "../../src/kernel/replace.ts";

const ROOT = "/w";
const PREVIEW = { charsPerLine: 1000 };
const encoder = new TextEncoder();

type FakeFs = {
  disk: Map<string, string | null>;
  reads: string[];
  writes: { path: string; text: string; expected: string | null }[];
  failRead: Map<string, Error>;
  failWrite: Map<string, Error>;
  ports: ReplacePorts;
};

function createFakeFs(initial: Record<string, string | null> = {}): FakeFs {
  const disk = new Map<string, string | null>(Object.entries(initial));
  const reads: string[] = [];
  const writes: { path: string; text: string; expected: string | null }[] = [];
  const failRead = new Map<string, Error>();
  const failWrite = new Map<string, Error>();
  const ports: ReplacePorts = {
    async readTextFile(path) {
      reads.push(path);
      const err = failRead.get(path);
      if (err) throw err;
      return disk.has(path) ? (disk.get(path) ?? null) : null;
    },
    async writeTextFile(path, text, expected) {
      writes.push({ path, text, expected });
      const err = failWrite.get(path);
      if (err) throw err;
      const current = disk.has(path) ? (disk.get(path) ?? null) : null;
      if (current !== expected) throw new Error("stale file on disk");
      disk.set(path, text);
      return null;
    },
  };
  return { disk, reads, writes, failRead, failWrite, ports };
}

/** Builds a `FileToReplace` from real line text and substring occurrences. */
function fileMatches(
  relativePath: string,
  text: string,
  needles: { line: number; col: number; match: string }[],
): FileToReplace {
  const lines = text.split("\n");
  const byLine = new Map<number, { line: number; col: number; match: string }[]>();
  for (const needle of needles) {
    const group = byLine.get(needle.line) ?? [];
    group.push(needle);
    byLine.set(needle.line, group);
  }
  const json =
    [...byLine.entries()]
      .map(([line, items]) => {
        const lineText = lines[line] ?? "";
        const submatches = items.map((item) => {
          const start = encoder.encode(lineText.slice(0, item.col)).length;
          const end = encoder.encode(lineText.slice(0, item.col + item.match.length)).length;
          return { start, end, match: { text: item.match } };
        });
        return JSON.stringify({
          type: "match",
          data: {
            path: { text: `./${relativePath}` },
            lines: { text: `${lineText}\n` },
            line_number: line + 1,
            absolute_offset: 0,
            submatches,
          },
        });
      })
      .join("\n") + "\n";
  const parsed = parseRgOutput(json, ROOT, 1000, PREVIEW);
  return {
    fullPath: `${ROOT}/${relativePath}`,
    path: relativePath,
    ranges: parsed.matches.flatMap((m) => m.ranges),
  };
}

/** A batch port that answers each path from `answers`, a path it does not list with itself. */
const batchOf =
  (answers: ReadonlyMap<string, string>, calls: (readonly string[])[] = []) =>
  async (paths: readonly string[]) => {
    calls.push(paths);
    return new Map(paths.map((p) => [p, answers.get(p) ?? p]));
  };

const regexQuery = (pattern: string, extra: Partial<SearchQuery> = {}): SearchQuery => ({
  pattern,
  isRegExp: true,
  isCaseSensitive: false,
  isWordMatch: false,
  ...extra,
});

const literalQuery = (pattern: string, extra: Partial<SearchQuery> = {}): SearchQuery => ({
  pattern,
  isRegExp: false,
  isCaseSensitive: false,
  isWordMatch: false,
  ...extra,
});

describe("replace confirmation prompt", () => {
  it("formats plural, singular and empty replace strings", () => {
    assert.equal(replaceConfirmPrompt(5, 2, "bar"), "Replace 5 occurrences across 2 files with 'bar'?");
    assert.equal(replaceConfirmPrompt(1, 1, "bar"), "Replace 1 occurrence across 1 file with 'bar'?");
    assert.equal(replaceConfirmPrompt(2, 1, "x"), "Replace 2 occurrences across 1 file with 'x'?");
    assert.equal(replaceConfirmPrompt(3, 1, ""), "Replace 3 occurrences across 1 file with ''?");
  });
});

describe("filtering unsaved open editor files", () => {
  it("keeps only entries whose pane id is an open editor pane on the target machine", () => {
    const unsaved = {
      p1: { path: "/w/open.ts", on: null },
      p2: { path: "/w/stale.ts", on: null },
      p3: { path: "/w/diff.ts", on: null },
      p4: { path: "/w/remote.ts", on: "box" },
      p5: { path: "/w/local-core.ts", on: "acme" },
    };
    const panes: OpenPane[] = [
      { pane: "p1", mod: "editor" },
      { pane: "p3", mod: "editor-diff" },
      { pane: "p4", mod: "editor" },
      { pane: "p5" },
    ];
    const local = new Set(["acme"]);
    const paths = unsavedPathsOf(unsaved, panes, null, local);
    assert.deepEqual([...paths].sort(), ["/w/local-core.ts", "/w/open.ts"]);
    assert.deepEqual([...unsavedPathsOf(unsaved, panes, "box", local)], ["/w/remote.ts"]);
    assert.deepEqual([...unsavedPathsOf("not-a-map", panes, null)], []);
  });

  it("normalizes redundant and trailing slashes in unsavedPathsOf and preserves root slash", () => {
    const unsaved = {
      p1: { path: "/dir//dirty.ts", on: null },
      p2: { path: "/dir/sub///nested.ts/", on: null },
      p3: { path: "///", on: null },
    };
    const panes: OpenPane[] = [
      { pane: "p1", mod: "editor" },
      { pane: "p2", mod: "editor" },
      { pane: "p3", mod: "editor" },
    ];
    assert.deepEqual([...unsavedPathsOf(unsaved, panes, null)].sort(), ["/", "/dir/dirty.ts", "/dir/sub/nested.ts"]);
  });
});

describe("replacing matches across files", () => {
  it("replaces one match row including multiple submatches on the same line", async () => {
    const fs = createFakeFs({ "/w/a.ts": "foo + foo\nfoo\n" });
    const firstRow = fileMatches("a.ts", "foo + foo\nfoo\n", [
      { line: 0, col: 0, match: "foo" },
      { line: 0, col: 6, match: "foo" },
    ]);
    const summary = await replaceFiles(fs.ports, {
      files: [firstRow],
      query: literalQuery("foo"),
      replace: "bar",
      preserveCase: false,
      on: null,
      unsaved: new Set(),
    });
    assert.deepEqual(summary, { kind: "done", occurrences: 2, files: 1, skippedUnsaved: [], failed: [] });
    assert.equal(fs.disk.get("/w/a.ts"), "bar + bar\nfoo\n");
    assert.deepEqual(fs.writes, [{ path: "/w/a.ts", text: "bar + bar\nfoo\n", expected: "foo + foo\nfoo\n" }]);
    assert.equal(replaceSummaryNote(summary), "Replaced 2 occurrences across 1 file");
  });

  it("replaces one file and multiple files with VS Code regex escapes, case ops, preserve case and CRLF preservation", async () => {
    const fileA = "hello foo_bar\r\nhello FOO_BAZ\r\n";
    const fileB = "id_one and id_two\n";
    const fs = createFakeFs({ "/w/a.txt": fileA, "/w/b.txt": fileB });

    const targetA = fileMatches("a.txt", fileA.replace(/\r\n/g, "\n"), [
      { line: 0, col: 6, match: "foo_bar" },
      { line: 1, col: 6, match: "FOO_BAZ" },
    ]);
    const summaryA = await replaceFiles(fs.ports, {
      files: [targetA],
      query: regexQuery("foo_(\\w+)", { isCaseSensitive: false }),
      replace: "qux_$1",
      preserveCase: true,
      on: null,
      unsaved: new Set(),
    });
    assert.deepEqual(summaryA, { kind: "done", occurrences: 2, files: 1, skippedUnsaved: [], failed: [] });
    assert.equal(fs.disk.get("/w/a.txt"), "hello qux_bar\r\nhello QUX_BAZ\r\n");

    const targetB = fileMatches("b.txt", fileB, [
      { line: 0, col: 0, match: "id_one" },
      { line: 0, col: 11, match: "id_two" },
    ]);
    const summaryB = await replaceFiles(fs.ports, {
      files: [targetB],
      query: regexQuery("id_(\\w+)"),
      replace: "$0->\\u$1\\n\\t\\U$1\\l$1\\L$1",
      preserveCase: false,
      on: null,
      unsaved: new Set(),
    });
    assert.deepEqual(summaryB, { kind: "done", occurrences: 2, files: 1, skippedUnsaved: [], failed: [] });
    assert.equal(fs.disk.get("/w/b.txt"), "id_one->One\n\tONEoneone and id_two->Two\n\tTWOtwotwo\n");
  });

  it("preserves CRLF line breaks when inserting \\n in a CRLF file and passes exact disk snapshot to writeTextFile", async () => {
    const crlf = "first foo\r\nsecond foo\r\n";
    const fs = createFakeFs({ "/w/win.txt": crlf });
    const target = fileMatches("win.txt", crlf.replace(/\r\n/g, "\n"), [
      { line: 0, col: 6, match: "foo" },
      { line: 1, col: 7, match: "foo" },
    ]);
    const summary = await replaceFiles(fs.ports, {
      files: [target],
      query: regexQuery("foo"),
      replace: "a\\nb",
      preserveCase: false,
      on: null,
      unsaved: new Set(),
    });
    assert.equal(summary.kind, "done");
    assert.equal(fs.disk.get("/w/win.txt"), "first a\r\nb\r\nsecond a\r\nb\r\n");
    assert.equal(fs.writes[0]?.expected, crlf);
  });

  it("resolves lookahead regex replacements using the line context", async () => {
    const text = "this is a bla text\n";
    const fs = createFakeFs({ "/w/look.txt": text });
    const target = fileMatches("look.txt", text, [{ line: 0, col: 0, match: "this" }]);
    await replaceFiles(fs.ports, {
      files: [target],
      query: regexQuery("(th)is(?=.*bla)"),
      replace: "$1e",
      preserveCase: false,
      on: null,
      unsaved: new Set(),
    });
    assert.equal(fs.disk.get("/w/look.txt"), "the is a bla text\n");
  });

  it("never reads or writes an unsaved open file, names it in the note, and replaces stale-pane entries", async () => {
    const fs = createFakeFs({
      "/w/dirty.ts": "hello dirty\n",
      "/w/stale.ts": "hello stale\n",
    });
    const unsaved = unsavedPathsOf(
      {
        "open-1": { path: "/w/dirty.ts", on: null },
        "closed-2": { path: "/w/stale.ts", on: null },
      },
      [{ pane: "open-1", mod: "editor" }],
      null,
    );
    const summary = await replaceFiles(fs.ports, {
      files: [
        fileMatches("dirty.ts", "hello dirty\n", [{ line: 0, col: 0, match: "hello" }]),
        fileMatches("stale.ts", "hello stale\n", [{ line: 0, col: 0, match: "hello" }]),
      ],
      query: literalQuery("hello"),
      replace: "hi",
      preserveCase: false,
      on: null,
      unsaved,
    });
    assert.deepEqual(summary, { kind: "done", occurrences: 1, files: 1, skippedUnsaved: ["dirty.ts"], failed: [] });
    assert.deepEqual(fs.reads, ["/w/stale.ts"]);
    assert.equal(fs.writes.length, 1);
    assert.equal(fs.disk.get("/w/dirty.ts"), "hello dirty\n");
    assert.equal(fs.disk.get("/w/stale.ts"), "hi stale\n");
    const note = replaceSummaryNote(summary);
    assert.match(note, /dirty\.ts/);
    assert.match(note, /Replaced 1 occurrence across 1 file/);
  });

  it("skips stale, unreadable, read-rejected, binary, and write-rejected files without aborting remaining files", async () => {
    const fs = createFakeFs({
      "/w/changed.ts": "changed since search\n",
      "/w/missing.ts": null,
      "/w/err.ts": "foo\n",
      "/w/bin.dat": "foo\0bar\n",
      "/w/reject.ts": "foo\n",
      "/w/good.ts": "foo\n",
    });
    fs.failRead.set("/w/err.ts", new Error("permission denied"));
    fs.failWrite.set("/w/reject.ts", new Error("disk locked"));
    const summary = await replaceFiles(fs.ports, {
      files: [
        fileMatches("changed.ts", "foo\n", [{ line: 0, col: 0, match: "foo" }]),
        fileMatches("missing.ts", "foo\n", [{ line: 0, col: 0, match: "foo" }]),
        fileMatches("err.ts", "foo\n", [{ line: 0, col: 0, match: "foo" }]),
        fileMatches("bin.dat", "foo\n", [{ line: 0, col: 0, match: "foo" }]),
        fileMatches("reject.ts", "foo\n", [{ line: 0, col: 0, match: "foo" }]),
        fileMatches("good.ts", "foo\n", [{ line: 0, col: 0, match: "foo" }]),
      ],
      query: literalQuery("foo"),
      replace: "bar",
      preserveCase: false,
      on: null,
      unsaved: new Set(),
    });
    assert.equal(summary.kind, "done");
    if (summary.kind !== "done") return;
    assert.equal(summary.occurrences, 1);
    assert.equal(summary.files, 1);
    assert.deepEqual(
      summary.failed.map((f) => f.path),
      ["changed.ts", "missing.ts", "err.ts", "bin.dat", "reject.ts"],
    );
    assert.equal(fs.disk.get("/w/changed.ts"), "changed since search\n");
    assert.equal(fs.disk.get("/w/bin.dat"), "foo\0bar\n");
    assert.equal(fs.disk.get("/w/good.ts"), "bar\n");
    const note = replaceSummaryNote(summary);
    assert.match(note, /changed\.ts/);
    assert.match(note, /missing\.ts/);
    assert.match(note, /err\.ts/);
    assert.match(note, /bin\.dat/);
    assert.match(note, /reject\.ts/);
  });

  it("keeps literal escapes unparsed when regex mode is off and returns an error for invalid JS regexes", async () => {
    const fs = createFakeFs({ "/w/lit.txt": "foo\n" });
    const litSummary = await replaceFiles(fs.ports, {
      files: [fileMatches("lit.txt", "foo\n", [{ line: 0, col: 0, match: "foo" }])],
      query: literalQuery("foo"),
      replace: "$1\\n\\t",
      preserveCase: false,
      on: null,
      unsaved: new Set(),
    });
    assert.equal(litSummary.kind, "done");
    assert.equal(fs.disk.get("/w/lit.txt"), "$1\\n\\t\n");

    const invalidSummary = await replaceFiles(fs.ports, {
      files: [fileMatches("lit.txt", "$1\\n\\t\n", [{ line: 0, col: 0, match: "$1" }])],
      query: regexQuery("("),
      replace: "x",
      preserveCase: false,
      on: null,
      unsaved: new Set(),
    });
    assert.equal(invalidSummary.kind, "error");
    assert.equal(fs.writes.length, 1);
  });

  it("refuses a remote space without reading or writing anything", async () => {
    const fs = createFakeFs({ "/w/a.ts": "foo\n" });
    const summary = await replaceFiles(fs.ports, {
      files: [fileMatches("a.ts", "foo\n", [{ line: 0, col: 0, match: "foo" }])],
      query: literalQuery("foo"),
      replace: "bar",
      preserveCase: false,
      on: "ssh-box",
      unsaved: new Set(),
    });
    assert.deepEqual(summary, { kind: "remote", message: REMOTE_UNSUPPORTED });
    assert.deepEqual(fs.reads, []);
    assert.deepEqual(fs.writes, []);
    assert.equal(replaceSummaryNote(summary), REMOTE_UNSUPPORTED);
  });

  it("allows a space on a local sh -c machine when listed in local", async () => {
    const fs = createFakeFs({ "/w/a.ts": "foo\n" });
    const summary = await replaceFiles(fs.ports, {
      files: [fileMatches("a.ts", "foo\n", [{ line: 0, col: 0, match: "foo" }])],
      query: literalQuery("foo"),
      replace: "bar",
      preserveCase: false,
      on: "acme",
      local: new Set(["acme"]),
      unsaved: new Set(),
    });
    assert.deepEqual(summary, { kind: "done", occurrences: 1, files: 1, skippedUnsaved: [], failed: [] });
    assert.equal(fs.disk.get("/w/a.ts"), "bar\n");
  });

  it("replaces across multiple valid files in a single call with combined counts", async () => {
    const first = "alpha one\nalpha two\n";
    const second = "ALPHA three\r\n";
    const third = "keep alpha\nand alpha again\n";
    const fs = createFakeFs({
      "/w/one.ts": first,
      "/w/two.ts": second,
      "/w/three.ts": third,
    });
    const summary = await replaceFiles(fs.ports, {
      files: [
        fileMatches("one.ts", first, [
          { line: 0, col: 0, match: "alpha" },
          { line: 1, col: 0, match: "alpha" },
        ]),
        fileMatches("two.ts", second.replace(/\r\n/g, "\n"), [{ line: 0, col: 0, match: "ALPHA" }]),
        fileMatches("three.ts", third, [
          { line: 0, col: 5, match: "alpha" },
          { line: 1, col: 4, match: "alpha" },
        ]),
      ],
      query: literalQuery("alpha"),
      replace: "beta",
      preserveCase: true,
      on: null,
      unsaved: new Set(),
    });
    assert.deepEqual(summary, { kind: "done", occurrences: 5, files: 3, skippedUnsaved: [], failed: [] });
    assert.equal(fs.disk.get("/w/one.ts"), "beta one\nbeta two\n");
    assert.equal(fs.disk.get("/w/two.ts"), "BETA three\r\n");
    assert.equal(fs.disk.get("/w/three.ts"), "keep beta\nand beta again\n");
    assert.deepEqual(
      fs.writes.map((w) => [w.path, w.expected]),
      [
        ["/w/one.ts", first],
        ["/w/two.ts", second],
        ["/w/three.ts", third],
      ],
    );
    assert.equal(replaceSummaryNote(summary), "Replaced 5 occurrences across 3 files");
  });

  it("skips unsaved files whose paths carry redundant or trailing slashes without reading or writing them", async () => {
    const fs = createFakeFs({
      "/dir/dirty.ts": "foo dirty\n",
      "/dir/sub/other.ts": "foo other\n",
      "/dir/clean.ts": "foo clean\n",
    });
    const dirtyMatch: FileToReplace = {
      fullPath: "/dir/dirty.ts",
      path: "dirty.ts",
      ranges: fileMatches("dirty.ts", "foo dirty\n", [{ line: 0, col: 0, match: "foo" }]).ranges,
    };
    const otherMatch: FileToReplace = {
      fullPath: "/dir/sub//other.ts/",
      path: "sub/other.ts",
      ranges: fileMatches("sub/other.ts", "foo other\n", [{ line: 0, col: 0, match: "foo" }]).ranges,
    };
    const cleanMatch: FileToReplace = {
      fullPath: "/dir/clean.ts",
      path: "clean.ts",
      ranges: fileMatches("clean.ts", "foo clean\n", [{ line: 0, col: 0, match: "foo" }]).ranges,
    };
    const summary = await replaceFiles(fs.ports, {
      files: [dirtyMatch, otherMatch, cleanMatch],
      query: literalQuery("foo"),
      replace: "bar",
      preserveCase: false,
      on: null,
      unsaved: new Set(["/dir//dirty.ts", "/dir/sub/other.ts"]),
    });
    assert.deepEqual(summary, {
      kind: "done",
      occurrences: 1,
      files: 1,
      skippedUnsaved: ["dirty.ts", "sub/other.ts"],
      failed: [],
    });
    assert.deepEqual(fs.reads, ["/dir/clean.ts"]);
    assert.deepEqual(
      fs.writes.map((w) => w.path),
      ["/dir/clean.ts"],
    );
    assert.equal(fs.disk.get("/dir/dirty.ts"), "foo dirty\n");
    assert.equal(fs.disk.get("/dir/sub/other.ts"), "foo other\n");
    assert.equal(fs.disk.get("/dir/clean.ts"), "bar clean\n");
    assert.match(replaceSummaryNote(summary), /dirty\.ts/);
    assert.match(replaceSummaryNote(summary), /sub\/other\.ts/);
  });

  it("reads and writes through the resolved target path when replacing a symlinked file", async () => {
    const fs = createFakeFs({
      "/dir/real.txt": "foo target\n",
      "/dir/link.txt": "symlink sentinel\n",
    });
    const links = new Map<string, string>([["/dir/link.txt", "/dir/real.txt"]]);
    const ports = {
      ...fs.ports,
      resolvePaths: batchOf(links),
    };
    const linkMatch: FileToReplace = {
      fullPath: "/dir/link.txt",
      path: "link.txt",
      ranges: fileMatches("link.txt", "foo target\n", [{ line: 0, col: 0, match: "foo" }]).ranges,
    };
    const summary = await replaceFiles(ports, {
      files: [linkMatch],
      query: literalQuery("foo"),
      replace: "bar",
      preserveCase: false,
      on: null,
      unsaved: new Set(),
    });
    assert.deepEqual(summary, { kind: "done", occurrences: 1, files: 1, skippedUnsaved: [], failed: [] });
    assert.deepEqual(fs.reads, ["/dir/real.txt"]);
    assert.deepEqual(fs.writes, [{ path: "/dir/real.txt", text: "bar target\n", expected: "foo target\n" }]);
    assert.equal(fs.disk.get("/dir/real.txt"), "bar target\n");
    assert.equal(fs.disk.get("/dir/link.txt"), "symlink sentinel\n");
  });

  it("skips a symlinked file without reading or writing when its resolved target or symlink path is unsaved", async () => {
    const links = new Map<string, string>([["/dir/link.txt", "/dir/real.txt"]]);
    const linkMatch: FileToReplace = {
      fullPath: "/dir/link.txt",
      path: "link.txt",
      ranges: fileMatches("link.txt", "foo target\n", [{ line: 0, col: 0, match: "foo" }]).ranges,
    };
    const realMatch: FileToReplace = {
      fullPath: "/dir/real.txt",
      path: "real.txt",
      ranges: fileMatches("real.txt", "foo target\n", [{ line: 0, col: 0, match: "foo" }]).ranges,
    };

    const fs1 = createFakeFs({ "/dir/real.txt": "foo target\n" });
    const summary1 = await replaceFiles(
      { ...fs1.ports, resolvePaths: batchOf(links) },
      {
        files: [linkMatch],
        query: literalQuery("foo"),
        replace: "bar",
        preserveCase: false,
        on: null,
        unsaved: new Set(["/dir/real.txt"]),
      },
    );
    assert.deepEqual(summary1, { kind: "done", occurrences: 0, files: 0, skippedUnsaved: ["link.txt"], failed: [] });
    assert.deepEqual(fs1.reads, []);
    assert.deepEqual(fs1.writes, []);
    assert.match(replaceSummaryNote(summary1), /link\.txt/);

    const fs2 = createFakeFs({ "/dir/real.txt": "foo target\n" });
    const summary2 = await replaceFiles(
      { ...fs2.ports, resolvePaths: batchOf(links) },
      {
        files: [realMatch],
        query: literalQuery("foo"),
        replace: "bar",
        preserveCase: false,
        on: null,
        unsaved: new Set(["/dir/link.txt"]),
      },
    );
    assert.deepEqual(summary2, { kind: "done", occurrences: 0, files: 0, skippedUnsaved: ["real.txt"], failed: [] });
    assert.deepEqual(fs2.reads, []);
    assert.deepEqual(fs2.writes, []);
    assert.match(replaceSummaryNote(summary2), /real\.txt/);
  });

  it("falls back to the normalized path if resolvePath rejects without aborting remaining files", async () => {
    const fs = createFakeFs({ "/w/good.ts": "foo\n", "/w/broken.ts": null });
    const ports = {
      ...fs.ports,
      resolvePaths: async () => {
        throw new Error("ENOENT");
      },
    };
    const summary = await replaceFiles(ports, {
      files: [
        fileMatches("broken.ts", "foo\n", [{ line: 0, col: 0, match: "foo" }]),
        fileMatches("good.ts", "foo\n", [{ line: 0, col: 0, match: "foo" }]),
      ],
      query: literalQuery("foo"),
      replace: "bar",
      preserveCase: false,
      on: null,
      unsaved: new Set(),
    });
    assert.deepEqual(summary, {
      kind: "done",
      occurrences: 1,
      files: 1,
      skippedUnsaved: [],
      failed: [{ path: "broken.ts", reason: "unreadable or missing" }],
    });
    assert.equal(fs.disk.get("/w/good.ts"), "bar\n");
  });

  describe("a symlink and its target listed together", () => {
    const links = new Map<string, string>([["/dir/link.txt", "/dir/real.txt"]]);
    const rowOf = (name: string): FileToReplace => ({
      fullPath: `/dir/${name}`,
      path: name,
      ranges: fileMatches(name, "foo target\n", [{ line: 0, col: 0, match: "foo" }]).ranges,
    });
    const run = (fs: FakeFs, names: string[], unsaved: string[] = []) =>
      replaceFiles(
        { ...fs.ports, resolvePaths: batchOf(links) },
        {
          files: names.map(rowOf),
          query: literalQuery("foo"),
          replace: "bar",
          preserveCase: false,
          on: null,
          unsaved: new Set(unsaved),
        },
      );

    it("writes the real file once when the target is listed before its symlink", async () => {
      const fs = createFakeFs({ "/dir/real.txt": "foo target\n" });
      const summary = await run(fs, ["real.txt", "link.txt"]);
      assert.deepEqual(summary, { kind: "done", occurrences: 1, files: 1, skippedUnsaved: [], failed: [] });
      assert.equal(fs.writes.length, 1);
      assert.equal(fs.disk.get("/dir/real.txt"), "bar target\n");
    });

    it("writes the real file once when the symlink is listed before its target", async () => {
      const fs = createFakeFs({ "/dir/real.txt": "foo target\n" });
      const summary = await run(fs, ["link.txt", "real.txt"]);
      assert.deepEqual(summary, { kind: "done", occurrences: 1, files: 1, skippedUnsaved: [], failed: [] });
      assert.equal(fs.writes.length, 1);
    });

    it("writes two distinct files that resolve to distinct targets", async () => {
      const fs = createFakeFs({ "/dir/real.txt": "foo target\n", "/dir/other.txt": "foo target\n" });
      const summary = await run(fs, ["real.txt", "other.txt"]);
      assert.deepEqual(summary, { kind: "done", occurrences: 2, files: 2, skippedUnsaved: [], failed: [] });
      assert.equal(fs.writes.length, 2);
    });

    it("skips both rows and names them when the real file is unsaved", async () => {
      const fs = createFakeFs({ "/dir/real.txt": "foo target\n" });
      const summary = await run(fs, ["real.txt", "link.txt"], ["/dir/real.txt"]);
      assert.deepEqual(summary, {
        kind: "done",
        occurrences: 0,
        files: 0,
        skippedUnsaved: ["real.txt", "link.txt"],
        failed: [],
      });
      assert.deepEqual(fs.writes, []);
      assert.match(replaceSummaryNote(summary), /real\.txt/);
    });

    it("reports a failed write once and does not report the duplicate row", async () => {
      const fs = createFakeFs({ "/dir/real.txt": "foo target\n" });
      fs.failWrite.set("/dir/real.txt", new Error("disk full"));
      const summary = await run(fs, ["real.txt", "link.txt"]);
      assert.deepEqual(summary, {
        kind: "done",
        occurrences: 0,
        files: 0,
        skippedUnsaved: [],
        failed: [{ path: "real.txt", reason: "disk full" }],
      });
      assert.equal(fs.writes.length, 1);
    });
  });

  describe("counts for Replace All", () => {
    const links = new Map<string, string>([["/dir/link.txt", "/dir/real.txt"]]);
    const resolver = batchOf(links);
    const totals = async (ports: Parameters<typeof replaceAllCounts>[0], rows: FileToReplace[]) => {
      const { occurrences, files } = await replaceAllCounts(ports, rows);
      return { occurrences, files };
    };
    const rowWith = (name: string, count: number): FileToReplace => ({
      fullPath: `/dir/${name}`,
      path: name,
      ranges: fileMatches(
        name,
        "foo ".repeat(count) + "\n",
        Array.from({ length: count }, (_, i) => ({ line: 0, col: i * 4, match: "foo" })),
      ).ranges,
    });

    it("counts a symlink and its target once when the target is listed first", async () => {
      const rows = [rowWith("real.txt", 2), rowWith("link.txt", 2)];
      assert.deepEqual(await totals({ resolvePaths: resolver }, rows), { occurrences: 2, files: 1 });
    });

    it("counts a symlink and its target once when the symlink is listed first", async () => {
      const rows = [rowWith("link.txt", 2), rowWith("real.txt", 2)];
      assert.deepEqual(await totals({ resolvePaths: resolver }, rows), { occurrences: 2, files: 1 });
    });

    it("sums two distinct files", async () => {
      const rows = [rowWith("a.txt", 3), rowWith("b.txt", 1)];
      assert.deepEqual(await totals({ resolvePaths: resolver }, rows), { occurrences: 4, files: 2 });
    });

    it("does not count a row with no ranges", async () => {
      const rows = [rowWith("a.txt", 0), rowWith("b.txt", 1)];
      assert.deepEqual(await totals({ resolvePaths: resolver }, rows), { occurrences: 1, files: 1 });
    });

    it("counts listed rows as distinct paths without a resolver", async () => {
      const rows = [rowWith("real.txt", 2), rowWith("link.txt", 2), rowWith("real.txt", 1)];
      assert.deepEqual(await totals({}, rows), { occurrences: 4, files: 2 });
    });

    it("counts a row under its raw path when the batch port leaves it out or answers nothing for it", async () => {
      const rows = [rowWith("real.txt", 1), rowWith("link.txt", 1), rowWith("other.txt", 1), rowWith("empty.txt", 1)];
      const resolvePaths = async () =>
        new Map([
          ["/dir/link.txt", "/dir/real.txt"],
          ["/dir/other.txt", ""],
          ["/dir/real.txt", "/dir/real.txt"],
        ]);
      const counts = await replaceAllCounts({ resolvePaths }, rows);
      assert.deepEqual([counts.occurrences, counts.files], [3, 3]);
    });

    it("counts and writes by raw path when the batch port throws", async () => {
      const rows = [rowWith("real.txt", 1), rowWith("link.txt", 1)];
      const resolvePaths = async () => {
        throw new Error("no shell");
      };
      const counts = await replaceAllCounts({ resolvePaths }, rows);
      assert.deepEqual([counts.occurrences, counts.files], [2, 2]);
      const fs = createFakeFs({ "/dir/real.txt": "foo \n", "/dir/link.txt": "foo \n" });
      const summary = await replaceFiles(
        { ...fs.ports, resolvePaths },
        { files: rows, query: literalQuery("foo"), replace: "bar", preserveCase: false, on: null, unsaved: new Set() },
      );
      assert.equal(summary.kind === "done" && summary.files, 2);
      assert.deepEqual(fs.writes.map((w) => w.path).sort(), ["/dir/link.txt", "/dir/real.txt"]);
    });

    it("resolves paths in one batch for a count over three rows, with the normalized paths", async () => {
      const calls: (readonly string[])[] = [];
      const rows = [rowWith("a.txt", 1), { ...rowWith("b.txt", 1), fullPath: "/dir//b.txt/" }, rowWith("link.txt", 1)];
      await replaceAllCounts({ resolvePaths: batchOf(links, calls) }, rows);
      assert.deepEqual(calls, [["/dir/a.txt", "/dir/b.txt", "/dir/link.txt"]]);
    });

    it("resolves paths in one batch for a run, and in none when given the count's map", async () => {
      const rows = [rowWith("link.txt", 2), rowWith("real.txt", 2), rowWith("a.txt", 3)];
      const counted: (readonly string[])[] = [];
      const counts = await replaceAllCounts({ resolvePaths: batchOf(links, counted) }, rows);
      assert.equal(counted.length, 1);
      const fs = createFakeFs({ "/dir/real.txt": "foo foo \n", "/dir/a.txt": "foo foo foo \n" });
      const calls: (readonly string[])[] = [];
      const input = {
        files: rows,
        query: literalQuery("foo"),
        replace: "bar",
        preserveCase: false,
        on: null,
        unsaved: new Set<string>(),
      };
      const summary = await replaceFiles(
        { ...fs.ports, resolvePaths: batchOf(links, calls) },
        { ...input, targets: counts.targets },
      );
      assert.deepEqual(calls, []);
      assert.deepEqual(summary, { kind: "done", occurrences: 5, files: 2, skippedUnsaved: [], failed: [] });
      assert.deepEqual(
        fs.writes.map((w) => w.path),
        ["/dir/real.txt", "/dir/a.txt"],
      );
      const again = createFakeFs({ "/dir/real.txt": "foo foo \n", "/dir/a.txt": "foo foo foo \n" });
      await replaceFiles({ ...again.ports, resolvePaths: batchOf(links, calls) }, input);
      assert.equal(calls.length, 1);
    });

    describe("a run reuses only the paths the count resolved", () => {
      const input = (
        files: FileToReplace[],
        extra: Partial<Parameters<typeof replaceFiles>[1]> = {},
      ): Parameters<typeof replaceFiles>[1] => ({
        files,
        query: literalQuery("foo"),
        replace: "bar",
        preserveCase: false,
        on: null,
        unsaved: new Set<string>(),
        ...extra,
      });

      it("reuses only the paths the count resolved: a count with no port hands the run nothing to trust", async () => {
        const rows = [rowWith("link.txt", 1)];
        const counts = await replaceAllCounts({}, rows);
        assert.equal(counts.targets.size, 0);
        const fs = createFakeFs({ "/dir/real.txt": "foo \n", "/dir/link.txt": "foo \n" });
        const summary = await replaceFiles(
          { ...fs.ports, resolvePaths: resolver },
          input(rows, {
            on: "m1",
            local: new Set(["m1"]),
            unsaved: new Set(["/dir/real.txt"]),
            targets: counts.targets,
          }),
        );
        assert.deepEqual(summary, { kind: "done", occurrences: 0, files: 0, skippedUnsaved: ["link.txt"], failed: [] });
        assert.deepEqual(fs.writes, []);
      });

      it("reuses only the paths the count resolved: a count whose port throws hands the run nothing, and the run asks for every listed and unsaved path", async () => {
        const rows = [rowWith("a.txt", 1), rowWith("link.txt", 1)];
        const counts = await replaceAllCounts(
          {
            resolvePaths: async () => {
              throw new Error("no shell");
            },
          },
          rows,
        );
        assert.equal(counts.targets.size, 0);
        const fs = createFakeFs({ "/dir/a.txt": "foo \n", "/dir/real.txt": "foo \n" });
        const calls: (readonly string[])[] = [];
        const summary = await replaceFiles(
          { ...fs.ports, resolvePaths: batchOf(links, calls) },
          input(rows, { unsaved: new Set(["/dir/real.txt"]), targets: counts.targets }),
        );
        assert.deepEqual(calls, [["/dir/a.txt", "/dir/link.txt", "/dir/real.txt"]]);
        assert.deepEqual(summary, { kind: "done", occurrences: 1, files: 1, skippedUnsaved: ["link.txt"], failed: [] });
      });

      it("reuses only the paths the count resolved: a count that answers two of three paths leaves the third to the run", async () => {
        const rows = [rowWith("a.txt", 1), rowWith("link.txt", 1), rowWith("c.txt", 1)];
        const partial = async (paths: readonly string[]) =>
          new Map(
            paths.filter((p) => p !== "/dir/c.txt").map((p) => [p, p === "/dir/link.txt" ? "/dir//real.txt/" : p]),
          );
        const counts = await replaceAllCounts({ resolvePaths: partial }, rows);
        assert.deepEqual(
          [...counts.targets],
          [
            ["/dir/a.txt", "/dir/a.txt"],
            ["/dir/link.txt", "/dir/real.txt"],
          ],
        );
        const fs = createFakeFs({ "/dir/a.txt": "foo \n", "/dir/real.txt": "foo \n", "/dir/c.txt": "foo \n" });
        const calls: (readonly string[])[] = [];
        await replaceFiles(
          { ...fs.ports, resolvePaths: batchOf(links, calls) },
          input(rows, { targets: counts.targets }),
        );
        assert.deepEqual(calls, [["/dir/c.txt"]]);
      });
    });

    it("matches the replace summary for the same rows", async () => {
      const rows = [rowWith("link.txt", 2), rowWith("real.txt", 2), rowWith("a.txt", 3)];
      const fs = createFakeFs({ "/dir/real.txt": "foo foo \n", "/dir/a.txt": "foo foo foo \n" });
      const ports = { ...fs.ports, resolvePaths: resolver };
      const counts = await replaceAllCounts(ports, rows);
      const summary = await replaceFiles(ports, {
        files: rows,
        query: literalQuery("foo"),
        replace: "bar",
        preserveCase: false,
        on: null,
        unsaved: new Set(),
      });
      assert.equal(summary.kind, "done");
      if (summary.kind === "done")
        assert.deepEqual([counts.occurrences, counts.files], [summary.occurrences, summary.files]);
    });
  });
});
