import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  baseName,
  changedFileCount,
  changedFilesArgs,
  hasChanges,
  parseWorktrees,
  removeArgs,
  removable,
  worktreeAction,
  worktreeLabel,
  worktreeMarkers,
} from "../../src/list/worktrees.ts";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const OTHER = "89abcdef0123456789abcdef0123456789abcdef";

describe("worktree list parser", () => {
  it("reads the main checkout and a linked worktree on a branch", () => {
    const text = `worktree /r\0HEAD ${SHA}\0branch refs/heads/main\0\0worktree /r-feat\0HEAD ${OTHER}\0branch refs/heads/feat/x\0`;
    assert.deepEqual(parseWorktrees(text, "/r-feat"), [
      { path: "/r", head: SHA, branch: "main", main: true, locked: false, prunable: false, current: false },
      { path: "/r-feat", head: OTHER, branch: "feat/x", main: false, locked: false, prunable: false, current: true },
    ]);
  });

  it("reads a detached worktree without a branch", () => {
    const [, w] = parseWorktrees(
      `worktree /r\0HEAD ${SHA}\0branch refs/heads/main\0\0worktree /d\0HEAD ${OTHER}\0detached\0`,
      "/r",
    );
    assert.deepEqual(w, { path: "/d", head: OTHER, main: false, locked: false, prunable: false, current: false });
  });

  it("reads locked with and without a reason, and prunable", () => {
    const text =
      [
        `worktree /r\0HEAD ${SHA}\0branch refs/heads/main`,
        `worktree /a\0HEAD ${SHA}\0detached\0locked`,
        `worktree /b\0HEAD ${SHA}\0detached\0locked on a usb stick`,
        `worktree /c\0HEAD ${SHA}\0detached\0prunable gitdir file points to non-existent location`,
      ].join("\0\0") + "\0\0";
    const list = parseWorktrees(text, "/r");
    assert.deepEqual(
      list.map((w) => [w.path, w.locked, w.prunable]),
      [
        ["/r", false, false],
        ["/a", true, false],
        ["/b", true, false],
        ["/c", false, true],
      ],
    );
  });

  it("reads a bare main entry with no HEAD", () => {
    const [bare] = parseWorktrees(
      `worktree /r.git\0bare\0\0worktree /r-w\0HEAD ${SHA}\0branch refs/heads/w\0`,
      "/elsewhere",
    );
    assert.deepEqual(bare, { path: "/r.git", main: true, locked: false, prunable: false, current: false });
  });

  it("keeps spaces and unicode in a path", () => {
    const [w] = parseWorktrees(
      `worktree /tmp/meu projeto/ação\0HEAD ${SHA}\0branch refs/heads/main\0`,
      "/tmp/meu projeto/ação",
    );
    assert.equal(w?.path, "/tmp/meu projeto/ação");
    assert.equal(w?.current, true);
  });

  it("gives no entries for empty output and ignores an unknown line", () => {
    assert.deepEqual(parseWorktrees("", "/r"), []);
    assert.deepEqual(parseWorktrees("\0\0", "/r"), []);
    const [w] = parseWorktrees(`worktree /r\0HEAD ${SHA}\0future-flag yes\0branch refs/heads/main\0`, "/r");
    assert.equal(w?.branch, "main");
  });

  it("matches the current root past a trailing slash", () => {
    const [w] = parseWorktrees(`worktree /r\0HEAD ${SHA}\0detached\0`, "/r/");
    assert.equal(w?.current, true);
  });
});

describe("worktree row", () => {
  const w = {
    path: "/p/feat-x",
    head: SHA,
    branch: "feat/x",
    main: false,
    locked: false,
    prunable: false,
    current: false,
  };

  it("names the folder and the branch, or the short sha when detached", () => {
    assert.equal(baseName("/p/feat-x/"), "feat-x");
    assert.equal(worktreeLabel(w), "feat/x");
    const { branch: _branch, ...detached } = w;
    assert.equal(worktreeLabel(detached), "detached 0123456");
  });

  it("lists the markers: current, main, locked, prunable", () => {
    assert.deepEqual(worktreeMarkers(w), []);
    assert.deepEqual(worktreeMarkers({ ...w, current: true, main: true }), ["●", "main"]);
    assert.deepEqual(worktreeMarkers({ ...w, locked: true, prunable: true }), ["locked", "prunable"]);
  });

  it("offers removal only for a linked, other, unlocked worktree", () => {
    assert.equal(removable(w), true);
    assert.equal(removable({ ...w, main: true }), false);
    assert.equal(removable({ ...w, current: true }), false);
    assert.equal(removable({ ...w, locked: true }), false);
  });
});

describe("worktree open", () => {
  const space = (id: string, folder: string, machine: string | null) => ({ id, folder, machine });

  it("selects the space that shows the folder on the same machine", () => {
    assert.deepEqual(worktreeAction([space("s1", "/a", null), space("s2", "/w", null)], "/w", null), {
      kind: "select",
      id: "s2",
    });
    assert.deepEqual(worktreeAction([space("s1", "/w", "m1")], "/w", "m1"), { kind: "select", id: "s1" });
  });

  it("opens a new space when the folder is on another machine", () => {
    assert.deepEqual(worktreeAction([space("s1", "/w", "m2")], "/w", "m1"), {
      kind: "new",
      folder: "/w",
      machine: "m1",
    });
    assert.deepEqual(worktreeAction([space("s1", "/w", "m1")], "/w", null), { kind: "new", folder: "/w" });
  });

  it("opens a new space with no machine key for this computer", () => {
    const action = worktreeAction([], "/w", null);
    assert.deepEqual(action, { kind: "new", folder: "/w" });
    assert.equal("machine" in action, false);
    assert.deepEqual(worktreeAction([], "/w", "m1"), { kind: "new", folder: "/w", machine: "m1" });
  });

  it("matches past a trailing slash on either path", () => {
    assert.deepEqual(worktreeAction([space("s1", "/w/", null)], "/w", null), { kind: "select", id: "s1" });
    assert.deepEqual(worktreeAction([space("s1", "/w", null)], "/w/", null), { kind: "select", id: "s1" });
  });

  it("builds the remove arguments with the path after the separator", () => {
    assert.deepEqual(removeArgs("/p/-x", false), ["worktree", "remove", "--", "/p/-x"]);
    assert.deepEqual(removeArgs("/p/-x", true), ["worktree", "remove", "--force", "--", "/p/-x"]);
  });

  it("tells git's changes refusal from another error", () => {
    assert.equal(hasChanges("fatal: '/p/x' contains modified or untracked files, use --force to delete it"), true);
    assert.equal(hasChanges("fatal: cannot remove a locked working tree"), false);
  });

  it("counts the lines of a short status", () => {
    assert.equal(changedFileCount(" M a\n?? b\n"), 2);
    assert.equal(changedFileCount(""), 0);
  });
});

describe("worktree count and exact paths", () => {
  it("builds the count arguments with every untracked file and the folder", () => {
    assert.deepEqual(changedFilesArgs("/p/x"), ["-C", "/p/x", "status", "--porcelain", "--untracked-files=all"]);
  });
});
