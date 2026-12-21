import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  HeadMoved,
  loadChanges,
  StashChanged,
  branchAtBlock,
  checkoutCommit,
  applyCommit,
  createBranchAt,
  mergeBranch,
  renameBranch,
  noteOf,
  restoreFailure,
  restoreIndexed,
  runRequest,
  stageFiles,
  unstageFiles,
  stageAll,
  unstageAll,
  commitChanges,
  stageAllAndCommit,
} from "../../src/list/ops.ts";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { READ_FLAGS, gitAt } from "../../src/kernel/git.ts";
import { STAGED_NUMSTAT_ARGS, STATUS_ARGS, WORKTREE_NUMSTAT_ARGS, splitChanges } from "../../src/list/status.ts";
import type { Exec, ExecResult } from "../../src/kernel/exec.ts";
import { BRANCH_ARGS, DIRTY_ARGS, deletePlan, unmergedCountArgs } from "../../src/list/branches.ts";
import { historyArgs, incomingArgs, outgoingArgs } from "../../src/list/commits.ts";
import { changedFilesArgs, removeArgs } from "../../src/list/worktrees.ts";
import {
  aheadCountArgs,
  currentBranchArgs,
  headArgs,
  resetArgs,
  safetyStashArgs,
  savableChangesArgs,
} from "../../src/list/graph.ts";
import {
  STASH_CHANGED,
  stashApplyArgs,
  stashApplyNoIndexArgs,
  stashDropArgs,
  stashPopArgs,
  stashPopNoIndexArgs,
  stashRevArgs,
} from "../../src/list/stashes.ts";
import { PROGRESS_ARGS } from "../../src/list/progress.ts";
import { stashRestoreProps, type StashTarget } from "../../src/list/confirm.ts";

type Call = { kind: "read" | "run"; args: string[] };

const ok = (stdout = ""): ExecResult => ({ code: 0, stdout, stderr: "" });
const refused = (stderr: string): ExecResult => ({ code: 1, stdout: "", stderr });

/** A fake Exec that records each git call with its kind and answers by the git arguments, else success. */
function fake(answer: (args: string[], kind: "read" | "run") => ExecResult | undefined = () => undefined): {
  exec: Exec;
  calls: Call[];
} {
  const calls: Call[] = [];
  const exec: Exec = async (command, args = []) => {
    const kind = command === "env" ? "run" : "read";
    const git = command === "env" ? args.slice(3) : args.slice(READ_FLAGS.length);
    calls.push({ kind, args: git });
    return answer(git, kind) ?? ok();
  };
  return { exec, calls };
}

const is = (a: string[], b: string[]): boolean => JSON.stringify(a) === JSON.stringify(b);
const root = "/repo",
  on = null;
const runs = (calls: Call[]): string[][] => calls.filter((c) => c.kind === "run").map((c) => c.args);
const reads = (calls: Call[]): string[][] => calls.filter((c) => c.kind === "read").map((c) => c.args);
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

describe("stage ops", () => {
  const CHUNK = 30000;
  const lengthOf = (paths: string[]): number => paths.join(" ").length;
  const pathsOf = (step: string[]): string[] => step.slice(step.indexOf("--") + 1);

  it("stages the working-tree paths with one literal-pathspec add step", async () => {
    const { exec, calls } = fake();
    await stageFiles(exec, root, on, ["a", "b c"]);
    assert.deepEqual(calls, [{ kind: "run", args: ["--literal-pathspecs", "add", "-A", "--", "a", "b c"] }]);
  });

  it("unstages the paths with one literal-pathspec quiet reset step", async () => {
    const { exec, calls } = fake();
    await unstageFiles(exec, root, on, ["a", "b c"]);
    assert.deepEqual(calls, [{ kind: "run", args: ["--literal-pathspecs", "reset", "-q", "--", "a", "b c"] }]);
  });

  it("runs nothing for no paths", async () => {
    const { exec, calls } = fake();
    await stageFiles(exec, root, on, []);
    await unstageFiles(exec, root, on, []);
    assert.deepEqual(calls, []);
  });

  it("stages all with add -A over the whole tree and unstages all with a quiet reset", async () => {
    const { exec, calls } = fake();
    await stageAll(exec, root, on);
    await unstageAll(exec, root, on);
    assert.deepEqual(calls, [
      { kind: "run", args: ["add", "-A", "--", "."] },
      { kind: "run", args: ["reset", "-q"] },
    ]);
  });

  for (const [name, op, verb] of [
    ["stage", stageFiles, "add"],
    ["unstage", unstageFiles, "reset"],
  ] as const) {
    it(`splits the paths of ${name} past 30000 characters into ordered chunks, none dropped or repeated`, async () => {
      const paths = Array.from({ length: 7 }, (_, i) => `${String(i)}${"x".repeat(9999)}`);
      const { exec, calls } = fake();
      await op(exec, root, on, paths);
      const steps = runs(calls);
      assert.ok(steps.length > 1);
      for (const step of steps) {
        assert.ok(step.includes(verb));
        assert.ok(lengthOf(pathsOf(step)) <= CHUNK);
      }
      assert.deepEqual(steps.flatMap(pathsOf), paths);
    });
  }

  it("keeps paths whose joined length is exactly 30000 characters in one step", async () => {
    const paths = ["a".repeat(14999), "b".repeat(15000)];
    const { exec, calls } = fake();
    await stageFiles(exec, root, on, paths);
    assert.deepEqual(runs(calls).map(pathsOf), [paths]);
  });

  it("gives a path longer than the limit a step of its own", async () => {
    const long = "l".repeat(CHUNK + 5);
    const { exec, calls } = fake();
    await stageFiles(exec, root, on, ["a", long, "b"]);
    assert.deepEqual(runs(calls).map(pathsOf), [["a"], [long], ["b"]]);
  });

  it("rejects with git's message at a failing step and never runs the next chunk", async () => {
    const paths = Array.from({ length: 4 }, (_, i) => `${String(i)}${"x".repeat(14999)}`);
    const { exec, calls } = fake(() => refused("fatal: pathspec 'x' did not match any files"));
    await assert.rejects(
      stageFiles(exec, root, on, paths),
      (e) => message(e) === "fatal: pathspec 'x' did not match any files",
    );
    assert.equal(calls.length, 1);
  });

  it("reads no status of its own", async () => {
    const { exec, calls } = fake();
    await stageFiles(exec, root, on, ["a"]);
    await unstageFiles(exec, root, on, ["a"]);
    await stageAll(exec, root, on);
    await unstageAll(exec, root, on);
    assert.deepEqual(reads(calls), []);
  });
});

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

describe("branch delete", () => {
  const action = (force: boolean) => ({ kind: "branch-delete" as const, root, on, name: "feat", force });
  const unmerged = "error: the branch 'feat' is not fully merged";

  it("deletes with one run call and no dialog when git agrees", async () => {
    const { exec, calls } = fake();
    assert.equal(await runRequest(exec, action(false), "main"), undefined);
    assert.deepEqual(calls, [{ kind: "run", args: deletePlan("feat", false) }]);
  });

  it("asks before forcing when git says the branch is not fully merged, counting its commits", async () => {
    const { exec, calls } = fake((a, k) =>
      k === "run" ? refused(unmerged) : is(a, unmergedCountArgs("feat")) ? ok("4\n") : undefined,
    );
    const dialog = await runRequest(exec, action(false), "main");
    assert.equal(dialog?.title, "Force delete feat?");
    assert.match(dialog?.body ?? "", /^4 commits on feat are not in main/);
    assert.deepEqual(dialog?.action, action(true));
    assert.deepEqual(reads(calls), [unmergedCountArgs("feat")]);
  });

  it("rejects with git's message and reads nothing when a forced delete is refused", async () => {
    const { exec, calls } = fake(() => refused(unmerged));
    await assert.rejects(runRequest(exec, action(true), "main"), (e: unknown) => message(e) === unmerged);
    assert.deepEqual(reads(calls), []);
  });

  it("rejects without a count read when git refused for another reason", async () => {
    const { exec, calls } = fake(() => refused("error: branch 'feat' not found"));
    await assert.rejects(runRequest(exec, action(false), "main"), /not found/);
    assert.deepEqual(reads(calls), []);
  });

  it("rejects when the count read fails", async () => {
    const { exec } = fake((_a, k) => (k === "run" ? refused(unmerged) : refused("fatal: bad revision\n")));
    await assert.rejects(runRequest(exec, action(false), "main"), (e: unknown) => message(e) === "fatal: bad revision");
  });
});

describe("worktree remove", () => {
  const action = (force: boolean) => ({ kind: "worktree-remove" as const, root, on, path: "/wt/x", force });
  const dirty = "fatal: '/wt/x' contains modified or untracked files, use --force to delete it";

  it("removes with one run call and no dialog when git agrees", async () => {
    const { exec, calls } = fake();
    assert.equal(await runRequest(exec, action(false), undefined), undefined);
    assert.deepEqual(calls, [{ kind: "run", args: removeArgs("/wt/x", false) }]);
  });

  for (const [files, text] of [
    [0, ""],
    [1, "a\n"],
    [3, "a\nb\nc\n"],
  ] as const) {
    it(`asks before forcing a worktree with changes, counting ${files} changed files`, async () => {
      const { exec, calls } = fake((a, k) =>
        k === "run" ? refused(dirty) : is(a, changedFilesArgs("/wt/x")) ? ok(text) : undefined,
      );
      const dialog = await runRequest(exec, action(false), undefined);
      assert.equal(dialog?.title, "Force remove x?");
      assert.match(
        dialog?.body ?? "",
        new RegExp(`^${files === 1 ? "1 changed file" : `${files} changed files`} in /wt/x`),
      );
      assert.deepEqual(dialog?.action, action(true));
      assert.deepEqual(reads(calls), [changedFilesArgs("/wt/x")]);
    });
  }

  it("rejects a forced remove that git refuses", async () => {
    const { exec, calls } = fake(() => refused(dirty));
    await assert.rejects(runRequest(exec, action(true), undefined), (e: unknown) => message(e) === dirty);
    assert.deepEqual(reads(calls), []);
  });

  it("rejects without a status read when git refused for another reason", async () => {
    const { exec, calls } = fake(() => refused("fatal: '/wt/x' is locked"));
    await assert.rejects(runRequest(exec, action(false), undefined), /is locked/);
    assert.deepEqual(reads(calls), []);
  });
});

describe("hard reset", () => {
  const sha = "abcdef0123456789abcdef0123456789abcdef01",
    head = "1111111111111111111111111111111111111111";
  const choice = (mode: "soft" | "mixed" | "hard") => ({ kind: "reset" as const, root, on, sha, mode });
  const confirmed = { kind: "reset-hard" as const, root, on, sha, head };
  const stash = safetyStashArgs("abcdef0");

  it("runs one reset with the chosen mode for soft and mixed, with no dialog", async () => {
    for (const mode of ["soft", "mixed"] as const) {
      const { exec, calls } = fake();
      assert.equal(await runRequest(exec, choice(mode), undefined), undefined);
      assert.deepEqual(calls, [{ kind: "run", args: resetArgs(mode, sha) }]);
    }
  });

  it("runs no reset for a hard choice and returns the dialog with what the reset costs", async () => {
    const { exec, calls } = fake((a) =>
      is(a, headArgs())
        ? ok(`${head}\n`)
        : is(a, aheadCountArgs(sha))
          ? ok("2\n")
          : is(a, savableChangesArgs())
            ? ok(" M a\n?? b\n")
            : is(a, currentBranchArgs())
              ? ok("\n")
              : undefined,
    );
    const dialog = await runRequest(exec, choice("hard"), undefined);
    assert.equal(dialog?.title, "Hard reset to abcdef0?");
    assert.match(
      dialog?.body ?? "",
      /^2 commits not reachable from abcdef0 leave HEAD\. Your 2 changed and untracked files/,
    );
    assert.deepEqual(dialog?.action, confirmed);
    assert.deepEqual(runs(calls), []);
  });

  it("rejects with the moved-branch error and runs nothing when HEAD is not the dialog's head", async () => {
    const { exec, calls } = fake((a) =>
      is(a, headArgs()) ? ok("2222222222222222222222222222222222222222\n") : undefined,
    );
    await assert.rejects(runRequest(exec, confirmed, undefined), HeadMoved);
    assert.deepEqual(runs(calls), []);
  });

  it("rejects with the moved-branch error when HEAD cannot be read", async () => {
    const { exec, calls } = fake((a) => (is(a, headArgs()) ? refused("fatal") : undefined));
    await assert.rejects(runRequest(exec, confirmed, undefined), HeadMoved);
    assert.deepEqual(runs(calls), []);
  });

  const atHead =
    (changes: string) =>
    (a: string[]): ExecResult | undefined =>
      is(a, headArgs()) ? ok(`${head}\n`) : is(a, savableChangesArgs()) ? ok(changes) : undefined;

  it("runs only the reset when nothing can be saved", async () => {
    const { exec, calls } = fake(atHead(""));
    await runRequest(exec, confirmed, undefined);
    assert.deepEqual(runs(calls), [resetArgs("hard", sha)]);
  });

  it("runs the safety stash and then the reset when changes can be saved", async () => {
    const { exec, calls } = fake(atHead(" M a\n"));
    await runRequest(exec, confirmed, undefined);
    assert.deepEqual(runs(calls), [stash, resetArgs("hard", sha)]);
  });

  it("never runs the reset when the safety stash fails", async () => {
    const { exec, calls } = fake((a, k) =>
      k === "run" && is(a, stash) ? refused("stash failed") : atHead(" M a\n")(a),
    );
    await assert.rejects(runRequest(exec, confirmed, undefined), /stash failed/);
    assert.deepEqual(runs(calls), [stash]);
  });

  it("names the stash when the reset fails after it", async () => {
    const { exec } = fake((a, k) =>
      k === "run" && is(a, resetArgs("hard", sha)) ? refused("reset failed") : atHead(" M a\n")(a),
    );
    await assert.rejects(
      runRequest(exec, confirmed, undefined),
      (e: unknown) => message(e) === 'your changes are in the stash "before reset to abcdef0"; reset failed',
    );
  });

  it("rejects with git's own message when the reset fails and nothing was stashed", async () => {
    const { exec } = fake((a, k) => (k === "run" ? refused("reset failed") : atHead("")(a)));
    await assert.rejects(runRequest(exec, confirmed, undefined), (e: unknown) => message(e) === "reset failed");
  });
});

describe("stash guard", () => {
  const sha = "a".repeat(40),
    ref = "stash@{1}";
  const drop = { kind: "stash-drop" as const, root, on, ref, sha };
  const restore = (pop: boolean) => ({ kind: "stash-restore" as const, root, on, ref, sha, pop });
  const names =
    (found: string) =>
    (a: string[]): ExecResult | undefined =>
      is(a, stashRevArgs(ref)) ? ok(`${found}\n`) : undefined;

  it("rejects a drop when the position names another stash and runs no drop", async () => {
    const { exec, calls } = fake(names("b".repeat(40)));
    await assert.rejects(runRequest(exec, drop, undefined), StashChanged);
    assert.deepEqual(runs(calls), []);
  });

  it("rejects a drop when the position cannot be read", async () => {
    const { exec, calls } = fake((a) => (is(a, stashRevArgs(ref)) ? refused("fatal: bad") : undefined));
    await assert.rejects(runRequest(exec, drop, undefined), StashChanged);
    assert.deepEqual(runs(calls), []);
  });

  it("drops the ref when the position still names the sha", async () => {
    const { exec, calls } = fake(names(sha));
    await runRequest(exec, drop, undefined);
    assert.deepEqual(runs(calls), [stashDropArgs(ref)]);
  });

  it("refuses a pop whose position moved and runs no pop", async () => {
    const { exec, calls } = fake(names("b".repeat(40)));
    await assert.rejects(runRequest(exec, restore(true), undefined), StashChanged);
    assert.deepEqual(runs(calls), []);
  });

  it("pops without --index when the position still names the sha", async () => {
    const { exec, calls } = fake(names(sha));
    await runRequest(exec, restore(true), undefined);
    assert.deepEqual(runs(calls), [stashPopNoIndexArgs(ref)]);
  });

  it("applies by sha without --index and checks no position", async () => {
    const { exec, calls } = fake();
    await runRequest(exec, restore(false), undefined);
    assert.deepEqual(calls, [{ kind: "run", args: stashApplyNoIndexArgs(sha) }]);
  });
});

describe("restore failure", () => {
  const target: StashTarget = { root, on, ref: "stash@{0}", sha: "c".repeat(40), message: "wip" };

  it("opens the dialog for git's refusal to restore the staged state", () => {
    for (const pop of [true, false]) {
      const result = restoreFailure(
        pop ? "pop" : "apply",
        target,
        new Error("error: conflicts in index. Try without --index."),
      );
      assert.deepEqual(result, { kind: "dialog", props: stashRestoreProps(target, pop) });
    }
  });

  it("words any other error as a note naming the pop or the apply", () => {
    assert.deepEqual(restoreFailure("pop", target, new Error("boom")), {
      kind: "note",
      text: "Cannot pop the stash: Error: boom",
    });
    assert.deepEqual(restoreFailure("apply", target, new Error("boom")), {
      kind: "note",
      text: "Cannot apply the stash: Error: boom",
    });
  });

  it("shows the plain stash-changed text for a moved stash", () => {
    assert.deepEqual(restoreFailure("pop", target, new StashChanged()), { kind: "note", text: STASH_CHANGED });
  });

  it("makes a note of a value that is not an Error", () => {
    assert.deepEqual(restoreFailure("pop", target, "plain"), { kind: "note", text: "Cannot pop the stash: plain" });
    assert.equal(noteOf("x", "plain"), "x: plain");
  });
});

describe("indexed restore", () => {
  const sha = "a".repeat(40),
    ref = "stash@{1}",
    stash = { ref, sha, message: "wip", age: "1 hour ago" };
  const names =
    (found: string) =>
    (a: string[]): ExecResult | undefined =>
      is(a, stashRevArgs(ref)) ? ok(`${found}\n`) : undefined;

  it("refuses a pop whose position now names another stash and runs nothing", async () => {
    const { exec, calls } = fake(names("b".repeat(40)));
    await assert.rejects(restoreIndexed(exec, root, on, "pop", stash), StashChanged);
    assert.deepEqual(runs(calls), []);
  });

  it("refuses a pop whose position cannot be read and runs nothing", async () => {
    const { exec, calls } = fake((a) => (is(a, stashRevArgs(ref)) ? refused("fatal: bad") : undefined));
    await assert.rejects(restoreIndexed(exec, root, on, "pop", stash), StashChanged);
    assert.deepEqual(runs(calls), []);
  });

  it("pops by position with --index when the position still names the sha", async () => {
    const { exec, calls } = fake(names(sha));
    await restoreIndexed(exec, root, on, "pop", stash);
    assert.deepEqual(runs(calls), [stashPopArgs(ref)]);
    assert.notDeepEqual(runs(calls), [stashPopNoIndexArgs(ref)]);
  });

  it("applies by sha with --index and reads no position", async () => {
    const { exec, calls } = fake();
    await restoreIndexed(exec, root, on, "apply", stash);
    assert.deepEqual(calls, [{ kind: "run", args: stashApplyArgs(sha) }]);
  });
});

describe("commit checkout", () => {
  const sha = "abc1234def5678abc1234def5678abc1234def56";
  const detach = ["switch", "--detach", sha];

  it("reads the tracked status once, then detaches at the commit when it is clean", async () => {
    const { exec, calls } = fake();
    assert.equal(await checkoutCommit(exec, root, on, sha), undefined);
    assert.deepEqual(reads(calls), [DIRTY_ARGS]);
    assert.deepEqual(runs(calls), [detach]);
  });

  it("returns the blocked message and runs nothing when a tracked file has changes", async () => {
    const { exec, calls } = fake((a) => (is(a, DIRTY_ARGS) ? ok(" M a\0 M b\0") : undefined));
    assert.equal(
      await checkoutCommit(exec, root, on, sha),
      "Commit or stash your changes before checking out abc1234: a, b",
    );
    assert.deepEqual(runs(calls), []);
  });

  it("rejects and runs nothing when the status read fails", async () => {
    const { exec, calls } = fake((a) => (is(a, DIRTY_ARGS) ? refused("fatal: not a git repository\n") : undefined));
    await assert.rejects(
      checkoutCommit(exec, root, on, sha),
      (e: unknown) => message(e) === "fatal: not a git repository",
    );
    assert.deepEqual(runs(calls), []);
  });

  it("rejects with git's message when git refuses the switch", async () => {
    const { exec } = fake((_a, k) => (k === "run" ? refused("fatal: invalid reference: " + sha) : undefined));
    await assert.rejects(checkoutCommit(exec, root, on, sha), /fatal: invalid reference/);
  });
});

describe("cherry-pick and revert", () => {
  const sha = "abc1234def5678abc1234def5678abc1234def56";
  const conflict = "error: could not apply abc1234... x\nCONFLICT (content): Merge conflict in a\n";
  const cases = [
    {
      kind: "cherry-pick",
      step: ["cherry-pick", sha],
      doing: "cherry-picking",
      note: "Cherry-pick of abc1234 stopped on a conflict; resolve the files in the list, then commit.",
    },
    {
      kind: "revert",
      step: ["revert", "--no-edit", sha],
      doing: "reverting",
      note: "Revert of abc1234 stopped on a conflict; resolve the files in the list, then commit.",
    },
  ] as const;

  for (const { kind, step, doing, note } of cases) {
    it(`${kind} reads the tracked status once, then runs its step when it is clean`, async () => {
      const { exec, calls } = fake();
      assert.equal(await applyCommit(exec, root, on, kind, sha), undefined);
      assert.deepEqual(reads(calls), [DIRTY_ARGS]);
      assert.deepEqual(runs(calls), [step]);
    });

    it(`${kind} returns the blocked message and runs nothing when a tracked file has changes`, async () => {
      const { exec, calls } = fake((a) => (is(a, DIRTY_ARGS) ? ok(" M a\0 M b\0") : undefined));
      assert.equal(
        await applyCommit(exec, root, on, kind, sha),
        `Commit or stash your changes before ${doing} abc1234: a, b`,
      );
      assert.deepEqual(runs(calls), []);
    });

    it(`${kind} rejects and runs nothing when the status read fails`, async () => {
      const { exec, calls } = fake((a) => (is(a, DIRTY_ARGS) ? refused("fatal: not a git repository\n") : undefined));
      await assert.rejects(
        applyCommit(exec, root, on, kind, sha),
        (e: unknown) => message(e) === "fatal: not a git repository",
      );
      assert.deepEqual(runs(calls), []);
    });

    it(`${kind} returns the conflict note instead of rejecting when git stops on a conflict`, async () => {
      const { exec } = fake((_a, k) => (k === "run" ? refused(conflict) : undefined));
      assert.equal(await applyCommit(exec, root, on, kind, sha), note);
    });

    it(`${kind} rejects with git's message when git refuses for another reason`, async () => {
      const { exec } = fake((_a, k) =>
        k === "run" ? refused("error: commit " + sha + " is a merge but no -m option was given.") : undefined,
      );
      await assert.rejects(applyCommit(exec, root, on, kind, sha), /is a merge but no -m option/);
    });
  }
});

describe("branch rename", () => {
  it("checks the new name then renames, in that order, and reads no status", async () => {
    const { exec, calls } = fake();
    assert.equal(await renameBranch(exec, root, on, "dev", "feat"), undefined);
    assert.deepEqual(runs(calls), [
      ["check-ref-format", "--branch", "feat"],
      ["branch", "-m", "--", "dev", "feat"],
    ]);
    assert.deepEqual(reads(calls), []);
  });

  it("runs nothing and returns undefined when the name is unchanged", async () => {
    const { exec, calls } = fake();
    assert.equal(await renameBranch(exec, root, on, "dev", " dev "), undefined);
    assert.deepEqual(calls, []);
  });

  it("returns the refusal and runs nothing for an empty name", async () => {
    const { exec, calls } = fake();
    assert.equal(await renameBranch(exec, root, on, "dev", ""), "Enter a branch name");
    assert.deepEqual(calls, []);
  });

  it("rejects and never renames when check-ref-format fails", async () => {
    const { exec, calls } = fake((a) =>
      a[0] === "check-ref-format" ? refused("fatal: 'a b' is not a valid branch name") : undefined,
    );
    await assert.rejects(renameBranch(exec, root, on, "dev", "a b"), /is not a valid branch name/);
    assert.deepEqual(
      runs(calls).map((a) => a[0]),
      ["check-ref-format"],
    );
  });
});

describe("branch merge", () => {
  const conflict =
    "CONFLICT (content): Merge conflict in a\nAutomatic merge failed; fix conflicts and then commit the result.";

  it("reads the tracked status once, then runs only the merge when it is clean", async () => {
    const { exec, calls } = fake();
    assert.equal(await mergeBranch(exec, root, on, "origin/dev"), undefined);
    assert.deepEqual(reads(calls), [DIRTY_ARGS]);
    assert.deepEqual(runs(calls), [["merge", "--no-edit", "origin/dev"]]);
  });

  it("returns the blocked message and runs nothing when a tracked file has changes", async () => {
    const { exec, calls } = fake((a) => (is(a, DIRTY_ARGS) ? ok(" M a\0") : undefined));
    assert.equal(await mergeBranch(exec, root, on, "dev"), "Commit or stash your changes before merging dev: a");
    assert.deepEqual(runs(calls), []);
  });

  it("rejects and runs nothing when the status read fails", async () => {
    const { exec, calls } = fake((a) => (is(a, DIRTY_ARGS) ? refused("fatal: not a git repository\n") : undefined));
    await assert.rejects(
      mergeBranch(exec, root, on, "dev"),
      (e: unknown) => message(e) === "fatal: not a git repository",
    );
    assert.deepEqual(runs(calls), []);
  });

  it("returns the merge conflict note instead of rejecting when git stops on a conflict", async () => {
    const { exec } = fake((_a, k) => (k === "run" ? refused(conflict) : undefined));
    assert.equal(
      await mergeBranch(exec, root, on, "dev"),
      "Merge of dev stopped on a conflict; resolve the files in the list, then commit.",
    );
  });

  it("rejects with git's message when git refuses for another reason", async () => {
    const { exec } = fake((_a, k) => (k === "run" ? refused("merge: nope - not something we can merge") : undefined));
    await assert.rejects(mergeBranch(exec, root, on, "nope"), /not something we can merge/);
  });
});

describe("branch at commit", () => {
  const sha = "abc1234def5678abc1234def5678abc1234def56";

  it("checks the name then switches to a new branch at the commit, in that order", async () => {
    const { exec, calls } = fake();
    assert.equal(await createBranchAt(exec, root, on, "dev", sha), undefined);
    assert.deepEqual(runs(calls), [
      ["check-ref-format", "--branch", "dev"],
      ["switch", "-c", "dev", sha],
    ]);
  });

  it("returns the blocked message and runs nothing when a tracked file has changes", async () => {
    const { exec, calls } = fake((a) => (is(a, DIRTY_ARGS) ? ok(" M a\0") : undefined));
    assert.equal(
      await createBranchAt(exec, root, on, "dev", sha),
      "Commit or stash your changes before creating a branch at abc1234: a",
    );
    assert.deepEqual(runs(calls), []);
  });

  it("returns the refusal and reads nothing for an empty or dash-leading name", async () => {
    const { exec, calls } = fake();
    assert.equal(await createBranchAt(exec, root, on, "  ", sha), "Enter a branch name");
    assert.equal(await createBranchAt(exec, root, on, "-x", sha), "A branch name cannot start with a dash");
    assert.deepEqual(calls, []);
  });

  it("rejects with git's message and runs no step when the status read fails", async () => {
    const { exec, calls } = fake((a) => (is(a, DIRTY_ARGS) ? refused("fatal: not a git repository\n") : undefined));
    await assert.rejects(
      createBranchAt(exec, root, on, "dev", sha),
      (e: unknown) => message(e) === "fatal: not a git repository",
    );
    assert.deepEqual(runs(calls), []);
  });

  it("rejects and never switches when the name check fails", async () => {
    const { exec, calls } = fake((a) =>
      a[0] === "check-ref-format" ? refused("fatal: 'a..b' is not a valid branch name") : undefined,
    );
    await assert.rejects(createBranchAt(exec, root, on, "a..b", sha), /not a valid branch name/);
    assert.deepEqual(
      runs(calls).map((a) => a[0]),
      ["check-ref-format"],
    );
  });
});

describe("branch here check", () => {
  const sha = "abc1234def5678abc1234def5678abc1234def56";

  it("returns nothing and runs no git step for a clean tree", async () => {
    const { exec, calls } = fake();
    assert.equal(await branchAtBlock(exec, root, on, sha), undefined);
    assert.deepEqual(runs(calls), []);
    assert.deepEqual(reads(calls), [DIRTY_ARGS]);
  });

  it("returns the text createBranchAt returns for one dirty path", async () => {
    const { exec, calls } = fake((a) => (is(a, DIRTY_ARGS) ? ok(" M a\0") : undefined));
    const text = "Commit or stash your changes before creating a branch at abc1234: a";
    assert.equal(await branchAtBlock(exec, root, on, sha), text);
    assert.equal(await createBranchAt(exec, root, on, "dev", sha), text);
    assert.deepEqual(runs(calls), []);
  });

  it("names the first three paths and an ellipsis for four", async () => {
    const { exec, calls } = fake((a) => (is(a, DIRTY_ARGS) ? ok(" M a\0 M b\0 M c\0 M d\0") : undefined));
    assert.equal(
      await branchAtBlock(exec, root, on, sha),
      "Commit or stash your changes before creating a branch at abc1234: a, b, c…",
    );
    assert.deepEqual(runs(calls), []);
  });

  it("rejects with git's message when the status read fails, running nothing", async () => {
    const { exec, calls } = fake((a) => (is(a, DIRTY_ARGS) ? refused("fatal: not a git repository\n") : undefined));
    await assert.rejects(
      branchAtBlock(exec, root, on, sha),
      (e: unknown) => message(e) === "fatal: not a git repository",
    );
    assert.deepEqual(runs(calls), []);
  });
});

describe("load progress", () => {
  type Seen = { command: string; args: string[]; cwd: string | undefined; on: string | null | undefined };

  /** A fake Exec for a whole load: a repository at /repo whose state-file paths and `ls` listing are the arguments; every other read succeeds empty. */
  function loading(pathsAnswer: ExecResult, lsAnswer: ExecResult): { exec: Exec; seen: Seen[] } {
    const seen: Seen[] = [];
    const exec: Exec = async (command, args = [], options) => {
      seen.push({ command, args, cwd: options?.cwd, on: options?.on });
      if (command === "ls") return lsAnswer;
      const git = args.slice(READ_FLAGS.length);
      if (is(git, ["rev-parse", "--show-toplevel"])) return ok("/repo\n");
      if (is(git, PROGRESS_ARGS)) return pathsAnswer;
      return ok();
    };
    return { exec, seen };
  }
  const printed = ok(".git/MERGE_HEAD\n.git/CHERRY_PICK_HEAD\n.git/REVERT_HEAD\n");
  const load = (exec: Exec) => loadChanges(exec, "/repo", "box", () => true, 0);

  it("reports a merge when its state file exists, asking git for the path and ls for existence in the root on the same machine", async () => {
    const { exec, seen } = loading(printed, ok(".git/MERGE_HEAD\n"));
    const loaded = await load(exec);
    assert.equal(loaded.kind === "ok" ? loaded.progress : "not ok", "merge");
    const where = seen.find((s) => s.command === "git" && is(s.args.slice(READ_FLAGS.length), PROGRESS_ARGS));
    assert.deepEqual(where && { args: where.args, cwd: where.cwd, on: where.on }, {
      args: [...READ_FLAGS, ...PROGRESS_ARGS],
      cwd: "/repo",
      on: "box",
    });
    const listing = seen.filter((s) => s.command === "ls");
    assert.deepEqual(listing, [
      {
        command: "ls",
        args: ["-d", "--", ".git/MERGE_HEAD", ".git/CHERRY_PICK_HEAD", ".git/REVERT_HEAD"],
        cwd: "/repo",
        on: "box",
      },
    ]);
  });

  it("reports nothing when ls lists no state file and exits non-zero", async () => {
    const { exec } = loading(printed, { code: 2, stdout: "", stderr: "ls: cannot access" });
    const loaded = await load(exec);
    assert.equal(loaded.kind === "ok" ? loaded.progress : "not ok", undefined);
  });

  it("still loads the files and branches when the path read fails", async () => {
    const { exec, seen } = loading(refused("fatal: bad"), ok(".git/MERGE_HEAD\n"));
    const loaded = await load(exec);
    assert.equal(loaded.kind, "ok");
    if (loaded.kind === "ok") {
      assert.equal(loaded.progress, undefined);
      assert.equal(loaded.root, "/repo");
      assert.deepEqual([loaded.staged, loaded.changes, loaded.conflicts], [[], [], []]);
      assert.deepEqual(loaded.branches, []);
    }
    assert.deepEqual(
      seen.filter((s) => s.command === "ls"),
      [],
    );
  });

  it("still loads when the path read itself rejects, as on an unreachable machine", async () => {
    const { exec: base, seen } = loading(printed, ok(".git/MERGE_HEAD\n"));
    const exec: Exec = async (command, args = [], options) => {
      if (command === "git" && is(args.slice(READ_FLAGS.length), PROGRESS_ARGS)) throw new Error("machine unreachable");
      return base(command, args, options);
    };
    const loaded = await load(exec);
    assert.equal(loaded.kind, "ok");
    if (loaded.kind === "ok") {
      assert.equal(loaded.progress, undefined);
      assert.equal(loaded.root, "/repo");
    }
    assert.deepEqual(
      seen.filter((s) => s.command === "ls"),
      [],
    );
  });

  it("still loads when ls cannot run", async () => {
    const { exec } = loading(printed, ok());
    const failing: Exec = (command, args, options) =>
      command === "ls" ? Promise.reject(new Error("no ls")) : exec(command, args, options);
    const loaded = await load(failing);
    assert.equal(loaded.kind === "ok" ? loaded.progress : "not ok", undefined);
  });
});

describe("load split changes", () => {
  type Seen = { command: string; args: string[]; cwd: string | undefined };
  const status = "MM a\0?? u\0UU c\0";

  /** A fake Exec for a whole load of a repository at /repo whose status and count reads answer as given; every other read succeeds empty. */
  function loading(answer: { born?: boolean; stagedStats?: ExecResult; worktreeStats?: ExecResult } = {}): {
    exec: Exec;
    seen: Seen[];
  } {
    const seen: Seen[] = [];
    const answers: [string[], ExecResult][] = [
      [["rev-parse", "--show-toplevel"], ok("/repo\n")],
      [STATUS_ARGS, ok(status)],
      [headArgs(), answer.born === false ? refused("fatal: bad revision") : ok("abc\n")],
      [STAGED_NUMSTAT_ARGS, answer.stagedStats ?? ok("1\t0\ta\0")],
      [WORKTREE_NUMSTAT_ARGS, answer.worktreeStats ?? ok("2\t1\ta\0" + "3\t0\tc\0")],
    ];
    const exec: Exec = async (command, args = [], options) => {
      seen.push({ command, args, cwd: options?.cwd });
      if (command === "env") return ok("u:5\n");
      return answers.find(([git]) => is(git, args.slice(READ_FLAGS.length)))?.[1] ?? ok();
    };
    return { exec, seen };
  }
  const load = (exec: Exec) => loadChanges(exec, "/repo", null, () => true, 0);

  it("returns the staged, working-tree and conflicted files with each side's counts", async () => {
    const loaded = await load(loading().exec);
    assert.equal(loaded.kind, "ok");
    if (loaded.kind !== "ok") return;
    assert.deepEqual(loaded.staged, [{ path: "a", status: "M", add: 1, del: 0, binary: false }]);
    assert.deepEqual(loaded.changes, [
      { path: "a", status: "M", add: 2, del: 1, binary: false },
      { path: "u", status: "A", add: 5, del: 0 },
    ]);
    assert.deepEqual(loaded.conflicts, [{ path: "c", status: "U", add: 3, del: 0, binary: false }]);
    assert.equal(loaded.limited, false);
  });

  it("reads the staged and working-tree counts in the root and no longer the diff against HEAD", async () => {
    const { exec, seen } = loading();
    await load(exec);
    const counts = seen.filter((s) => s.command === "git" && s.args.includes("--numstat"));
    assert.deepEqual(
      counts.map((s) => ({ args: s.args, cwd: s.cwd })),
      [
        { args: [...READ_FLAGS, ...STAGED_NUMSTAT_ARGS], cwd: "/repo" },
        { args: [...READ_FLAGS, ...WORKTREE_NUMSTAT_ARGS], cwd: "/repo" },
      ],
    );
  });

  it("reads both counts before the first commit", async () => {
    const { exec, seen } = loading({ born: false });
    const loaded = await load(exec);
    assert.equal(loaded.kind, "ok");
    assert.equal(seen.filter((s) => s.args.includes("--numstat")).length, 2);
  });

  it("fails the load when a count read fails", async () => {
    await assert.rejects(
      load(loading({ stagedStats: refused("fatal: bad") }).exec),
      (e: unknown) => message(e) === "fatal: bad",
    );
    await assert.rejects(
      load(loading({ worktreeStats: refused("fatal: worse") }).exec),
      (e: unknown) => message(e) === "fatal: worse",
    );
  });
});

describe("commit index and stage all and commit", () => {
  const commit = { kind: "run", args: ["commit", "-m", "fix: x"] };

  it("commit index runs the commit alone, with no add", async () => {
    const { exec, calls } = fake();
    await commitChanges(exec, root, on, "fix: x");
    assert.deepEqual(calls, [commit]);
  });

  it("commit index rejects with git's message when the commit is refused", async () => {
    const { exec } = fake(() => refused("error: Committing is not possible because you have unmerged files."));
    await assert.rejects(
      commitChanges(exec, root, on, "fix: x"),
      (e) => message(e) === "error: Committing is not possible because you have unmerged files.",
    );
  });

  it("stage all and commit adds everything, then commits, for an everything plan", async () => {
    const { exec, calls } = fake();
    await stageAllAndCommit(exec, root, on, "fix: x", { kind: "everything" });
    assert.deepEqual(calls, [{ kind: "run", args: ["add", "-A", "--", "."] }, commit]);
  });

  it("stage all and commit adds the listed paths literally, then commits, for a paths plan", async () => {
    const { exec, calls } = fake();
    await stageAllAndCommit(exec, root, on, "fix: x", { kind: "paths", paths: ["a", "b c"] });
    assert.deepEqual(calls, [{ kind: "run", args: ["--literal-pathspecs", "add", "-A", "--", "a", "b c"] }, commit]);
  });

  it("stage all and commit only commits for a paths plan of no paths", async () => {
    const { exec, calls } = fake();
    await stageAllAndCommit(exec, root, on, "fix: x", { kind: "paths", paths: [] });
    assert.deepEqual(calls, [commit]);
  });

  it("stage all and commit rejects with git's message and never commits when the add fails", async () => {
    const { exec, calls } = fake(() => refused("fatal: unable to add"));
    await assert.rejects(
      stageAllAndCommit(exec, root, on, "fix: x", { kind: "everything" }),
      (e) => message(e) === "fatal: unable to add",
    );
    assert.deepEqual(calls, [{ kind: "run", args: ["add", "-A", "--", "."] }]);
  });

  it("stage all and commit rejects with git's message when the commit fails after the add", async () => {
    const { exec, calls } = fake((a) => (a[0] === "commit" ? refused("nothing to commit") : undefined));
    await assert.rejects(
      stageAllAndCommit(exec, root, on, "fix: x", { kind: "everything" }),
      (e) => message(e) === "nothing to commit",
    );
    assert.equal(calls.length, 2);
  });
});

describe("load branch commits", () => {
  const SHA = (n: number): string => n.toString(16).padStart(40, "0");
  const lines = (count: number, offset = 0): string =>
    Array.from(
      { length: count },
      (_, i) =>
        `${SHA(i + offset)}\x1f${(i + offset).toString(16).padStart(7, "0")}\x1fsubject ${i + offset}\x1fAnn\x1f1700000000\0`,
    ).join("");
  const tracked = ok("*\trefs/heads/main\torigin/main\t[ahead 1, behind 1]\n");
  const untracked = ok("*\trefs/heads/main\t\t\n");
  const detached = ok("\trefs/heads/main\t\t\n");
  type Seen = { command: string; args: string[]; cwd: string | undefined; on: string | null | undefined };

  /** A fake Exec for a load at /repo; the three commit logs answer as given and every other read succeeds empty. */
  function loading(
    branches: ExecResult,
    logs: { outgoing?: ExecResult; incoming?: ExecResult; history?: ExecResult; born?: boolean },
  ): { exec: Exec; seen: Seen[] } {
    const seen: Seen[] = [];
    const answers: [string[], ExecResult][] = [
      [["rev-parse", "--show-toplevel"], ok("/repo\n")],
      [headArgs(), logs.born === false ? refused("fatal: bad revision") : ok("abc\n")],
      [BRANCH_ARGS, branches],
      [outgoingArgs(), logs.outgoing ?? ok()],
      [incomingArgs(), logs.incoming ?? ok()],
      [historyArgs(1), logs.history ?? ok()],
    ];
    const exec: Exec = async (command, args = [], options) => {
      seen.push({ command, args, cwd: options?.cwd, on: options?.on });
      return answers.find(([git]) => is(git, args.slice(READ_FLAGS.length)))?.[1] ?? ok();
    };
    return { exec, seen };
  }
  const commitReads = (seen: Seen[]): Seen[] => seen.filter((s) => s.args[READ_FLAGS.length] === "log");
  const load = (exec: Exec, pages: number) => loadChanges(exec, "/repo", "box", () => true, 0, pages);

  it("reads no commit log and returns none while the section is folded", async () => {
    const { exec, seen } = loading(tracked, { history: ok(lines(2)) });
    const loaded = await load(exec, 0);
    assert.deepEqual(commitReads(seen), []);
    assert.equal(loaded.kind === "ok" ? loaded.branchCommits : "not ok", undefined);
  });

  it("reads the three logs in the root on the same machine for a branch with an upstream, and returns their commits", async () => {
    const { exec, seen } = loading(tracked, {
      outgoing: ok(lines(1, 100)),
      incoming: ok(lines(2, 200)),
      history: ok(lines(3)),
    });
    const loaded = await load(exec, 1);
    const reading = commitReads(seen);
    assert.deepEqual(
      reading.map((s) => s.args.slice(READ_FLAGS.length)),
      [outgoingArgs(), incomingArgs(), historyArgs(1)],
    );
    assert.deepEqual(
      reading.map((s) => [s.command, s.args.slice(0, READ_FLAGS.length), s.cwd, s.on]),
      Array(3).fill(["git", READ_FLAGS, "/repo", "box"]),
    );
    if (loaded.kind !== "ok") return assert.fail("not ok");
    assert.deepEqual(
      [
        loaded.branchCommits?.outgoing.length,
        loaded.branchCommits?.incoming.length,
        loaded.branchCommits?.history.length,
      ],
      [1, 2, 3],
    );
    assert.equal(loaded.branchCommits?.outgoing[0]?.subject, "subject 100");
    assert.equal(loaded.branchCommits?.more, false);
  });

  it("reports more when the history has exactly 50 commits and not below", async () => {
    const full = await load(loading(tracked, { history: ok(lines(50)) }).exec, 1);
    const short = await load(loading(tracked, { history: ok(lines(49)) }).exec, 1);
    assert.deepEqual(
      [full, short].map((l) => (l.kind === "ok" ? l.branchCommits?.more : "not ok")),
      [true, false],
    );
  });

  it("reads only the history without an upstream or on a detached HEAD", async () => {
    for (const branches of [untracked, detached]) {
      const { exec, seen } = loading(branches, { history: ok(lines(2)) });
      const loaded = await load(exec, 1);
      assert.deepEqual(
        commitReads(seen).map((s) => s.args.slice(READ_FLAGS.length)),
        [historyArgs(1)],
      );
      if (loaded.kind !== "ok") return assert.fail("not ok");
      assert.deepEqual(
        [loaded.branchCommits?.outgoing, loaded.branchCommits?.incoming, loaded.branchCommits?.history.length],
        [[], [], 2],
      );
    }
  });

  it("leaves a group empty and still loads when its read fails", async () => {
    const { exec } = loading(tracked, {
      outgoing: refused("fatal: no upstream configured"),
      incoming: refused("fatal: no upstream configured"),
      history: ok(lines(2)),
    });
    const loaded = await load(exec, 1);
    if (loaded.kind !== "ok") return assert.fail("not ok");
    assert.deepEqual(
      [loaded.branchCommits?.outgoing, loaded.branchCommits?.incoming, loaded.branchCommits?.history.length],
      [[], [], 2],
    );
  });

  it("reads a group only while its side of the upstream holds commits, and none for a gone upstream", async () => {
    const cases: [string, ExecResult, string[][]][] = [
      ["ahead only", ok("*\trefs/heads/main\torigin/main\t[ahead 2]\n"), [outgoingArgs(), historyArgs(1)]],
      ["behind only", ok("*\trefs/heads/main\torigin/main\t[behind 3]\n"), [incomingArgs(), historyArgs(1)]],
      ["level", ok("*\trefs/heads/main\torigin/main\t\n"), [historyArgs(1)]],
      ["gone", ok("*\trefs/heads/main\torigin/main\t[gone]\n"), [historyArgs(1)]],
    ];
    for (const [name, branches, expected] of cases) {
      const { exec, seen } = loading(branches, { history: ok(lines(2)) });
      await load(exec, 1);
      assert.deepEqual(
        commitReads(seen).map((s) => s.args.slice(READ_FLAGS.length)),
        expected,
        name,
      );
    }
  });

  it("fails the load when the history read fails", async () => {
    const { exec } = loading(tracked, { history: refused("fatal: bad object HEAD") });
    await assert.rejects(load(exec, 1), (e) => message(e) === "fatal: bad object HEAD");
  });

  it("returns an empty history without reading it for a repository with no commit", async () => {
    const { exec, seen } = loading(untracked, { born: false });
    const loaded = await load(exec, 1);
    assert.deepEqual(commitReads(seen), []);
    assert.deepEqual(loaded.kind === "ok" ? loaded.branchCommits : "not ok", {
      outgoing: [],
      incoming: [],
      history: [],
      more: false,
    });
  });
});

describe("loadChanges with a known fingerprint", () => {
  const OBJECTS = ["for-each-ref", "--format=%(objectname) %(refname)"];
  type World = { head: string; branches: string; objects: string; stashes: string; objectsFail?: boolean };
  const world = (over: Partial<World> = {}): World => ({
    head: "aaa\n",
    branches: "*\trefs/heads/main\t\t\n",
    objects: "aaa refs/heads/main\nbbb refs/tags/v1\n",
    stashes: "",
    ...over,
  });

  /** A fake repository answering each read from `w`, recording the git calls it got. */
  function repo(w: World) {
    const seen: string[][] = [];
    const exec: Exec = async (_command, args = []) => {
      const git = args.slice(READ_FLAGS.length);
      seen.push(git);
      if (is(git, ["rev-parse", "--show-toplevel"])) return ok("/repo\n");
      if (is(git, headArgs())) return ok(w.head);
      if (is(git, BRANCH_ARGS)) return ok(w.branches);
      if (is(git, OBJECTS)) return w.objectsFail ? refused("fatal: refs") : ok(w.objects);
      if (git[0] === "stash" && git[1] === "list") return ok(w.stashes);
      return ok();
    };
    const logs = (): string[][] => seen.filter((g) => g[0] === "log");
    return { exec, seen, logs };
  }
  const load = (exec: Exec, graph: number, commits: number, known?: string) =>
    loadChanges(exec, "/repo", null, () => true, graph, commits, known);
  const fingerprintOf = (loaded: Awaited<ReturnType<typeof loadChanges>>): string | undefined =>
    loaded.kind === "ok" ? loaded.fingerprint : undefined;

  it("reads the graph log and the history log without a known fingerprint, and returns a fingerprint", async () => {
    const { exec, logs } = repo(world());
    const loaded = await load(exec, 1, 1);
    assert.equal(logs().length, 2);
    assert.equal(typeof fingerprintOf(loaded), "string");
    assert.notEqual(fingerprintOf(loaded), "");
  });

  it("reads neither log and returns no lists when the known fingerprint matches", async () => {
    const first = await load(repo(world()).exec, 1, 1);
    const { exec, logs } = repo(world());
    const loaded = await load(exec, 1, 1, fingerprintOf(first));
    assert.deepEqual(logs(), []);
    assert.equal(loaded.kind === "ok" ? loaded.commits : "not ok", undefined);
    assert.equal(loaded.kind === "ok" ? loaded.branchCommits : "not ok", undefined);
    assert.equal(fingerprintOf(loaded), fingerprintOf(first));
  });

  for (const [title, change] of [
    ["HEAD sha", { head: "ccc\n" }],
    ["tag list", { objects: "aaa refs/heads/main\nbbb refs/tags/v1\nddd refs/tags/v2\n" }],
    ["branch list", { branches: "*\trefs/heads/main\t\t\n \trefs/heads/dev\t\t\n" }],
    ["stash list", { stashes: `stash@{0}\x1f${"d".repeat(40)}\x1fwip\x1f1 hour ago\0` }],
    ["object of another branch", { objects: "aaa refs/heads/main\nbbb refs/tags/v1\neee refs/remotes/origin/dev\n" }],
  ] as [string, Partial<World>][]) {
    it(`reads both logs when the ${title} changed since the known fingerprint`, async () => {
      const first = await load(repo(world()).exec, 1, 1);
      const { exec, logs } = repo(world(change));
      await load(exec, 1, 1, fingerprintOf(first));
      assert.equal(logs().length, 2);
    });
  }

  const stash = (ref: string, sha: string, age: string): string => `${ref}\x1f${sha}\x1fwip\x1f${age}\0`;

  it("keeps the fingerprint and reads neither log when only the age text of the stashes changed", async () => {
    const first = await load(repo(world({ stashes: stash("stash@{0}", "a".repeat(40), "1 hour ago") })).exec, 1, 1);
    const { exec, logs } = repo(world({ stashes: stash("stash@{0}", "a".repeat(40), "2 hours ago") }));
    const loaded = await load(exec, 1, 1, fingerprintOf(first));
    assert.deepEqual(logs(), []);
    assert.equal(fingerprintOf(loaded), fingerprintOf(first));
  });

  for (const [title, stashes] of [
    [
      "a stash was added",
      stash("stash@{0}", "a".repeat(40), "1 hour ago") + stash("stash@{1}", "b".repeat(40), "2 hours ago"),
    ],
    ["a stash was dropped", ""],
    ["a stash has another sha", stash("stash@{0}", "c".repeat(40), "1 hour ago")],
  ] as [string, string][]) {
    it(`changes the fingerprint and reads both logs when ${title}`, async () => {
      const first = await load(repo(world({ stashes: stash("stash@{0}", "a".repeat(40), "1 hour ago") })).exec, 1, 1);
      const { exec, logs } = repo(world({ stashes }));
      const loaded = await load(exec, 1, 1, fingerprintOf(first));
      assert.notEqual(fingerprintOf(loaded), fingerprintOf(first));
      assert.equal(logs().length, 2);
    });
  }

  it("reads neither log with the pages at 0, as without a known fingerprint", async () => {
    const { exec, logs } = repo(world());
    await load(exec, 0, 0);
    assert.deepEqual(logs(), []);
  });

  it("fails the load when the object read fails", async () => {
    const { exec } = repo(world({ objectsFail: true }));
    await assert.rejects(load(exec, 1, 1), /fatal: refs/);
  });
});
