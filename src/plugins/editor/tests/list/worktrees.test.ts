import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  WORKTREE_ARGS,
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

  it("reads real git: the main checkout and two linked worktrees", () => {
    const env = { ...process.env, LC_ALL: "C", GIT_TERMINAL_PROMPT: "0" };
    const base = realpathSync(mkdtempSync(join(tmpdir(), "wt-")));
    try {
      const main = join(base, "main"),
        one = join(base, "one two"),
        two = join(base, "ação");
      mkdirSync(main);
      const git = (...args: string[]) =>
        execFileSync("git", ["-C", main, "-c", "user.name=t", "-c", "user.email=t@t", ...args], {
          encoding: "utf8",
          stdio: "pipe",
          env,
        });
      git("init", "-q", "-b", "main");
      git("commit", "-q", "--allow-empty", "-m", "root");
      git("worktree", "add", "-q", "-b", "feat/one", one);
      git("worktree", "add", "-q", "--detach", two);
      const list = parseWorktrees(git(...WORKTREE_ARGS), one);
      const row = (path: string) => list.filter((w) => w.path === path).map((w) => [w.branch, w.main, w.current]);
      assert.equal(list.length, 3);
      assert.deepEqual(list[0]?.path, main);
      assert.deepEqual(
        [row(main), row(one), row(two)],
        [[["main", true, false]], [["feat/one", false, true]], [[undefined, false, false]]],
      );
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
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

  it("real git refuses an untracked file, then removes it with force", () => {
    const env = { ...process.env, LC_ALL: "C", GIT_TERMINAL_PROMPT: "0" };
    const base = realpathSync(mkdtempSync(join(tmpdir(), "wt-")));
    try {
      const main = join(base, "main"),
        linked = join(base, "linked");
      mkdirSync(main);
      const git = (dir: string, ...args: string[]) =>
        spawnSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { encoding: "utf8", env });
      git(main, "init", "-q", "-b", "main");
      git(main, "commit", "-q", "--allow-empty", "-m", "root");
      git(main, "worktree", "add", "-q", "-b", "feat", linked);
      writeFileSync(join(linked, "scratch.txt"), "x\n");
      const refused = git(main, ...removeArgs(linked, false));
      assert.notEqual(refused.status, 0);
      assert.equal(hasChanges(refused.stderr), true);
      assert.equal(changedFileCount(git(linked, "status", "--porcelain").stdout), 1);
      const forced = git(main, ...removeArgs(linked, true));
      assert.equal(forced.status, 0, forced.stderr);
      assert.equal(parseWorktrees(git(main, ...WORKTREE_ARGS).stdout, main).length, 1);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});

describe("worktree count and exact paths", () => {
  const env = { ...process.env, LC_ALL: "C", GIT_TERMINAL_PROMPT: "0" };
  const repo = (base: string) => {
    const main = join(base, "main");
    mkdirSync(main);
    const git = (dir: string, ...args: string[]) =>
      execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args], {
        encoding: "utf8",
        stdio: "pipe",
        env,
      });
    git(main, "init", "-q", "-b", "main");
    git(main, "commit", "-q", "--allow-empty", "-m", "root");
    return { main, git };
  };

  it("builds the count arguments with every untracked file and the folder", () => {
    assert.deepEqual(changedFilesArgs("/p/x"), ["-C", "/p/x", "status", "--porcelain", "--untracked-files=all"]);
  });

  it("real git: three new files in a new folder count as three", () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "wt-")));
    try {
      const { main, git } = repo(base);
      const linked = join(base, "linked");
      git(main, "worktree", "add", "-q", "-b", "feat", linked);
      mkdirSync(join(linked, "d"));
      for (const f of ["a", "b", "c"]) writeFileSync(join(linked, "d", f), "x\n");
      assert.equal(changedFileCount(git(main, ...changedFilesArgs(linked))), 3);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("real git: a worktree path with a newline is read exactly", () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "wt-")));
    try {
      const { main, git } = repo(base);
      const odd = join(base, "one\ntwo");
      git(main, "worktree", "add", "-q", "--detach", odd);
      const list = parseWorktrees(git(main, ...WORKTREE_ARGS), main);
      assert.deepEqual(
        list.map((w) => w.path),
        [main, odd],
      );
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});
