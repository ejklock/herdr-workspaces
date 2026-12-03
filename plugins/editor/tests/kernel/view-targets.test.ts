import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseViewTarget } from "../../src/kernel/view-targets.ts";

const diff = { root: "/w", path: "src/a.ts", on: "box", seq: 2 };
const at = { kind: "at", root: "/w", path: "src/a.ts", on: "box", seq: 3, line: 4, column: 2, endLine: 4, endColumn: 7 };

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
      for (const bad of [-1, 1.5, "1", null, Number.NaN, Infinity]) assert.equal(parseViewTarget({ ...at, [key]: bad }), undefined, `${key}=${String(bad)}`);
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

  it("refuses an unknown kind", () => {
    assert.equal(parseViewTarget({ ...diff, kind: "preview" }), undefined);
    assert.equal(parseViewTarget({ ...diff, kind: 1 }), undefined);
  });

  it("refuses a non-string root or path and a non-finite seq", () => {
    for (const base of [diff, at]) {
      assert.equal(parseViewTarget({ ...base, root: 1 }), undefined);
      assert.equal(parseViewTarget({ ...base, path: undefined }), undefined);
      for (const seq of [Number.NaN, Infinity, -Infinity, "1"]) assert.equal(parseViewTarget({ ...base, seq }), undefined);
    }
  });

  it("keeps zero and negative seqs", () => {
    for (const seq of [0, -1]) assert.equal(parseViewTarget({ ...at, seq })?.seq, seq);
  });

  it("refuses values that are not objects", () => {
    for (const value of [undefined, null, "a", 3]) assert.equal(parseViewTarget(value), undefined);
  });
});
