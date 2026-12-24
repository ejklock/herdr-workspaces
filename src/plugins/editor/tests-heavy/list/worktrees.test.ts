import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  WORKTREE_ARGS,
  changedFileCount,
  changedFilesArgs,
  hasChanges,
  parseWorktrees,
  removeArgs,
} from "../../src/list/worktrees.ts";

describe("worktree list parser", () => {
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

describe("worktree open", () => {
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
