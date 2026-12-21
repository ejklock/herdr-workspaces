import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PROGRESS_ARGS, progressChip, progressOf } from "../../src/list/progress.ts";

/** The three `--git-path` lines git prints for the state files under `dir`. */
const paths = (dir: string): string =>
  [`${dir}/MERGE_HEAD`, `${dir}/CHERRY_PICK_HEAD`, `${dir}/REVERT_HEAD`].join("\n") + "\n";
const listing = (dir: string, ...names: string[]): string =>
  names.map((n) => `${dir}/${n}`).join("\n") + (names.length ? "\n" : "");

describe("operation in progress", () => {
  it("is none when no state file is listed", () => {
    assert.equal(progressOf(paths(".git"), ""), undefined);
  });

  it("names a cherry-pick from its file alone", () => {
    assert.equal(progressOf(paths(".git"), listing(".git", "CHERRY_PICK_HEAD")), "cherry-pick");
  });

  it("names a revert from its file alone", () => {
    assert.equal(progressOf(paths(".git"), listing(".git", "REVERT_HEAD")), "revert");
  });

  it("prefers a merge over a cherry-pick", () => {
    assert.equal(progressOf(paths(".git"), listing(".git", "MERGE_HEAD", "CHERRY_PICK_HEAD")), "merge");
  });

  it("prefers a cherry-pick over a revert", () => {
    assert.equal(progressOf(paths(".git"), listing(".git", "CHERRY_PICK_HEAD", "REVERT_HEAD")), "cherry-pick");
  });

  it("matches the absolute paths of a linked worktree and a missing trailing newline", () => {
    const dir = "/repo/.git/worktrees/w";
    assert.equal(progressOf(paths(dir), listing(dir, "REVERT_HEAD").trimEnd()), "revert");
    assert.equal(progressOf(paths(dir).trimEnd(), listing(dir, "REVERT_HEAD")), "revert");
  });

  it("is none when git printed fewer than three paths", () => {
    assert.equal(progressOf(".git/MERGE_HEAD\n", listing(".git", "MERGE_HEAD")), undefined);
    assert.equal(progressOf("", listing(".git", "MERGE_HEAD")), undefined);
  });

  it("ignores a listed path that is not one of the three", () => {
    assert.equal(progressOf(paths(".git"), ".git/MERGE_HEAD_OTHER\n.git/ORIG_HEAD\n"), undefined);
  });

  it("reads the paths with one git-path call for the three files", () => {
    assert.deepEqual(PROGRESS_ARGS, [
      "rev-parse",
      "--git-path",
      "MERGE_HEAD",
      "--git-path",
      "CHERRY_PICK_HEAD",
      "--git-path",
      "REVERT_HEAD",
    ]);
  });

  it("labels each kind and tells how to finish it", () => {
    assert.equal(progressChip("merge").label, "Merging");
    assert.equal(progressChip("cherry-pick").label, "Cherry-picking");
    assert.equal(progressChip("revert").label, "Reverting");
    assert.match(progressChip("merge").tooltip, /git merge --abort/);
    assert.match(progressChip("cherry-pick").tooltip, /git cherry-pick --abort/);
    assert.match(progressChip("revert").tooltip, /git revert --abort/);
    for (const kind of ["merge", "cherry-pick", "revert"] as const)
      assert.match(progressChip(kind).tooltip, /resolve the conflicts and commit/i);
  });

  it("finds a cherry-pick left by a conflict in a real repository", () => {
    const dir = mkdtempSync(join(tmpdir(), "progress-"));
    try {
      const git = (...args: string[]) =>
        spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-C", dir, ...args], { encoding: "utf8" });
      const file = join(dir, "f");
      git("init", "-q", "-b", "main");
      writeFileSync(file, "a\n");
      git("add", "f");
      git("commit", "-q", "-m", "base");
      git("checkout", "-q", "-b", "side");
      writeFileSync(file, "side\n");
      git("commit", "-q", "-am", "side");
      git("checkout", "-q", "main");
      writeFileSync(file, "main\n");
      git("commit", "-q", "-am", "main");
      assert.notEqual(git("cherry-pick", "side").status, 0);
      const printed = git(...PROGRESS_ARGS).stdout;
      const existing = spawnSync("ls", ["-d", "--", ...printed.split("\n").filter(Boolean)], {
        cwd: dir,
        encoding: "utf8",
      });
      assert.notEqual(existing.status, 0);
      assert.equal(progressOf(printed, existing.stdout), "cherry-pick");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
