import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { failureMessage } from "../../src/kernel/git.ts";
import {
  BRANCH_ARGS,
  DIRTY_ARGS,
  checkoutPlan,
  stoppedOnConflict,
  deletePlan,
  notFullyMerged,
  unmergedCountArgs,
  parseBranches,
  switchPlan,
  type Branch,
} from "../../src/list/branches.ts";
const local = (name: string, current = false): Branch => ({ name, short: name, current, gone: false });
const remote = (name: string): Branch => ({
  name,
  short: name.slice(name.indexOf("/") + 1),
  remote: name.slice(0, name.indexOf("/")),
  current: false,
  gone: false,
});

describe("branch list", () => {
  it("reads what the installed git prints for the argument set", () => {
    const dir = mkdtempSync(join(tmpdir(), "branches-"));
    try {
      const git = (...args: string[]) =>
        execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-C", dir, ...args], {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
        });
      git("init", "-q", "-b", "main");
      writeFileSync(join(dir, "f"), "x");
      git("add", "f");
      git("commit", "-q", "-m", "one");
      git("branch", "feat/ü");
      const branches = parseBranches(git(...BRANCH_ARGS));
      assert.deepEqual(
        branches.map((b) => [b.name, b.current]),
        [
          ["feat/ü", false],
          ["main", true],
        ],
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("branch switch", () => {
  const all = [local("main", true), local("dev"), remote("origin/dev"), remote("origin/new"), remote("origin/main")];

  it("lets untracked files through by asking only for tracked changes", () => {
    const dir = mkdtempSync(join(tmpdir(), "dirty-"));
    try {
      const git = (...args: string[]) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" });
      git("init", "-q");
      writeFileSync(join(dir, "untracked"), "x");
      assert.equal(switchPlan(git(...DIRTY_ARGS), local("dev"), all).kind, "run");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("checkout plan", () => {
  const sha = "abc1234def5678abc1234def5678abc1234def56";

  it("lets untracked files through, since the status read leaves them out", () => {
    const dir = mkdtempSync(join(tmpdir(), "dirty-"));
    try {
      const git = (...args: string[]) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" });
      git("init", "-q");
      writeFileSync(join(dir, "untracked"), "x");
      assert.equal(checkoutPlan(git(...DIRTY_ARGS), sha).kind, "run");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("branch delete", () => {
  it("needs the force step in a real repository for an unmerged branch", () => {
    const dir = mkdtempSync(join(tmpdir(), "delete-"));
    try {
      const git = (...args: string[]) =>
        execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args], {
          encoding: "utf8",
          stdio: "pipe",
          env: { ...process.env, LC_ALL: "C" },
        });
      git("init", "-q", "-b", "main");
      git("commit", "-q", "--allow-empty", "-m", "root");
      git("switch", "-q", "-c", "dev");
      git("commit", "-q", "--allow-empty", "-m", "only on dev");
      git("switch", "-q", "main");
      let message = "";
      try {
        git(...deletePlan("dev", false));
      } catch (e) {
        message = String((e as { stderr?: unknown }).stderr);
      }
      assert.equal(notFullyMerged(message), true);
      assert.equal(git("rev-list", "--count", "HEAD..dev").trim(), "1");
      git(...deletePlan("dev", true));
      assert.equal(git("branch", "--list", "dev").trim(), "");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("unmerged count", () => {
  it("counts the branch's commits when a tag shares its name", () => {
    const dir = mkdtempSync(join(tmpdir(), "count-"));
    try {
      const git = (...args: string[]) =>
        execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args], {
          encoding: "utf8",
          stdio: "pipe",
        });
      git("init", "-q", "-b", "main");
      git("commit", "-q", "--allow-empty", "-m", "root");
      git("tag", "dev");
      git("switch", "-q", "-c", "dev");
      git("commit", "-q", "--allow-empty", "-m", "one");
      git("commit", "-q", "--allow-empty", "-m", "two");
      git("switch", "-q", "main");
      assert.equal(git(...unmergedCountArgs("dev")).trim(), "2");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("apply conflict", () => {
  /** What `gitAt().run` would reject with for `git <args>` failing in `cwd`: trimmed stderr then stdout. */
  const failureOf = (cwd: string, args: string[]): string => {
    try {
      execFileSync("git", args, { cwd, stdio: "pipe", encoding: "utf8", env: { ...process.env, LC_ALL: "C" } });
    } catch (e) {
      const { status, stderr, stdout } = e as { status: number; stderr: string; stdout: string };
      return failureMessage({ code: status, stdout, stderr });
    }
    return "";
  };

  const withRepo = (body: (dir: string, second: string) => void): void => {
    const dir = mkdtempSync(join(tmpdir(), "apply-conflict-"));
    const git = (...args: string[]) =>
      execFileSync("git", args, {
        cwd: dir,
        stdio: "pipe",
        encoding: "utf8",
        env: { ...process.env, LC_ALL: "C" },
      }).trim();
    try {
      git("init", "-q");
      git("config", "user.email", "t@example.com");
      git("config", "user.name", "t");
      git("config", "commit.gpgsign", "false");
      writeFileSync(join(dir, "a"), "base\n");
      git("add", "a");
      git("commit", "-qm", "base");
      writeFileSync(join(dir, "a"), "second\n");
      git("commit", "-qam", "second");
      const second = git("rev-parse", "HEAD");
      writeFileSync(join(dir, "a"), "third\n");
      git("commit", "-qam", "third");
      body(dir, second);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it("recognizes the output of a real revert --no-edit that conflicts", () => {
    withRepo((dir, second) => assert.equal(stoppedOnConflict(failureOf(dir, ["revert", "--no-edit", second])), true));
  });

  it("recognizes the output of a real cherry-pick that conflicts", () => {
    withRepo((dir, second) => {
      execFileSync("git", ["reset", "-q", "--hard", "HEAD~2"], { cwd: dir });
      execFileSync("git", ["switch", "-qc", "other"], { cwd: dir });
      writeFileSync(join(dir, "a"), "other\n");
      execFileSync("git", ["commit", "-qam", "other"], {
        cwd: dir,
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: "t",
          GIT_AUTHOR_EMAIL: "t@example.com",
          GIT_COMMITTER_NAME: "t",
          GIT_COMMITTER_EMAIL: "t@example.com",
        },
      });
      assert.equal(stoppedOnConflict(failureOf(dir, ["cherry-pick", second])), true);
    });
  });
});

describe("merge conflict", () => {
  const mergeFailure = (cwd: string, args: string[]): string => {
    try {
      execFileSync("git", args, { cwd, stdio: "pipe", encoding: "utf8", env: { ...process.env, LC_ALL: "C" } });
    } catch (e) {
      const { status, stderr, stdout } = e as { status: number; stderr: string; stdout: string };
      return failureMessage({ code: status, stdout, stderr });
    }
    return "";
  };

  it("recognizes the output of a real merge that conflicts", () => {
    const dir = mkdtempSync(join(tmpdir(), "merge-conflict-"));
    const git = (...args: string[]) =>
      execFileSync("git", args, {
        cwd: dir,
        stdio: "pipe",
        encoding: "utf8",
        env: { ...process.env, LC_ALL: "C" },
      }).trim();
    try {
      git("init", "-q", "-b", "main");
      git("config", "user.email", "t@example.com");
      git("config", "user.name", "t");
      git("config", "commit.gpgsign", "false");
      writeFileSync(join(dir, "a"), "base\n");
      git("add", "a");
      git("commit", "-qm", "base");
      git("switch", "-qc", "dev");
      writeFileSync(join(dir, "a"), "dev\n");
      git("commit", "-qam", "dev");
      git("switch", "-q", "main");
      writeFileSync(join(dir, "a"), "main\n");
      git("commit", "-qam", "main");
      assert.equal(stoppedOnConflict(mergeFailure(dir, ["merge", "--no-edit", "dev"])), true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
