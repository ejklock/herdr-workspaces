import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { describeTerminal, type HcRun } from "../../src/bind/bind.ts";

// What Herdr says of a terminal through `hc get <terminal> --json`, read the way the chat session and the usage watch
// both read it. The `hc` of the tests is a function that answers a canned run or fails as the real one can.

const ok = (answer: unknown): HcRun => {
  return () => Promise.resolve({ code: 0, stdout: JSON.stringify(answer), stderr: "" });
};

const CLAUDE = { pid: 4242, name: "claude", argv: ["claude", "--resume"], cwd: "/work" };

describe("describing a terminal through hc", () => {
  it("asks hc for the terminal as JSON and gives its foreground process and turn", async () => {
    const asked: string[][] = [];
    const hc: HcRun = (args) => {
      asked.push(args);
      return ok({ foreground: CLAUDE, turn: 3 })(args);
    };
    assert.deepEqual(await describeTerminal(hc, "box/t3", 0), {
      kind: "described",
      foreground: CLAUDE,
      turn: 3,
    });
    assert.deepEqual(asked, [["get", "box/t3", "--json"]]);
  });

  it("uses the turn it was given when the answer has none or one that is not a whole number", async () => {
    for (const turn of [undefined, "3", 1.5, null]) {
      const described = await describeTerminal(ok({ foreground: CLAUDE, turn }), "t1", 7);
      assert.equal(described.kind === "described" ? described.turn : undefined, 7, String(turn));
    }
  });

  it("gives no foreground for one that names no pid, name or list of arguments", async () => {
    for (const foreground of [null, "claude", { name: "claude", argv: [] }, { pid: 1, name: "x", argv: [3] }]) {
      assert.deepEqual(await describeTerminal(ok({ foreground, turn: 1 }), "t1", 0), {
        kind: "described",
        foreground: null,
        turn: 1,
      });
    }
  });

  it("keeps a foreground's folder only when it is a string or null", async () => {
    const without = { pid: 1, name: "claude", argv: ["claude"] };
    assert.deepEqual(await describeTerminal(ok({ foreground: { ...without, cwd: 5 } }), "t1", 0), {
      kind: "described",
      foreground: without,
      turn: 0,
    });
    assert.deepEqual(await describeTerminal(ok({ foreground: { ...without, cwd: null } }), "t1", 0), {
      kind: "described",
      foreground: { ...without, cwd: null },
      turn: 0,
    });
  });

  it("gives the process hc started, its pid and its argv, apart from the foreground", async () => {
    // A Pi hc started: Pi rewrites its title, so only the top-level argv keeps the flags it was started with.
    const answer = {
      pid: 1304,
      argv: ["pi", "--offline", "--no-context-files", "--session", "01a28368"],
      foreground: { argv: ["pi"], cwd: "/work", name: "pi", pid: 1304 },
      status: null,
      turn: 0,
    };
    assert.deepEqual(await describeTerminal(ok(answer), "t1", 0), {
      kind: "described",
      foreground: answer.foreground,
      turn: 0,
      launch: { pid: 1304, argv: answer.argv },
    });
  });

  it("gives a launch with no pid when hc names none, and no launch without a list of arguments", async () => {
    const launched = await describeTerminal(ok({ argv: ["pi"], foreground: CLAUDE }), "t1", 0);
    assert.deepEqual(launched.kind === "described" ? launched.launch : undefined, { pid: null, argv: ["pi"] });
    for (const argv of [undefined, "pi", [1], null]) {
      const described = await describeTerminal(ok({ pid: 3, argv, foreground: CLAUDE }), "t1", 0);
      assert.equal(described.kind === "described" && "launch" in described, false, String(argv));
    }
  });

  it("fails with the message of an hc that cannot run", async () => {
    const hc: HcRun = () => Promise.reject(new Error("hc is not installed"));
    assert.deepEqual(await describeTerminal(hc, "t1", 0), { kind: "failed", reason: "hc is not installed" });
  });

  it("fails with the first line of hc's complaint, or its exit code when it says nothing", async () => {
    const complaint: HcRun = () => Promise.resolve({ code: 1, stdout: "", stderr: "no such terminal\nmore\n" });
    assert.deepEqual(await describeTerminal(complaint, "t1", 0), { kind: "failed", reason: "no such terminal" });
    const silent: HcRun = () => Promise.resolve({ code: 2, stdout: "", stderr: "" });
    assert.deepEqual(await describeTerminal(silent, "t1", 0), { kind: "failed", reason: "hc exited with code 2" });
  });

  it("fails when the answer is not JSON or not a terminal", async () => {
    const text: HcRun = () => Promise.resolve({ code: 0, stdout: "not json", stderr: "" });
    assert.deepEqual(await describeTerminal(text, "t1", 0), { kind: "failed", reason: "its answer is not JSON" });
    assert.deepEqual(await describeTerminal(ok([1]), "t1", 0), {
      kind: "failed",
      reason: "its answer is not a terminal",
    });
  });
});
