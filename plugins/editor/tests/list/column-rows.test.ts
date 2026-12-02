import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { clickOf, filesColumnRows, menuOf, selectionKey, type ColumnRow } from "../../src/list/column-rows.ts";

const file = (path: string, status = "M") => ({ path, status, add: 1, del: 0 });
const open = (section: "merge" | "staged" | "changes", ...paths: string[]) => ({ section, files: paths.map(p => file(p)), folded: false });
const folded = (section: "merge" | "staged" | "changes", ...paths: string[]) => ({ section, files: paths.map(p => file(p)), folded: true });

const shape = (rows: readonly ColumnRow[]) => rows.map(r => (r.kind === "file" ? `file ${r.section}:${r.path}` : r.kind === "header" ? `header ${r.section}` : "empty"));

describe("files column rows", () => {
  it("gives each section its header then one row per file in order, over all three sections", () => {
    const rows = filesColumnRows([open("merge", "m"), open("staged", "s1", "s2"), open("changes", "c")]);
    assert.deepEqual(shape(rows), ["header merge", "file merge:m", "header staged", "file staged:s1", "file staged:s2", "header changes", "file changes:c"]);
    const header = rows.find(r => r.kind === "header" && r.section === "staged");
    assert.deepEqual(header && header.kind === "header" ? { count: header.count, folded: header.folded } : undefined, { count: 2, folded: false });
  });

  it("gives a folded section its header only", () => {
    assert.deepEqual(shape(filesColumnRows([open("staged", "s"), folded("changes", "a", "b")])), ["header staged", "file staged:s", "header changes"]);
  });

  it("gives an open Changes section with no files one empty-text row after its header", () => {
    assert.deepEqual(shape(filesColumnRows([open("staged", "s"), open("changes")])), ["header staged", "file staged:s", "header changes", "empty"]);
  });

  it("gives a folded Changes section with no files no empty-text row", () => {
    assert.deepEqual(shape(filesColumnRows([folded("changes")])), ["header changes"]);
  });

  it("keys the same path in Staged Changes and Changes as two rows, every key unique", () => {
    const rows = filesColumnRows([open("staged", "a"), open("changes", "a")]);
    const keys = rows.map(r => r.key);
    assert.equal(new Set(keys).size, keys.length);
    assert.equal(rows.filter(r => r.kind === "file").length, 2);
  });

  it("keys a file row by its section and path and a header by its section", () => {
    const rows = filesColumnRows([open("staged", "a"), open("changes", "a")]);
    assert.deepEqual(rows.map(r => r.key), ["header:staged", "staged:a", "header:changes", "changes:a"]);
    for (const r of rows) if (r.kind === "file") assert.equal(r.key, selectionKey(r.section, r.path));
  });

  it("keeps a row's key when a file is inserted above it", () => {
    const keyOfB = (paths: string[]) => filesColumnRows([open("staged", "s"), open("changes", ...paths)]).find(r => r.kind === "file" && r.path === "b")?.key;
    assert.equal(keyOfB(["b"]), "changes:b");
    assert.equal(keyOfB(["a", "b"]), keyOfB(["b"]));
  });

  it("gives no rows for zero sections", () => {
    assert.deepEqual(filesColumnRows([]), []);
  });
});

describe("files column click", () => {
  const rows = filesColumnRows([open("staged", "s"), open("changes", "a"), open("merge", "m")]);
  const keyOf = (pred: (r: ColumnRow) => boolean) => rows.find(pred)!.key;

  it("toggles the section of a header key", () => {
    assert.deepEqual(clickOf(rows, keyOf(r => r.kind === "header" && r.section === "changes")), { kind: "toggle", section: "changes" });
  });

  it("shows the entry of a file key", () => {
    const key = keyOf(r => r.kind === "file" && r.section === "staged");
    assert.deepEqual(clickOf(rows, key), { kind: "show", entry: { key, section: "staged", path: "s" } });
  });

  it("does nothing on the empty-text key or a key that is not in the rows", () => {
    const withEmpty = filesColumnRows([open("changes")]);
    assert.equal(clickOf(withEmpty, withEmpty.find(r => r.kind === "empty")!.key), undefined);
    assert.equal(clickOf(rows, "changes:gone"), undefined);
  });
});

describe("files column menu", () => {
  const rows = filesColumnRows([open("merge", "m"), open("staged", "s"), open("changes", "a")]);
  const keyOf = (pred: (r: ColumnRow) => boolean) => rows.find(pred)!.key;

  it("offers Stage changes on a Changes file row", () => {
    assert.deepEqual(menuOf(rows, keyOf(r => r.kind === "file" && r.section === "changes")), { target: { kind: "file", section: "changes", path: "a" }, items: [{ id: "stage", label: "Stage changes" }] });
  });

  it("offers Unstage changes on a Staged Changes file row", () => {
    assert.deepEqual(menuOf(rows, keyOf(r => r.kind === "file" && r.section === "staged")), { target: { kind: "file", section: "staged", path: "s" }, items: [{ id: "unstage", label: "Unstage changes" }] });
  });

  it("offers nothing on a Merge Changes file row or its header", () => {
    assert.equal(menuOf(rows, keyOf(r => r.kind === "file" && r.section === "merge")), undefined);
    assert.equal(menuOf(rows, keyOf(r => r.kind === "header" && r.section === "merge")), undefined);
  });

  it("offers Stage all changes on the Changes header while it has files and Unstage all changes on the Staged Changes header", () => {
    assert.deepEqual(menuOf(rows, keyOf(r => r.kind === "header" && r.section === "changes")), { target: { kind: "section", section: "changes" }, items: [{ id: "stage-all", label: "Stage all changes" }] });
    assert.deepEqual(menuOf(rows, keyOf(r => r.kind === "header" && r.section === "staged")), { target: { kind: "section", section: "staged" }, items: [{ id: "unstage-all", label: "Unstage all changes" }] });
  });

  it("offers nothing on the Changes header while it has no files, the empty-text row or a stale key", () => {
    const none = filesColumnRows([open("changes")]);
    assert.equal(menuOf(none, none.find(r => r.kind === "header")!.key), undefined);
    assert.equal(menuOf(none, none.find(r => r.kind === "empty")!.key), undefined);
    assert.equal(menuOf(rows, "changes:gone"), undefined);
  });
});
