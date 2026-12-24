import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { READ_FLAGS, failureMessage, gitAt, liesInside } from "../../src/kernel/git.ts";
import type { Exec, ExecResult, Machine } from "@herdr-ade/kernel";

type Call = { command: string; args: string[] | undefined; options: Record<string, unknown> | undefined };

const ok: ExecResult = { code: 0, stdout: "", stderr: "" };

/** A fake Exec that records each call and answers from `results` in order, else success. */
function fake(results: ExecResult[] = []): { exec: Exec; calls: Call[] } {
  const calls: Call[] = [];
  const exec: Exec = async (command, args, options) => {
    calls.push({ command, args, options });
    return results[calls.length - 1] ?? ok;
  };
  return { exec, calls };
}

const ENV = ["LC_ALL=C", "GIT_TERMINAL_PROMPT=0", "git"];

describe("git runner", () => {
  it("reads with the read flags in front, once, in the given directory and machine", async () => {
    const { exec, calls } = fake();
    await gitAt(exec, "/repo", "dev").read(["status", "--short"]);
    assert.deepEqual(calls, [
      { command: "git", args: [...READ_FLAGS, "status", "--short"], options: { cwd: "/repo", on: "dev" } },
    ]);
  });

  it("returns a read's result as is, also when git failed", async () => {
    const failed: ExecResult = { code: 128, stdout: "o", stderr: "e" };
    assert.equal(await gitAt(fake([failed]).exec, "/repo", null).read(["log"]), failed);
  });

  it("passes the local machine and a named machine through unchanged", async () => {
    for (const on of [null, "dev"] as Machine[]) {
      const { exec, calls } = fake();
      await gitAt(exec, "/r", on).read(["x"]);
      await gitAt(exec, "/r", on).run([["y"]]);
      assert.deepEqual(
        calls.map((c) => c.options?.on),
        [on, on],
      );
      assert.ok(calls.every((c) => "on" in (c.options ?? {})));
    }
  });

  it("runs each step in order under the C locale with the credential prompt off", async () => {
    const { exec, calls } = fake();
    await gitAt(exec, "/repo", null).run([
      ["add", "-A"],
      ["commit", "-m", "x"],
    ]);
    assert.deepEqual(calls, [
      { command: "env", args: [...ENV, "add", "-A"], options: { cwd: "/repo", on: null } },
      { command: "env", args: [...ENV, "commit", "-m", "x"], options: { cwd: "/repo", on: null } },
    ]);
  });

  it("gives every call the timeout when one is given, and none without it", async () => {
    const timed = fake();
    await gitAt(timed.exec, "/r", null).run([["a"], ["b"]], { timeout: 30000 });
    assert.deepEqual(
      timed.calls.map((c) => c.options?.timeout),
      [30000, 30000],
    );
    const plain = fake();
    await gitAt(plain.exec, "/r", null).run([["a"]]);
    assert.equal("timeout" in (plain.calls[0]?.options ?? {}), false);
    const empty = fake();
    await gitAt(empty.exec, "/r", null).run([["a"]], {});
    assert.equal("timeout" in (empty.calls[0]?.options ?? {}), false);
  });

  it("makes no call for no steps", async () => {
    const { exec, calls } = fake();
    await gitAt(exec, "/r", null).run([]);
    assert.equal(calls.length, 0);
  });

  it("stops at the first failing step and rejects with its message", async () => {
    const failed: ExecResult = { code: 1, stdout: "out\n", stderr: "err\n" };
    const { exec, calls } = fake([ok, failed]);
    await assert.rejects(
      gitAt(exec, "/r", null).run([["a"], ["b"], ["c"]]),
      (e: unknown) => e instanceof Error && e.message === "err\nout",
    );
    assert.equal(calls.length, 2);
  });

  it("words a failure with stderr then stdout, trimmed, else the exit code", () => {
    assert.equal(failureMessage({ code: 1, stdout: "out\n", stderr: " err " }), "err\nout");
    assert.equal(failureMessage({ code: 1, stdout: "", stderr: " err \n" }), "err");
    assert.equal(failureMessage({ code: 1, stdout: "\nout\n", stderr: "" }), "out");
    assert.equal(failureMessage({ code: 128, stdout: " ", stderr: "" }), "git exited with code 128");
  });
});

describe("where the git folder lies", () => {
  it("is inside the repository's top folder for a path git prints from it, or in full below it", () => {
    for (const printed of [".git/HEAD\n", "../.git/HEAD\n", "../../.git/HEAD\n.git/index\n", "/repo/.git/HEAD\n"]) {
      assert.equal(liesInside(printed, "/repo"), true, printed);
    }
  });

  it("is outside for a linked worktree, a folder whose name only starts the same, and no answer", () => {
    for (const printed of ["/main/.git/worktrees/w/HEAD\n", "/repo-2/.git/HEAD\n", "../main/.git/HEAD\n", ""]) {
      assert.equal(liesInside(printed, "/repo"), false, printed);
    }
  });
});
