import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  CHAT_PANES_SHARED,
  LAST_FILES_SHARED,
  lastFileOf,
  parseChatPanePairs,
  withLastFile,
  withoutLastFile,
} from "@herdr-ade/kernel";

describe("the shared key that lists the chat panes", () => {
  it("is the name the chat toggle writes and the workspaces sidebar reads", () => {
    assert.equal(CHAT_PANES_SHARED, "chat.panes");
  });

  it("reads each [chat pane, terminal] pair of a valid value", () => {
    assert.deepEqual(
      parseChatPanePairs([
        ["p3", "t1"],
        ["box/p4", "box/t2"],
      ]),
      [
        ["p3", "t1"],
        ["box/p4", "box/t2"],
      ],
    );
  });

  it("reads none for a missing value", () => {
    assert.deepEqual(parseChatPanePairs(undefined), []);
    assert.deepEqual(parseChatPanePairs(null), []);
  });

  it("reads none for a value that is not a list", () => {
    for (const value of ["p1,t1", 3, true, {}, { p1: "t1" }, new Map([["p1", "t1"]])]) {
      assert.deepEqual(parseChatPanePairs(value), [], String(value));
    }
  });

  it("drops each entry that is not a pair of two texts and keeps the valid pairs around it", () => {
    assert.deepEqual(
      parseChatPanePairs([["p1", "t1"], ["p2"], ["p3", "t3", "x"], ["p4", 4], [5, "t5"], "p6", null, {}, ["p7", "t7"]]),
      [
        ["p1", "t1"],
        ["p7", "t7"],
      ],
    );
  });

  it("reads an empty list as no pairs", () => {
    assert.deepEqual(parseChatPanePairs([]), []);
  });

  it("keeps a repeated pair as often as it is listed", () => {
    assert.deepEqual(
      parseChatPanePairs([
        ["p1", "t1"],
        ["p1", "t1"],
      ]),
      [
        ["p1", "t1"],
        ["p1", "t1"],
      ],
    );
  });
});

describe("the shared key that holds the file each space last opened", () => {
  const A = { path: "/w/a.ts", on: null, pane: "p1" };
  const B = { path: "/w/b.ts", on: "box", pane: "p2" };

  it("is the name the editor writes and the workspaces sidebar reads", () => {
    assert.equal(LAST_FILES_SHARED, "editor.last-files");
  });

  it("gives back the file a space opened last, beside the other spaces' files", () => {
    const value = withLastFile(withLastFile(withLastFile(undefined, "s1", B), "s2", B), "s1", A);
    assert.deepEqual(lastFileOf(value, "s1"), A);
    assert.deepEqual(lastFileOf(value, "s2"), B);
    assert.equal(lastFileOf(value, "s3"), undefined);
  });

  it("reads none from a value or an entry that is no file, and a file with no machine as this computer's", () => {
    for (const value of [
      undefined,
      null,
      3,
      "s1",
      [],
      { s1: null },
      { s1: "a" },
      { s1: { path: 4, pane: "p1" } },
      { s1: { path: "/w/a.ts" } },
    ])
      assert.equal(lastFileOf(value, "s1"), undefined, JSON.stringify(value));
    assert.deepEqual(lastFileOf({ s1: { path: "/w/a.ts", pane: "p1" } }, "s1"), A);
  });

  it("forgets the space that opened a file longest ago past a hundred spaces", () => {
    let value: unknown;
    for (let i = 0; i < 100; i++) value = withLastFile(value, `s${i}`, A);
    value = withLastFile(value, "s0", B);
    value = withLastFile(value, "new", A);
    assert.equal(Object.keys(value as object).length, 100);
    assert.equal(lastFileOf(value, "s1"), undefined);
    assert.deepEqual(lastFileOf(value, "s0"), B);
  });

  it("drops a file that did not open from every space that holds it, on its machine alone", () => {
    const value = { s1: A, s2: A, s3: { ...A, on: "box" } };
    assert.deepEqual(withoutLastFile(value, A), { s3: { ...A, on: "box" } });
    assert.equal(withoutLastFile(value, B), undefined);
  });
});
