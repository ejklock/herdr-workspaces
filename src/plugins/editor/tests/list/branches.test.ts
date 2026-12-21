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
  applyPlan,
  checkoutPlan,
  conflictNote,
  mergeConflictNote,
  mergePlan,
  renamePlan,
  stoppedOnConflict,
  createPlan,
  deletePlan,
  notFullyMerged,
  unmergedCountArgs,
  groupBranches,
  headLabel,
  isFolded,
  parseBranches,
  rowCounts,
  switchPlan,
  toggleFolded,
  type Branch,
} from "../../src/list/branches.ts";

const line = (head: string, ref: string, upstream = "", track = "") => [head, ref, upstream, track].join("\t");
const out = (...lines: string[]) => lines.join("\n") + "\n";
const local = (name: string, current = false): Branch => ({ name, short: name, current, gone: false });
const remote = (name: string): Branch => ({
  name,
  short: name.slice(name.indexOf("/") + 1),
  remote: name.slice(0, name.indexOf("/")),
  current: false,
  gone: false,
});

describe("branch list", () => {
  it("parses the current branch with its upstream two ahead and one behind", () => {
    const [b] = parseBranches(out(line("*", "refs/heads/main", "origin/main", "[ahead 2, behind 1]")));
    assert.deepEqual(b, {
      name: "main",
      short: "main",
      current: true,
      upstream: "origin/main",
      ahead: 2,
      behind: 1,
      gone: false,
    });
  });

  it("reads ahead only and behind only", () => {
    const [a, b] = parseBranches(
      out(line(" ", "refs/heads/a", "origin/a", "[ahead 3]"), line(" ", "refs/heads/b", "origin/b", "[behind 4]")),
    );
    assert.deepEqual([a?.ahead, a?.behind, b?.ahead, b?.behind], [3, 0, 0, 4]);
  });

  it("gives a branch without an upstream no counts", () => {
    const [b] = parseBranches(out(line(" ", "refs/heads/dev")));
    assert.deepEqual(b, { name: "dev", short: "dev", current: false, gone: false });
  });

  it("flags a gone upstream without counts", () => {
    const [b] = parseBranches(out(line(" ", "refs/heads/old", "origin/old", "[gone]")));
    assert.deepEqual(b, { name: "old", short: "old", current: false, upstream: "origin/old", gone: true });
  });

  it("gives a branch in sync with its upstream zero counts", () => {
    const [b] = parseBranches(out(line(" ", "refs/heads/s", "origin/s", "")));
    assert.deepEqual([b?.ahead, b?.behind, b?.gone], [0, 0, false]);
  });

  it("keeps a name with a slash and unicode", () => {
    const [b] = parseBranches(out(line(" ", "refs/heads/feat/añadir-ü")));
    assert.equal(b?.name, "feat/añadir-ü");
  });

  it("skips the remote HEAD and keeps two remotes", () => {
    const branches = parseBranches(
      out(line(" ", "refs/remotes/origin/HEAD"), line(" ", "refs/remotes/origin/x"), line(" ", "refs/remotes/fork/y")),
    );
    assert.deepEqual(
      branches.map((b) => [b.name, b.remote, b.short]),
      [
        ["origin/x", "origin", "x"],
        ["fork/y", "fork", "y"],
      ],
    );
  });

  it("gives no branches for empty output", () => {
    assert.deepEqual(parseBranches(""), []);
  });

  it("skips a malformed line without throwing", () => {
    const branches = parseBranches(out("garbage", line(" ", "refs/tags/v1"), line(" ", "refs/heads/ok")));
    assert.deepEqual(
      branches.map((b) => b.name),
      ["ok"],
    );
  });

  it("names the current branch, or the short sha when detached", () => {
    assert.equal(headLabel([local("main", true)], "abc1234"), "main");
    assert.equal(headLabel([local("main")], "abc1234"), "detached at abc1234");
    assert.equal(headLabel([], undefined), undefined);
  });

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

describe("branch groups", () => {
  it("puts plain names on top and folds the part before the first slash", () => {
    const { top, folders } = groupBranches([local("fix/c"), local("feat/b"), local("main"), local("feat/a")]);
    assert.deepEqual(
      top.map((b) => b.name),
      ["main"],
    );
    assert.deepEqual(
      folders.map((f) => [f.name, f.branches.map((e) => e.label)]),
      [
        ["feat", ["a", "b"]],
        ["fix", ["c"]],
      ],
    );
  });

  it("keeps the rest of a nested name under its folder", () => {
    const { folders } = groupBranches([local("feat/x/y")]);
    assert.deepEqual(
      folders.map((f) => [f.name, f.branches.map((e) => e.label)]),
      [["feat", ["x/y"]]],
    );
  });

  it("puts the folder of the current branch first", () => {
    const { folders } = groupBranches([local("feat/a"), local("fix/c", true)]);
    assert.deepEqual(
      folders.map((f) => f.name),
      ["fix", "feat"],
    );
  });

  it("makes one group per remote, sorted, with the names below the remote", () => {
    const { remotes } = groupBranches([remote("origin/b"), remote("fork/z"), remote("origin/a/c")]);
    assert.deepEqual(
      remotes.map((r) => [r.name, r.branches.map((e) => e.label)]),
      [
        ["fork", ["z"]],
        ["origin", ["a/c", "b"]],
      ],
    );
  });

  /** The fastest of three groupings of `count` branches in one folder, in milliseconds. */
  const groupingTime = (count: number): number => {
    const branches = Array.from({ length: count }, (_, i) => local(`feat/b${i}`));
    let best = Infinity;
    for (let run = 0; run < 3; run++) {
      const start = performance.now();
      groupBranches(branches);
      best = Math.min(best, performance.now() - start);
    }
    return best;
  };

  it("groups 20,000 branches of one folder in time that grows linearly", () => {
    groupingTime(2000);
    const small = groupingTime(5000);
    const large = groupingTime(20000);
    assert.ok(large < small * 6 + 50, `20,000 took ${large}ms against ${small}ms for 5,000`);
  });

  it("leaves the input array as it was", () => {
    const input = [local("feat/b"), local("main"), local("feat/a"), remote("origin/x")];
    const copy = [...input];
    groupBranches(input);
    assert.deepEqual(input, copy);
  });
});

describe("branch switch", () => {
  const all = [local("main", true), local("dev"), remote("origin/dev"), remote("origin/new"), remote("origin/main")];

  it("switches to a local branch when the tree is clean", () => {
    assert.deepEqual(switchPlan("", local("dev"), all), { kind: "run", steps: [["switch", "--", "dev"]] });
  });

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

  it("blocks on a modified tracked file and names it", () => {
    assert.deepEqual(switchPlan(" M src/a.ts\0", local("dev"), all), {
      kind: "blocked",
      message: "Commit or stash your changes before switching: src/a.ts",
    });
  });

  it("names the first three of five dirty paths and an ellipsis", () => {
    const status = ["a", "b", "c", "d", "e"].map((p) => ` M ${p}\0`).join("");
    assert.deepEqual(switchPlan(status, local("dev"), all), {
      kind: "blocked",
      message: "Commit or stash your changes before switching: a, b, c…",
    });
  });

  it("switches to a remote branch by its short name when no local one exists", () => {
    assert.deepEqual(switchPlan("", remote("origin/new"), all), { kind: "run", steps: [["switch", "--", "new"]] });
  });

  it("switches to the local branch when a remote branch has one", () => {
    assert.deepEqual(switchPlan("", remote("origin/dev"), all), { kind: "run", steps: [["switch", "--", "dev"]] });
  });

  it("keeps a listed ref named like an option after the separator", () => {
    assert.deepEqual(switchPlan("", local("-x"), [local("main", true)]), {
      kind: "run",
      steps: [["switch", "--", "-x"]],
    });
  });

  it("does nothing for the current branch, dirty or not", () => {
    assert.deepEqual(switchPlan(" M a\0", local("main", true), all), { kind: "none" });
  });

  it("does nothing for the remote branch of the current branch", () => {
    assert.deepEqual(switchPlan("", remote("origin/main"), all), { kind: "none" });
  });
});

describe("create plan", () => {
  const sha = "abc1234def5678abc1234def5678abc1234def56";

  it("creates a branch after checking its name, trimmed", () => {
    assert.deepEqual(createPlan("  dev  "), {
      kind: "run",
      steps: [
        ["check-ref-format", "--branch", "dev"],
        ["switch", "-c", "dev"],
      ],
    });
  });

  it("refuses an empty name and a name starting with a dash before any step", () => {
    assert.deepEqual(createPlan(""), { kind: "refused", message: "Enter a branch name" });
    assert.deepEqual(createPlan("   "), { kind: "refused", message: "Enter a branch name" });
    assert.deepEqual(createPlan("-x"), { kind: "refused", message: "A branch name cannot start with a dash" });
  });

  it("starts the branch at a commit when one is given", () => {
    assert.deepEqual(createPlan("dev", sha), {
      kind: "run",
      steps: [
        ["check-ref-format", "--branch", "dev"],
        ["switch", "-c", "dev", sha],
      ],
    });
  });

  it("refuses the same names when a commit is given", () => {
    assert.deepEqual(createPlan(" ", sha), { kind: "refused", message: "Enter a branch name" });
    assert.deepEqual(createPlan("-x", sha), { kind: "refused", message: "A branch name cannot start with a dash" });
  });
});

describe("checkout plan", () => {
  const sha = "abc1234def5678abc1234def5678abc1234def56";
  const dirty = (...paths: string[]) => paths.map((p) => ` M ${p}\0`).join("");

  it("detaches at the commit when no tracked file has changes", () => {
    assert.deepEqual(checkoutPlan("", sha), { kind: "run", steps: [["switch", "--detach", sha]] });
  });

  it("blocks on one dirty path and names it with the short sha", () => {
    assert.deepEqual(checkoutPlan(dirty("a"), sha), {
      kind: "blocked",
      message: "Commit or stash your changes before checking out abc1234: a",
    });
  });

  it("names three dirty paths without an ellipsis", () => {
    assert.deepEqual(checkoutPlan(dirty("a", "b", "c"), sha), {
      kind: "blocked",
      message: "Commit or stash your changes before checking out abc1234: a, b, c",
    });
  });

  it("names the first three of four dirty paths and an ellipsis", () => {
    assert.deepEqual(checkoutPlan(dirty("a", "b", "c", "d"), sha), {
      kind: "blocked",
      message: "Commit or stash your changes before checking out abc1234: a, b, c…",
    });
  });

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

describe("branch row counts", () => {
  it("gives the behind and the ahead count", () => {
    assert.deepEqual(rowCounts({ ...local("m"), upstream: "origin/m", ahead: 2, behind: 70 }), {
      behind: 70,
      ahead: 2,
    });
  });

  it("gives zero counts for a branch in sync with its upstream", () => {
    assert.deepEqual(rowCounts({ ...local("m"), upstream: "origin/m", ahead: 0, behind: 0 }), { behind: 0, ahead: 0 });
  });

  it("gives none without an upstream", () => {
    assert.equal(rowCounts(local("m")), undefined);
    assert.equal(rowCounts(remote("origin/m")), undefined);
  });

  it("names a gone upstream", () => {
    assert.deepEqual(rowCounts({ ...local("m"), upstream: "origin/m", gone: true }), { gone: true });
  });
});

describe("folded sections", () => {
  it("opens the sections and closes the folders by default", () => {
    assert.equal(isFolded({}, "changes"), false);
    assert.equal(isFolded({}, "branches"), false);
    assert.equal(isFolded({}, "branches/feat"), true);
  });

  it("toggles a section and opens a folder", () => {
    const folded = toggleFolded({}, "branches");
    assert.equal(isFolded(folded, "branches"), true);
    assert.equal(isFolded(toggleFolded(folded, "branches"), "branches"), false);
    assert.equal(isFolded(toggleFolded({}, "branches/feat"), "branches/feat"), false);
  });

  it("ignores a stored value that is not a map of booleans", () => {
    assert.equal(isFolded("x", "branches"), false);
    assert.equal(isFolded({ branches: "yes" }, "branches"), false);
    assert.deepEqual(toggleFolded(null, "branches"), { branches: true });
  });
});

describe("branch delete", () => {
  it("asks git for the merge-checked delete and then for the forced one", () => {
    assert.deepEqual(deletePlan("dev", false), ["branch", "-d", "--", "dev"]);
    assert.deepEqual(deletePlan("dev", true), ["branch", "-D", "--", "dev"]);
  });

  it("keeps a name starting with a dash after the separator", () => {
    assert.deepEqual(deletePlan("-x", false), ["branch", "-d", "--", "-x"]);
  });

  it("recognizes git's refusal of an unmerged branch only", () => {
    assert.equal(notFullyMerged("error: the branch 'dev' is not fully merged"), true);
    assert.equal(notFullyMerged("error: branch 'x' not found."), false);
  });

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
  it("names the branch by its full ref and keeps slashes and dashes intact", () => {
    assert.deepEqual(unmergedCountArgs("dev"), ["rev-list", "--count", "HEAD..refs/heads/dev"]);
    assert.deepEqual(unmergedCountArgs("feat/a-b"), ["rev-list", "--count", "HEAD..refs/heads/feat/a-b"]);
  });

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

describe("apply plan", () => {
  const sha = "abc1234def5678abc1234def5678abc1234def56";
  const dirty = (...paths: string[]) => paths.map((p) => ` M ${p}\0`).join("");

  it("cherry-picks the commit when no tracked file has changes", () => {
    assert.deepEqual(applyPlan("", "cherry-pick", sha), { kind: "run", steps: [["cherry-pick", sha]] });
  });

  it("reverts the commit without opening an editor when no tracked file has changes", () => {
    assert.deepEqual(applyPlan("", "revert", sha), { kind: "run", steps: [["revert", "--no-edit", sha]] });
  });

  it("blocks a cherry-pick and a revert on a dirty path and names it with the short sha", () => {
    assert.deepEqual(applyPlan(dirty("a"), "cherry-pick", sha), {
      kind: "blocked",
      message: "Commit or stash your changes before cherry-picking abc1234: a",
    });
    assert.deepEqual(applyPlan(dirty("a"), "revert", sha), {
      kind: "blocked",
      message: "Commit or stash your changes before reverting abc1234: a",
    });
  });

  it("names the first three of four dirty paths and an ellipsis", () => {
    assert.deepEqual(applyPlan(dirty("a", "b", "c", "d"), "revert", sha), {
      kind: "blocked",
      message: "Commit or stash your changes before reverting abc1234: a, b, c…",
    });
  });
});

describe("apply conflict", () => {
  const sha = "abc1234def5678abc1234def5678abc1234def56";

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

  it("recognizes a conflict line alone and a could-not-revert line alone", () => {
    assert.equal(stoppedOnConflict("CONFLICT (content): Merge conflict in a"), true);
    assert.equal(stoppedOnConflict("error: could not revert 1234567... x"), true);
  });

  it("does not take other refusals for a conflict", () => {
    assert.equal(stoppedOnConflict("error: commit 1234567 is a merge but no -m option was given."), false);
    assert.equal(stoppedOnConflict("fatal: bad revision 'x'"), false);
    assert.equal(stoppedOnConflict(""), false);
    assert.equal(
      stoppedOnConflict(
        "error: The following untracked working tree files would be overwritten by merge:\n\ta\nPlease move or remove them before you merge.\nAborting\nfatal: cherry-pick failed",
      ),
      false,
    );
    assert.equal(
      stoppedOnConflict(
        "The previous cherry-pick is now empty, possibly due to conflict resolution.\nIf you wish to commit it anyway, use:\n\n    git commit --allow-empty\n\nOtherwise, please use 'git cherry-pick --skip'",
      ),
      false,
    );
    assert.equal(
      stoppedOnConflict(
        "error: Your local changes to the following files would be overwritten by merge:\n\ta\nPlease commit your changes or stash them before you merge.\nAborting\nfatal: cherry-pick failed",
      ),
      false,
    );
  });

  it("words the note for a cherry-pick and for a revert with the short sha", () => {
    assert.equal(
      conflictNote("cherry-pick", sha),
      "Cherry-pick of abc1234 stopped on a conflict; resolve the files in the list, then commit.",
    );
    assert.equal(
      conflictNote("revert", sha),
      "Revert of abc1234 stopped on a conflict; resolve the files in the list, then commit.",
    );
  });
});

describe("rename plan", () => {
  it("checks the trimmed new name and then renames the branch", () => {
    assert.deepEqual(renamePlan("dev", "  feat  "), {
      kind: "run",
      steps: [
        ["check-ref-format", "--branch", "feat"],
        ["branch", "-m", "--", "dev", "feat"],
      ],
    });
  });

  it("plans nothing when the name is unchanged, also around spaces", () => {
    assert.deepEqual(renamePlan("dev", "dev"), { kind: "none" });
    assert.deepEqual(renamePlan("dev", " dev "), { kind: "none" });
  });

  it("refuses an empty name and a name that starts with a dash", () => {
    assert.deepEqual(renamePlan("dev", ""), { kind: "refused", message: "Enter a branch name" });
    assert.deepEqual(renamePlan("dev", "-x"), { kind: "refused", message: "A branch name cannot start with a dash" });
  });
});

describe("merge plan", () => {
  const dirtyOf = (...paths: string[]) => paths.map((p) => ` M ${p}\0`).join("");

  it("merges the branch with no editor when no tracked file has changes", () => {
    assert.deepEqual(mergePlan("", "origin/dev"), { kind: "run", steps: [["merge", "--no-edit", "origin/dev"]] });
  });

  it("blocks on a dirty path and names it", () => {
    assert.deepEqual(mergePlan(dirtyOf("a"), "origin/dev"), {
      kind: "blocked",
      message: "Commit or stash your changes before merging origin/dev: a",
    });
  });

  it("names the first three dirty paths and an ellipsis past three", () => {
    assert.deepEqual(mergePlan(dirtyOf("a", "b", "c", "d"), "dev"), {
      kind: "blocked",
      message: "Commit or stash your changes before merging dev: a, b, c…",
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

  it("words the note with the branch name", () => {
    assert.equal(
      mergeConflictNote("dev"),
      "Merge of dev stopped on a conflict; resolve the files in the list, then commit.",
    );
  });

  it("does not take an unknown branch for a conflict", () => {
    assert.equal(stoppedOnConflict("merge: nope - not something we can merge"), false);
  });
});
