import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseViewTarget, shortCommitOf } from "../../src/kernel/view-targets.ts";

const diff = { root: "/w", path: "src/a.ts", on: "box", seq: 2 };
const at = {
  kind: "at",
  root: "/w",
  path: "src/a.ts",
  on: "box",
  seq: 3,
  line: 4,
  column: 2,
  endLine: 4,
  endColumn: 7,
};

describe("parsing a view target", () => {
  it("reads a diff target with no kind as the plain diff target", () => {
    assert.deepEqual(parseViewTarget(diff), diff);
  });

  it("reads a diff target of kind diff as the same plain diff target", () => {
    assert.deepEqual(parseViewTarget({ kind: "diff", ...diff }), diff);
  });

  it("reads a missing or non-string machine as this one", () => {
    const { on: _on, ...bare } = diff;
    assert.deepEqual(parseViewTarget(bare), { ...bare, on: null });
    assert.equal(parseViewTarget({ ...diff, on: 5 })?.on, null);
    assert.equal(parseViewTarget({ ...at, on: {} })?.on, null);
  });

  it("reads a file-at-line target with every position", () => {
    assert.deepEqual(parseViewTarget(at), at);
  });

  it("accepts a match that ends on a later line and one at the start of the file", () => {
    const spanning = { ...at, line: 0, column: 0, endLine: 2, endColumn: 0 };
    assert.deepEqual(parseViewTarget(spanning), spanning);
  });

  it("refuses a file-at-line target with a missing position", () => {
    for (const key of ["line", "column", "endLine", "endColumn"]) {
      const { [key]: _gone, ...rest } = at as Record<string, unknown>;
      assert.equal(parseViewTarget(rest), undefined, key);
    }
  });

  it("refuses a file-at-line target with a negative, fractional or non-number position", () => {
    for (const key of ["line", "column", "endLine", "endColumn"]) {
      for (const bad of [-1, 1.5, "1", null, Number.NaN, Infinity])
        assert.equal(parseViewTarget({ ...at, [key]: bad }), undefined, `${key}=${String(bad)}`);
    }
  });

  it("refuses a file-at-line target that ends before it starts", () => {
    assert.equal(parseViewTarget({ ...at, line: 5, endLine: 4 }), undefined);
    assert.equal(parseViewTarget({ ...at, column: 5, endColumn: 4 }), undefined);
  });

  it("accepts an empty range and a range ending at an earlier column on a later line", () => {
    assert.ok(parseViewTarget({ ...at, column: 3, endColumn: 3 }));
    assert.ok(parseViewTarget({ ...at, endLine: 5, column: 6, endColumn: 1 }));
  });

  describe("a commit target", () => {
    const parent = "b".repeat(40),
      commit = "a".repeat(40);

    it("reads a diff target that names a commit and its parent", () => {
      const target = { ...diff, commit, parent };
      assert.deepEqual(parseViewTarget(target), target);
    });

    it("reads a root commit, which has no parent, and a rename's old path", () => {
      const root = { ...diff, commit };
      assert.deepEqual(parseViewTarget(root), root);
      const renamed = { ...diff, commit, parent, oldPath: "src/old.ts" };
      assert.deepEqual(parseViewTarget({ kind: "diff", ...renamed }), renamed);
    });

    it("refuses a commit that is not 7 to 64 hex characters or starts with a dash, and a parent that is not", () => {
      for (const bad of ["abc", "-abcdef0", "g".repeat(40), "a".repeat(65), 7, null, ""]) {
        assert.equal(parseViewTarget({ ...diff, commit: bad, parent }), undefined, String(bad));
        assert.equal(parseViewTarget({ ...diff, commit, parent: bad }), undefined, `parent ${String(bad)}`);
      }
    });

    it("refuses an old path that is not a non-empty string", () => {
      for (const bad of ["", 3, null])
        assert.equal(parseViewTarget({ ...diff, commit, parent, oldPath: bad }), undefined, String(bad));
    });

    it("keeps a target with no commit as the plain diff target, dropping a stray parent or old path", () => {
      assert.deepEqual(parseViewTarget({ ...diff, parent, oldPath: "x" }), diff);
    });
  });

  it("refuses an unknown kind", () => {
    assert.equal(parseViewTarget({ ...diff, kind: "preview" }), undefined);
    assert.equal(parseViewTarget({ ...diff, kind: 1 }), undefined);
  });

  it("refuses a non-string root or path and a non-finite seq", () => {
    for (const base of [diff, at]) {
      assert.equal(parseViewTarget({ ...base, root: 1 }), undefined);
      assert.equal(parseViewTarget({ ...base, path: undefined }), undefined);
      for (const seq of [Number.NaN, Infinity, -Infinity, "1"])
        assert.equal(parseViewTarget({ ...base, seq }), undefined);
    }
  });

  it("keeps zero and negative seqs", () => {
    for (const seq of [0, -1]) assert.equal(parseViewTarget({ ...at, seq })?.seq, seq);
  });

  describe("a replace preview target", () => {
    const replace = {
      kind: "replace",
      root: "/w",
      path: "src/a.ts",
      on: "box",
      seq: 4,
      query: { pattern: "foo", isRegExp: false, isCaseSensitive: true, isWordMatch: false },
      replace: "bar",
      preserveCase: false,
      matches: [
        { startLine: 0, startColumn: 1, endLine: 0, endColumn: 4 },
        { startLine: 3, startColumn: 0, endLine: 4, endColumn: 2 },
      ],
      texts: ["oo", "ab\nc"],
      focus: 1,
    };
    const without = (key: string): Record<string, unknown> => {
      const { [key]: _gone, ...rest } = replace as Record<string, unknown>;
      return rest;
    };

    it("reads a valid target as itself", () => {
      assert.deepEqual(parseViewTarget(replace), replace);
    });

    it("reads a non-string machine as this one", () => {
      assert.equal(parseViewTarget({ ...replace, on: 3 })?.on, null);
    });

    it("refuses a missing or non-string pattern or replace string", () => {
      assert.equal(parseViewTarget({ ...replace, query: { ...replace.query, pattern: undefined } }), undefined);
      assert.equal(parseViewTarget({ ...replace, query: { ...replace.query, pattern: 1 } }), undefined);
      assert.equal(parseViewTarget(without("replace")), undefined);
      assert.equal(parseViewTarget({ ...replace, replace: 1 }), undefined);
      assert.equal(parseViewTarget(without("query")), undefined);
      assert.equal(parseViewTarget({ ...replace, query: null }), undefined);
    });

    it("refuses a flag or preserveCase that is not a boolean", () => {
      for (const flag of ["isRegExp", "isCaseSensitive", "isWordMatch"]) {
        assert.equal(parseViewTarget({ ...replace, query: { ...replace.query, [flag]: "yes" } }), undefined, flag);
        assert.equal(parseViewTarget({ ...replace, query: { ...replace.query, [flag]: undefined } }), undefined, flag);
      }
      assert.equal(parseViewTarget({ ...replace, preserveCase: 1 }), undefined);
      assert.equal(parseViewTarget(without("preserveCase")), undefined);
    });

    it("refuses no matches and a missing or non-array matches", () => {
      assert.equal(parseViewTarget({ ...replace, matches: [], texts: [], focus: 0 }), undefined);
      assert.equal(parseViewTarget(without("matches")), undefined);
      assert.equal(parseViewTarget({ ...replace, matches: "x" }), undefined);
    });

    it("refuses a range with a negative or fractional position or an end before its start", () => {
      const [first = {}] = replace.matches;
      for (const key of ["startLine", "startColumn", "endLine", "endColumn"]) {
        for (const bad of [-1, 1.5, "1", undefined]) {
          assert.equal(
            parseViewTarget({ ...replace, matches: [{ ...first, [key]: bad }], texts: ["oo"], focus: 0 }),
            undefined,
            `${key}=${String(bad)}`,
          );
        }
      }
      assert.equal(
        parseViewTarget({
          ...replace,
          matches: [{ startLine: 2, startColumn: 0, endLine: 1, endColumn: 0 }],
          texts: ["oo"],
          focus: 0,
        }),
        undefined,
      );
      assert.equal(
        parseViewTarget({
          ...replace,
          matches: [{ startLine: 2, startColumn: 5, endLine: 2, endColumn: 4 }],
          texts: ["oo"],
          focus: 0,
        }),
        undefined,
      );
      assert.equal(parseViewTarget({ ...replace, matches: [first, null], texts: ["oo", "x"], focus: 0 }), undefined);
    });

    it("refuses a missing texts, a non-string entry and a list of another length than the matches", () => {
      assert.equal(parseViewTarget(without("texts")), undefined);
      assert.equal(parseViewTarget({ ...replace, texts: "oo" }), undefined);
      assert.equal(parseViewTarget({ ...replace, texts: ["oo", 3] }), undefined);
      assert.equal(parseViewTarget({ ...replace, texts: ["oo"] }), undefined);
      assert.equal(parseViewTarget({ ...replace, texts: ["oo", "ab", "c"] }), undefined);
    });

    it("refuses a focus that is not an index into the matches", () => {
      for (const focus of [2, -1, 0.5, "0", undefined])
        assert.equal(parseViewTarget({ ...replace, focus }), undefined, String(focus));
    });

    it("refuses a non-string root or path and a non-finite seq", () => {
      assert.equal(parseViewTarget({ ...replace, root: 1 }), undefined);
      assert.equal(parseViewTarget({ ...replace, seq: Number.NaN }), undefined);
    });
  });

  it("refuses values that are not objects", () => {
    for (const value of [undefined, null, "a", 3]) assert.equal(parseViewTarget(value), undefined);
  });
});

describe("the commit a view target shows", () => {
  const base = { root: "/w", path: "src/a.ts", on: null, seq: 1 };
  const commit = "0123456789abcdef".repeat(2) + "01234567";

  it("is the first 7 characters of the commit of a commit target, with or without a parent", () => {
    assert.equal(shortCommitOf({ ...base, commit, parent: "b".repeat(40) }), "0123456");
    assert.equal(shortCommitOf({ ...base, commit }), "0123456");
  });

  it("is nothing for a working-tree diff, a place target, a replace target and no target", () => {
    assert.equal(shortCommitOf(base), undefined);
    assert.equal(shortCommitOf({ kind: "at", ...base, line: 0, column: 0, endLine: 0, endColumn: 1 }), undefined);
    assert.equal(
      shortCommitOf({
        kind: "replace",
        ...base,
        query: { pattern: "a", isRegExp: false, isCaseSensitive: false, isWordMatch: false },
        replace: "b",
        preserveCase: false,
        matches: [{ startLine: 0, startColumn: 0, endLine: 0, endColumn: 1 }],
        texts: ["a"],
        focus: 0,
      }),
      undefined,
    );
    assert.equal(shortCommitOf(undefined), undefined);
  });
});
