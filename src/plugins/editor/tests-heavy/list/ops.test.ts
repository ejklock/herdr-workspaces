import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { stageFiles, unstageFiles, stageAll, unstageAll, commitChanges } from "../../src/list/ops.ts";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitAt } from "../../src/kernel/git.ts";
import { STATUS_ARGS, splitChanges } from "../../src/list/status.ts";
import type { Exec } from "@herdr-ade/kernel";

describe("staging with git", () => {
  const spawn: Exec = async (command, args = [], options) => {
    const r = spawnSync(command, args, {
      cwd: options?.cwd,
      encoding: "utf8",
      env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" },
    });
    return { code: r.status ?? 1, stdout: r.stdout, stderr: r.stderr };
  };

  /** Runs the body in a fresh repository with no commits, removing its directory after. */
  async function inRepo(body: (dir: string, git: (...args: string[]) => string) => Promise<void>): Promise<void> {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "staging-")));
    const git = (...args: string[]): string =>
      execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args], {
        encoding: "utf8",
        stdio: "pipe",
        env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" },
      });
    try {
      git("init", "-q", "-b", "main");
      await body(dir, git);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  const model = async (dir: string) => {
    const status = await gitAt(spawn, dir, null).read(STATUS_ARGS);
    return splitChanges(status.stdout, {}, {}, {}, 1000);
  };
  const paths = (files: { path: string }[]): string[] => files.map((f) => f.path);

  it("stages all and unstages all with no commits, the files ending untracked again", async () => {
    await inRepo(async (dir, git) => {
      writeFileSync(join(dir, "a.txt"), "a\n");
      writeFileSync(join(dir, "b.txt"), "b\n");
      await stageAll(spawn, dir, null);
      assert.equal(git("status", "--porcelain"), "A  a.txt\nA  b.txt\n");
      await unstageAll(spawn, dir, null);
      assert.equal(git("status", "--porcelain"), "?? a.txt\n?? b.txt\n");
    });
  });

  it("moves a modified and an untracked file to staged and one back to changes", async () => {
    await inRepo(async (dir, git) => {
      writeFileSync(join(dir, "m.txt"), "one\n");
      git("add", "-A");
      git("commit", "-q", "-m", "first");
      writeFileSync(join(dir, "m.txt"), "two\n");
      writeFileSync(join(dir, "n.txt"), "new\n");
      assert.deepEqual(paths((await model(dir)).changes), ["m.txt", "n.txt"]);
      await stageFiles(spawn, dir, null, ["m.txt", "n.txt"]);
      const staged = await model(dir);
      assert.deepEqual([paths(staged.staged), paths(staged.changes)], [["m.txt", "n.txt"], []]);
      await unstageFiles(spawn, dir, null, ["n.txt"]);
      const back = await model(dir);
      assert.deepEqual([paths(back.staged), paths(back.changes)], [["m.txt"], ["n.txt"]]);
    });
  });

  it("stages a path with a glob character or a pathspec magic prefix literally, only that file", async () => {
    await inRepo(async (dir, git) => {
      for (const name of ["s*", "s1", ":(top)m", "m"]) writeFileSync(join(dir, name), "x\n");
      await stageFiles(spawn, dir, null, ["s*", ":(top)m"]);
      assert.equal(git("status", "--porcelain", "-z"), "A  :(top)m\0A  s*\0?? m\0?? s1\0");
    });
  });

  it("unstage keeps a merge: unstaging the staged paths leaves a conflict and MERGE_HEAD alone", async () => {
    await inRepo(async (dir, git) => {
      writeFileSync(join(dir, "c"), "base\n");
      git("add", "-A");
      git("commit", "-q", "-m", "base");
      git("switch", "-q", "-c", "other");
      writeFileSync(join(dir, "c"), "other\n");
      writeFileSync(join(dir, "n"), "new\n");
      git("add", "-A");
      git("commit", "-q", "-m", "other");
      git("switch", "-q", "main");
      writeFileSync(join(dir, "c"), "main\n");
      git("commit", "-q", "-am", "main");
      assert.throws(() => git("merge", "--no-edit", "other"));
      assert.equal(git("status", "--porcelain"), "UU c\nA  n\n");
      await unstageFiles(spawn, dir, null, ["n"]);
      assert.equal(git("status", "--porcelain"), "UU c\n?? n\n");
      assert.equal(existsSync(join(dir, ".git", "MERGE_HEAD")), true);
    });
  });

  it("concludes an ours merge: with no file listed the commit still makes a two-parent merge", async () => {
    await inRepo(async (dir, git) => {
      git("config", "user.name", "t");
      git("config", "user.email", "t@t");
      writeFileSync(join(dir, "c"), "base\n");
      git("add", "-A");
      git("commit", "-q", "-m", "base");
      git("switch", "-q", "-c", "other");
      writeFileSync(join(dir, "c"), "other\n");
      git("commit", "-q", "-am", "other");
      git("switch", "-q", "main");
      writeFileSync(join(dir, "c"), "main\n");
      git("commit", "-q", "-am", "main");
      assert.throws(() => git("merge", "--no-edit", "other"));
      git("checkout", "--ours", "--", "c");
      git("add", "c");
      assert.equal(git("status", "--porcelain"), "");
      assert.equal(existsSync(join(dir, ".git", "MERGE_HEAD")), true);
      await commitChanges(spawn, dir, null, "merge other");
      assert.equal(git("log", "-1", "--format=%P").trim().split(" ").length, 2);
      assert.equal(existsSync(join(dir, ".git", "MERGE_HEAD")), false);
    });
  });
});
