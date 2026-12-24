import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  STASH_LIST_ARGS,
  parseStashes,
  stashApplyArgs,
  stashApplyNoIndexArgs,
  stashDropArgs,
  stashFilesArgs,
  stashPopArgs,
  stashPushArgs,
  stashRevArgs,
  indexRefused,
  sameStash,
} from "../../src/list/stashes.ts";

/** A throwaway repository with one commit and a helper that runs git in it, under an empty HOME. */
function withRepo(body: (git: (...args: string[]) => string, dir: string) => void): void {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "stash-")));
  const env = { ...process.env, LC_ALL: "C", GIT_TERMINAL_PROMPT: "0", HOME: base, GIT_CONFIG_NOSYSTEM: "1" };
  const dir = join(base, "repo");
  const git = (...args: string[]): string =>
    execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args], {
      encoding: "utf8",
      stdio: "pipe",
      env,
    });
  try {
    execFileSync("git", ["init", "-q", "-b", "main", dir], { env, stdio: "pipe" });
    writeFileSync(join(dir, "a.txt"), "0\n");
    git("add", "a.txt");
    git("commit", "-q", "-m", "root");
    body(git, dir);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}

describe("stash list parser", () => {
  it("reads real git: two pushes give two entries, newest first", () => {
    withRepo((git, dir) => {
      writeFileSync(join(dir, "a.txt"), "1\n");
      git("stash", "push", "-m", "first one");
      writeFileSync(join(dir, "a.txt"), "2\n");
      git("stash", "push", "-m", "second: ação");
      const list = parseStashes(git(...STASH_LIST_ARGS));
      assert.deepEqual(
        list.map((s) => [s.ref, s.message]),
        [
          ["stash@{0}", "On main: second: ação"],
          ["stash@{1}", "On main: first one"],
        ],
      );
      assert.deepEqual(
        list.map((s) => s.sha),
        [git("rev-parse", "stash@{0}").trim(), git("rev-parse", "stash@{1}").trim()],
      );
    });
  });
});

describe("stash actions", () => {
  it("real git: a later push shifts the indexes and the check refuses the old stash@{0}", () => {
    withRepo((git, dir) => {
      writeFileSync(join(dir, "a.txt"), "1\n");
      git("stash", "push", "-m", "one");
      const listed = parseStashes(git(...STASH_LIST_ARGS))[0]!;
      assert.equal(sameStash(listed.sha, git(...stashRevArgs(listed.ref))), true);
      writeFileSync(join(dir, "a.txt"), "2\n");
      git("stash", "push", "-m", "two");
      assert.equal(sameStash(listed.sha, git(...stashRevArgs(listed.ref))), false);
      assert.equal(sameStash(listed.sha, git("rev-parse", "stash@{1}")), true);
    });
  });

  it("real git: push with an untracked file, then pop restores it", () => {
    withRepo((git, dir) => {
      writeFileSync(join(dir, "new.txt"), "hello\n");
      git(...stashPushArgs("with untracked"));
      assert.equal(existsSync(join(dir, "new.txt")), false);
      const [s] = parseStashes(git(...STASH_LIST_ARGS));
      assert.deepEqual(
        git(...stashFilesArgs(s!.sha))
          .split("\n")
          .filter(Boolean),
        ["new.txt"],
      );
      git(...stashPopArgs(s!.ref));
      assert.equal(readFileSync(join(dir, "new.txt"), "utf8"), "hello\n");
      assert.equal(git(...STASH_LIST_ARGS), "");
    });
  });

  it("real git: apply by sha keeps the stash, drop removes it", () => {
    withRepo((git, dir) => {
      writeFileSync(join(dir, "a.txt"), "1\n");
      git("stash", "push", "-m", "keep");
      const [s] = parseStashes(git(...STASH_LIST_ARGS));
      git(...stashApplyArgs(s!.sha));
      assert.equal(readFileSync(join(dir, "a.txt"), "utf8"), "1\n");
      assert.equal(parseStashes(git(...STASH_LIST_ARGS)).length, 1);
      git("checkout", "--", "a.txt");
      git(...stashDropArgs(s!.ref));
      assert.deepEqual(parseStashes(git(...STASH_LIST_ARGS)), []);
    });
  });
});

describe("stash restore without the index", () => {
  it("real git: a staged change that conflicts is refused with --index and applies without it, keeping the stash", () => {
    withRepo((git, dir) => {
      writeFileSync(join(dir, "b.txt"), "0\n");
      git("add", "b.txt");
      git("commit", "-q", "-m", "b");
      writeFileSync(join(dir, "b.txt"), "1\n");
      git("add", "b.txt");
      git("stash", "push", "-m", "staged");
      writeFileSync(join(dir, "b.txt"), "2\n");
      git("add", "b.txt");
      git("commit", "-q", "-m", "other b");
      const [s] = parseStashes(git(...STASH_LIST_ARGS));
      let refusal = "";
      try {
        git(...stashApplyArgs(s!.sha));
      } catch (e) {
        refusal = String((e as { stderr?: unknown }).stderr ?? e);
      }
      assert.equal(indexRefused(refusal), true);
      try {
        git(...stashApplyNoIndexArgs(s!.sha));
      } catch {
        /* a conflict exits non-zero and still leaves its markers */
      }
      assert.match(readFileSync(join(dir, "b.txt"), "utf8"), /<<<<<<<|^1$/m);
      assert.equal(parseStashes(git(...STASH_LIST_ARGS)).length, 1);
    });
  });
});
