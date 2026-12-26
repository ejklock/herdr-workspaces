import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  CHAT_FOLDERS_SHARED,
  CHAT_PANES_SHARED,
  LAST_FILES_SHARED,
  joinedLastFiles,
  lastFileOf,
  parseChatFolders,
  parseChatPanePairs,
  withChatFolder,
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

describe("the shared key that lists where the agent behind each chat works", () => {
  const every = () => true;

  it("is the name the chat view writes and the editor's sidebar views read", () => {
    assert.equal(CHAT_FOLDERS_SHARED, "chat.folders");
  });

  it("gives back the folder of each terminal, the last one told", () => {
    const one = withChatFolder(undefined, "t1", "/a", every);
    const two = withChatFolder(one, "box/t1", "/b", every);
    const moved = withChatFolder(two, "t1", "/c", every);
    assert.deepEqual([...parseChatFolders(moved)].sort(), [
      ["box/t1", "/b"],
      ["t1", "/c"],
    ]);
  });

  it("changes nothing for a folder already told", () => {
    assert.equal(withChatFolder([["t1", "/a"]], "t1", "/a", every), undefined);
  });

  it("forgets the terminals that are closed as another folder is told", () => {
    const value = [
      ["gone", "/x"],
      ["t2", "/b"],
    ];
    assert.deepEqual(
      withChatFolder(value, "t1", "/a", (terminal) => terminal === "t2"),
      [
        ["t2", "/b"],
        ["t1", "/a"],
      ],
    );
  });

  it("reads none from a value that is no list, and drops each entry that is not two texts", () => {
    for (const value of [undefined, null, 3, "t1", {}, { t1: "/a" }]) assert.equal(parseChatFolders(value).size, 0);
    assert.deepEqual([...parseChatFolders([["t1"], ["t2", 4], null, ["t3", "/c"]])], [["t3", "/c"]]);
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

  it("joins what two windows hold: the second one's file, unless only the first one's pane is still open", () => {
    const open = (pane: string) => pane === "p1";
    const joined = (first: unknown, second: unknown) => joinedLastFiles(first, second, open);
    assert.deepEqual(joined({ s1: A, s2: B }, { s1: B, s3: B }), { s1: A, s2: B, s3: B });
    assert.deepEqual(joined({ s1: B }, { s1: A }), { s1: A });
    const gone = { ...A, path: "/w/c.ts", pane: "p3" };
    assert.deepEqual(joined({ s1: B }, { s1: gone }), { s1: gone }, "neither pane is open");
    assert.deepEqual(joined({ s1: A }, { s1: null, s2: "b" }), { s1: A }, "a broken entry takes no place");
    assert.deepEqual(joined(undefined, 3), {});
  });

  it("keeps a hundred spaces of two windows, the second one's first", () => {
    const many = (prefix: string) => Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`${prefix}${i}`, A]));
    const value = joinedLastFiles(many("a"), { ...many("b"), b0: B }, () => true);
    assert.equal(Object.keys(value).length, 100);
    assert.deepEqual(lastFileOf(value, "b0"), B);
    assert.equal(lastFileOf(value, "a99"), undefined);
  });

  it("drops a file that did not open from every space that holds it, on its machine alone", () => {
    const value = { s1: A, s2: A, s3: { ...A, on: "box" } };
    assert.deepEqual(withoutLastFile(value, A), { s3: { ...A, on: "box" } });
    assert.equal(withoutLastFile(value, B), undefined);
  });
});
