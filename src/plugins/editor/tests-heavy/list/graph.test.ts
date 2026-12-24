import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  aheadCountArgs,
  graphArgs,
  headArgs,
  layoutGraph,
  parseGraph,
  resetArgs,
  safetyStashArgs,
  sameHead,
  savableChangesArgs,
  type Commit,
} from "../../src/list/graph.ts";

/** A throwaway repository under an empty HOME with a helper that runs git in it. */
function withRepo(body: (git: (...args: string[]) => string, dir: string) => void): void {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "graph-")));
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
    body(git, dir);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}

describe("graph log", () => {
  it("reads real git: a branch, a merge and a stash in topo order, with no stash commit", () => {
    withRepo((git, dir) => {
      const commit = (file: string, subject: string): void => {
        writeFileSync(join(dir, file), `${subject}\n`);
        git("add", file);
        git("commit", "-q", "-m", subject);
      };
      commit("a.txt", "root");
      git("tag", "v1");
      git("switch", "-q", "-c", "side");
      commit("s.txt", "side ação");
      git("switch", "-q", "main");
      commit("m.txt", "main work");
      git("merge", "-q", "--no-ff", "side", "-m", "merge side");
      writeFileSync(join(dir, "a.txt"), "changed\n");
      git("stash", "push", "-q");
      const commits = parseGraph(git(...graphArgs()));
      const at = (subject: string): Commit | undefined => commits.find((c) => c.subject === subject);
      assert.equal(commits.length, 4);
      assert.deepEqual([commits[0]?.subject, commits[3]?.subject], ["merge side", "root"]);
      assert.deepEqual(commits[0]?.parents, [at("main work")?.sha, at("side ação")?.sha]);
      assert.deepEqual(commits[0]?.labels, [{ kind: "head", name: "main" }]);
      assert.deepEqual(at("side ação")?.labels, [{ kind: "local", name: "side" }]);
      assert.deepEqual(at("root")?.labels, [{ kind: "tag", name: "v1" }]);
      assert.deepEqual(
        commits.map((c) => c.author),
        ["t", "t", "t", "t"],
      );
      const rows = layoutGraph(commits);
      assert.equal(rows[0]?.bottom.length, 2);
      assert.equal(rows[0]?.head, true);
    });
  });

  it("reads real git: a repository with no commits gives none without the unborn HEAD", () => {
    withRepo((git) => {
      assert.deepEqual(parseGraph(git(...graphArgs(1, false))), []);
    });
  });

  it("reads real git: notes and stashes add no rows and a detached HEAD's commit stays", () => {
    withRepo((git, dir) => {
      const commit = (file: string, subject: string): void => {
        writeFileSync(join(dir, file), `${subject}\n`);
        git("add", file);
        git("commit", "-q", "-m", subject);
      };
      commit("a.txt", "first");
      git("notes", "add", "-m", "a note");
      git("branch", "topic");
      commit("b.txt", "second");
      writeFileSync(join(dir, "a.txt"), "changed\n");
      git("stash", "push", "-q");
      git("switch", "-q", "--detach", "HEAD");
      commit("c.txt", "detached work");
      const subjects = parseGraph(git(...graphArgs())).map((c) => c.subject);
      assert.deepEqual([...subjects].sort(), ["detached work", "first", "second"]);
    });
  });
});

describe("graph reset commands", () => {
  const commitFile = (git: (...args: string[]) => string, dir: string, file: string, text: string): string => {
    writeFileSync(join(dir, file), text);
    git("add", file);
    git("commit", "-q", "-m", text);
    return git("rev-parse", "HEAD").trim();
  };

  it("reads real git: a file named HEAD does not hide a detached commit from the graph", () => {
    withRepo((git, dir) => {
      commitFile(git, dir, "HEAD", "first");
      git("switch", "-q", "--detach", "HEAD");
      commitFile(git, dir, "b.txt", "detached work");
      const subjects = parseGraph(git(...graphArgs())).map((c) => c.subject);
      assert.deepEqual([...subjects].sort(), ["detached work", "first"]);
    });
  });

  it("reads real git: a mixed reset keeps the changes of the commits it drops in the tree", () => {
    withRepo((git, dir) => {
      const first = commitFile(git, dir, "a.txt", "one");
      commitFile(git, dir, "b.txt", "two");
      commitFile(git, dir, "c.txt", "three");
      assert.equal(git(...aheadCountArgs(first)).trim(), "2");
      git(...resetArgs("mixed", first));
      assert.equal(git("rev-parse", "HEAD").trim(), first);
      assert.match(git("status", "--porcelain"), /\?\? b\.txt[\s\S]*\?\? c\.txt/);
    });
  });

  it("reads real git: a hard reset discards a tracked change and keeps an untracked file", () => {
    withRepo((git, dir) => {
      const first = commitFile(git, dir, "a.txt", "one");
      commitFile(git, dir, "b.txt", "two");
      writeFileSync(join(dir, "a.txt"), "edited");
      writeFileSync(join(dir, "loose.txt"), "keep");
      assert.equal(
        git(...savableChangesArgs())
          .trim()
          .split("\n").length,
        2,
      );
      git(...resetArgs("hard", first));
      assert.equal(readFileSync(join(dir, "a.txt"), "utf8"), "one");
      assert.equal(readFileSync(join(dir, "loose.txt"), "utf8"), "keep");
      assert.equal(git("rev-parse", "HEAD").trim(), first);
    });
  });
});

describe("graph safety stash", () => {
  it("safety stash reads real git: the files a hard reset would overwrite come back from the stash, ignored files do not", () => {
    withRepo((git, dir) => {
      const write = (file: string, text: string): void => {
        mkdirSync(dirname(join(dir, file)), { recursive: true });
        writeFileSync(join(dir, file), text);
      };
      write("one", "one");
      git("add", "one");
      git("commit", "-q", "-m", "one");
      for (const file of ["dir", "foo", "d2/foo", "env"]) {
        write(file, "tracked");
        git("add", file);
      }
      git("commit", "-q", "-m", "two");
      const two = git("rev-parse", "HEAD").trim();
      git("rm", "-q", "dir", "foo", "d2/foo", "env");
      write(".gitignore", "env\n");
      git("add", ".gitignore");
      git("commit", "-q", "-m", "three");
      const three = git("rev-parse", "HEAD").trim();
      write("dir/foo", "mine");
      write("foo", "mine");
      write("d2", "mine");
      write("env", "mine");
      write("one", "edited");
      assert.equal(
        git(...savableChangesArgs())
          .trim()
          .split("\n").length,
        4,
      );

      git(...safetyStashArgs(two.slice(0, 7)));
      git(...resetArgs("hard", two));
      assert.equal(git("stash", "list", "--format=%s").trim(), `On main: before reset to ${two.slice(0, 7)}`);
      assert.equal(readFileSync(join(dir, "dir"), "utf8"), "tracked");
      git("reset", "-q", "--hard", three);
      git("stash", "pop", "-q");
      assert.equal(readFileSync(join(dir, "dir/foo"), "utf8"), "mine");
      assert.equal(readFileSync(join(dir, "foo"), "utf8"), "mine");
      assert.equal(readFileSync(join(dir, "d2"), "utf8"), "mine");
      assert.equal(readFileSync(join(dir, "one"), "utf8"), "edited");
      assert.equal(existsSync(join(dir, "env")), false);
    });
  });
});

describe("graph head moved check", () => {
  it("head moved check reads real git: a new commit makes the old head refuse", () => {
    withRepo((git, dir) => {
      writeFileSync(join(dir, "a.txt"), "one");
      git("add", "a.txt");
      git("commit", "-q", "-m", "one");
      const old = git(...headArgs()).trim();
      assert.equal(sameHead(old, git(...headArgs())), true);
      writeFileSync(join(dir, "b.txt"), "two");
      git("add", "b.txt");
      git("commit", "-q", "-m", "two");
      assert.equal(sameHead(old, git(...headArgs())), false);
    });
  });
});
