import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { claudeCodeStart } from "../../../src/adapters/claude-code/start.ts";

describe("how Claude Code is started by the chat", () => {
  it("is matched by its key in Herdr's program table and started by the start-claude-code command", () => {
    assert.equal(claudeCodeStart.key, "claude");
    assert.equal(claudeCodeStart.name, "Claude Code");
    assert.equal(claudeCodeStart.command, "start-claude-code");
  });

  it("is given its session with --session-id", () => {
    assert.deepEqual(claudeCodeStart.sessionArgs("3f2a9c1e"), ["--session-id", "3f2a9c1e"]);
  });
});

describe("a Claude Code start command that already chooses a session", () => {
  const choosing = [
    ["claude", "--session-id", "abc"],
    ["claude", "--session-id=abc"],
    ["claude", "--resume"],
    ["claude", "--resume=abc"],
    ["claude", "-r", "abc"],
    ["claude", "--continue"],
    ["claude", "--continue=yes"],
    ["claude", "-c"],
    ["claude", "--fork-session"],
    ["claude", "--fork-session=abc"],
  ];
  for (const run of choosing) {
    it(`is recognized in "${run.join(" ")}"`, () => {
      assert.equal(claudeCodeStart.choosesSession(run), true);
    });
  }

  it("is not recognized in a command that chooses none, nor in a flag that only starts with the same letters", () => {
    assert.equal(claudeCodeStart.choosesSession(["claude"]), false);
    assert.equal(claudeCodeStart.choosesSession(["claude", "--model", "opus", "--continuous", "--resumable", "--session-title", "x", "-cache"]), false);
  });
});
