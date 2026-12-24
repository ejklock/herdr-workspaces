import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  changeList,
  untrackedPaths,
  numstatArgs,
  commitSteps,
  emptyMessage,
  statusLetter,
  addStats,
  splitChanges,
  STAGED_NUMSTAT_ARGS,
  WORKTREE_NUMSTAT_ARGS,
  worktreeNumstatArgs,
  type Stat,
} from "../../src/list/status.ts";

const entry = (xy: string, path: string): string => `${xy} ${path}`;
const listing = (...entries: string[]): string => entries.join("\0") + "\0";

describe("the changed files of a status listing", () => {
  it("gives each entry its status letter, the numstat count of a tracked file and the line count of an untracked one", () => {
    const text = listing(
      entry("M ", "a"),
      entry(" M", "b"),
      entry("A ", "c"),
      entry("D ", "d"),
      entry("??", "e"),
      entry("MM", "f"),
    );
    const stats = {
      a: { add: 1, del: 2 },
      b: { add: 3, del: 0 },
      c: { add: 4, del: 0 },
      d: { add: 0, del: 5 },
      f: { add: 6, del: 7 },
    };
    const { files, limited } = changeList(text, stats, { e: 9 }, 1000);
    assert.equal(limited, false);
    assert.deepEqual(files, [
      { path: "a", status: "M", add: 1, del: 2 },
      { path: "b", status: "M", add: 3, del: 0 },
      { path: "c", status: "A", add: 4, del: 0 },
      { path: "d", status: "D", add: 0, del: 5 },
      { path: "e", status: "A", add: 9, del: 0 },
      { path: "f", status: "M", add: 6, del: 7 },
    ]);
  });

  it("counts 0 for an entry with neither a numstat nor an untracked count", () => {
    assert.deepEqual(changeList(listing(entry(" M", "x")), {}, {}, 10).files, [
      { path: "x", status: "M", add: 0, del: 0 },
    ]);
  });

  it("keeps the binary mark of a numstat count", () => {
    const stats: Record<string, Stat> = { img: { add: 0, del: 0, binary: true } };
    assert.deepEqual(changeList(listing(entry("A ", "img")), stats, {}, 10).files, [
      { path: "img", status: "A", add: 0, del: 0, binary: true },
    ]);
  });

  it("gives no files for an empty status", () => {
    assert.deepEqual(changeList("", {}, {}, 1000), { files: [], limited: false });
  });

  const many = (n: number): string => listing(...Array.from({ length: n }, (_, i) => entry(" M", `f${i}`)));
  it("gives the first 1000 entries and limited when there are more", () => {
    const { files, limited } = changeList(many(1001), {}, {}, 1000);
    assert.equal(files.length, 1000);
    assert.equal(files[999]?.path, "f999");
    assert.equal(limited, true);
  });
  it("is not limited at exactly 1000 entries", () => {
    const { files, limited } = changeList(many(1000), {}, {}, 1000);
    assert.equal(files.length, 1000);
    assert.equal(limited, false);
  });
});

describe("the untracked paths of a status listing", () => {
  it("lists only the untracked entries", () => {
    assert.deepEqual(untrackedPaths(listing(entry("M ", "a"), entry("??", "b/c"), entry("??", "d")), 1000), [
      "b/c",
      "d",
    ]);
  });
  it("ignores untracked entries past the limit", () => {
    assert.deepEqual(untrackedPaths(listing(entry("??", "a"), entry("??", "b")), 1), ["a"]);
  });
  it("gives none for an empty status", () => assert.deepEqual(untrackedPaths("", 1000), []));
});

describe("the git commands the panel runs", () => {
  it("counts against HEAD in one diff when HEAD exists", () => {
    assert.deepEqual(numstatArgs(true), [["diff", "HEAD", "--numstat", "-z", "--no-renames"]]);
  });
  it("counts the staged and the unstaged diffs before the first commit", () => {
    assert.deepEqual(numstatArgs(false), [
      ["diff", "--cached", "--numstat", "-z", "--no-renames"],
      ["diff", "--numstat", "-z", "--no-renames"],
    ]);
  });
  it("commits the index alone with the message, staging nothing", () => {
    assert.deepEqual(commitSteps("fix: x"), [["commit", "-m", "fix: x"]]);
  });
});

describe("the status letter", () => {
  const cases: [string, boolean, string][] = [
    ["UU", false, "U"],
    ["AA", false, "U"],
    ["DD", false, "U"],
    [" D", false, "D"],
    ["A ", false, "A"],
    ["??", true, "A"],
    ["MM", false, "M"],
  ];
  for (const [xy, fresh, want] of cases)
    it(`reads "${xy}" as ${want}`, () => assert.equal(statusLetter(xy, fresh), want));
});

describe("adding numstat counts", () => {
  it("sums the same path across outputs and marks a binary file", () => {
    const stats: Record<string, Stat> = {};
    addStats(stats, "1\t2\ta\0-\t-\tb\0");
    addStats(stats, "3\t4\ta\0");
    assert.deepEqual(stats, { a: { add: 4, del: 6, binary: false }, b: { add: 0, del: 0, binary: true } });
  });
});

describe("the message of an empty list", () => {
  it("shows the error before anything else", () =>
    assert.equal(emptyMessage({ error: "boom", loading: true, root: "/w" }), "boom"));
  it("shows loading while it loads", () =>
    assert.equal(emptyMessage({ error: null, loading: true, root: "/w" }), "Loading changes…"));
  it("says there are no changes in a folder", () =>
    assert.equal(emptyMessage({ error: null, loading: false, root: "/w" }), "No uncommitted changes"));
  it("says there is no folder without a root", () =>
    assert.equal(emptyMessage({ error: null, loading: false, root: null }), "No folder"));
});

describe("staging model", () => {
  const split = (
    xy: string,
    path = "p",
    stagedStats: Record<string, Stat> = {},
    worktreeStats: Record<string, Stat> = {},
    adds: Record<string, number> = {},
  ) => splitChanges(listing(entry(xy, path)), stagedStats, worktreeStats, adds, 1000);
  const file = (path: string, status: string, add = 0, del = 0) => ({ path, status, add, del });

  it("puts an index-only change in staged alone", () => {
    assert.deepEqual(split("M ", "a"), {
      staged: [file("a", "M")],
      changes: [],
      conflicts: [],
      limited: false,
      conflicted: false,
    });
  });

  it("puts a working-tree-only change in changes alone", () => {
    assert.deepEqual(split(" M", "a"), {
      staged: [],
      changes: [file("a", "M")],
      conflicts: [],
      limited: false,
      conflicted: false,
    });
  });

  it("shows a file changed on both sides in both groups, each with its own counts", () => {
    const got = split("MM", "a", { a: { add: 1, del: 2 } }, { a: { add: 3, del: 4 } });
    assert.deepEqual(got.staged, [file("a", "M", 1, 2)]);
    assert.deepEqual(got.changes, [file("a", "M", 3, 4)]);
    assert.deepEqual(got.conflicts, []);
  });

  it("keeps an added file staged and its later edit in changes", () => {
    const got = split("AM", "n");
    assert.deepEqual([got.staged, got.changes], [[file("n", "A")], [file("n", "M")]]);
  });

  it("reads a staged and an unstaged deletion on their own sides", () => {
    assert.deepEqual(split("D ", "d").staged, [file("d", "D")]);
    assert.deepEqual(split("D ", "d").changes, []);
    assert.deepEqual(split(" D", "d").changes, [file("d", "D")]);
    assert.deepEqual(split(" D", "d").staged, []);
  });

  it("lists an untracked file in changes as an addition with its line count", () => {
    assert.deepEqual(split("??", "u", {}, {}, { u: 7 }), {
      staged: [],
      changes: [file("u", "A", 7, 0)],
      conflicts: [],
      limited: false,
      conflicted: false,
    });
  });

  for (const xy of ["UU", "AA", "DD", "AU", "UA", "DU", "UD"]) {
    it(`groups the conflict pair "${xy}" apart from staged and changes`, () => {
      assert.deepEqual(split(xy, "c"), {
        staged: [],
        changes: [],
        conflicts: [file("c", "U")],
        limited: false,
        conflicted: true,
      });
    });
  }

  it("flags a conflict that sits past the listed entries", () => {
    const text = listing(entry("M ", "a"), entry("M ", "b"), entry("UU", "z"));
    const result = splitChanges(text, {}, {}, {}, 2);
    assert.deepEqual(result.conflicts, []);
    assert.equal(result.limited, true);
    assert.equal(result.conflicted, true);
  });

  it("flags no conflict when no entry is conflicted", () => {
    assert.equal(splitChanges(listing(entry("M ", "a"), entry("??", "b")), {}, {}, {}, 1).conflicted, false);
  });

  it("counts a conflict from the working tree, where git reports its marker lines", () => {
    assert.deepEqual(split("UU", "c", { c: { add: 9, del: 9 } }, { c: { add: 4, del: 0 } }).conflicts, [
      file("c", "U", 4, 0),
    ]);
  });

  it("reads a type change as a modification on its side", () => {
    assert.deepEqual(split(" T", "t").changes, [file("t", "M")]);
    assert.deepEqual(split("T ", "t").staged, [file("t", "M")]);
  });

  it("keeps the binary mark of a side's count", () => {
    assert.deepEqual(split("M ", "i", { i: { add: 0, del: 0, binary: true } }).staged, [
      { path: "i", status: "M", add: 0, del: 0, binary: true },
    ]);
  });

  it("keeps the order of the entries within each group", () => {
    const got = splitChanges(
      listing(entry(" M", "z"), entry("M ", "y"), entry("??", "x"), entry("MM", "w")),
      {},
      {},
      {},
      1000,
    );
    assert.deepEqual(
      got.staged.map((f) => f.path),
      ["y", "w"],
    );
    assert.deepEqual(
      got.changes.map((f) => f.path),
      ["z", "x", "w"],
    );
  });

  it("reads at most the limit entries and says when more existed", () => {
    const text = listing(entry(" M", "a"), entry("M ", "b"), entry("??", "c"));
    const got = splitChanges(text, {}, {}, {}, 2);
    assert.deepEqual(
      [got.staged.map((f) => f.path), got.changes.map((f) => f.path), got.limited],
      [["b"], ["a"], true],
    );
    assert.equal(splitChanges(text, {}, {}, {}, 3).limited, false);
  });

  it("counts each side from its own numstat command, which also works before the first commit", () => {
    assert.deepEqual(STAGED_NUMSTAT_ARGS, ["diff", "--cached", "--numstat", "-z", "--no-renames"]);
    assert.deepEqual(WORKTREE_NUMSTAT_ARGS, ["diff", "--numstat", "-z", "--no-renames"]);
  });
});

describe("the working-tree count command", () => {
  const LITERAL = ":(top,literal)";

  it("names the listed files with a working-tree change, conflicts included, and never an untracked or a staged one", () => {
    assert.deepEqual(worktreeNumstatArgs(" M a\0M  staged\0?? new\0UU c*\0MD d\0", 10), [
      ...WORKTREE_NUMSTAT_ARGS,
      "--",
      `${LITERAL}a`,
      `${LITERAL}c*`,
      `${LITERAL}d`,
    ]);
  });

  it("is not run when no listed file has a working-tree change", () => {
    assert.equal(worktreeNumstatArgs("", 10), undefined);
    assert.equal(worktreeNumstatArgs("M  staged\0?? new\0 M past the limit\0", 2), undefined);
  });

  it("counts the whole tree when the paths do not fit one command", () => {
    const entry = (length: number) => ` M ${"x".repeat(length - LITERAL.length)}\0`;
    assert.equal(worktreeNumstatArgs(entry(14999) + entry(15000), 10)?.length, WORKTREE_NUMSTAT_ARGS.length + 3);
    assert.deepEqual(worktreeNumstatArgs(entry(15000) + entry(15000), 10), WORKTREE_NUMSTAT_ARGS);
  });
});
