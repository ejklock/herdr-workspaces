// The status Herdr shows for an agent, worked out of its terminal's row.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { agentTurnsOf, shownAgentStatus } from "../src/agent-status.ts";

const row = (status: unknown, turn?: unknown, seen?: unknown) => ({
  status,
  turn,
  labels: seen === undefined ? {} : { "herdr.seen": seen },
});

describe("the status shown for an agent", () => {
  it("is done only while its last turn is newer than the one looked at, whatever word it rests with", () => {
    for (const word of ["done", "idle", "ready"]) {
      assert.equal(shownAgentStatus(row(word, 3, "2")), "done", word);
      assert.equal(shownAgentStatus(row(word, 3, "3")), "idle", word);
      assert.equal(shownAgentStatus(row(word, 3, "4")), "idle", word);
    }
  });

  it("is working or blocked whatever turn was looked at, and an error is blocked", () => {
    assert.equal(shownAgentStatus(row("working", 3, "2")), "working");
    assert.equal(shownAgentStatus(row("blocked", 3, "3")), "blocked");
    assert.equal(shownAgentStatus(row("error", 3, "3")), "blocked");
  });

  it("follows the agent's own word when nobody marked a turn as looked at", () => {
    assert.equal(shownAgentStatus(row("done", 3)), "done");
    assert.equal(shownAgentStatus(row("idle", 3)), "idle");
    assert.equal(shownAgentStatus({ status: "done" }), "done");
  });

  it("is none for a program that reports none", () => {
    for (const word of [undefined, null, "", 3]) assert.equal(shownAgentStatus(row(word, 3, "2")), undefined);
  });
});

describe("the turns of an agent", () => {
  it("are the core's count and the shared label", () => {
    assert.deepEqual(agentTurnsOf(row("idle", 3, "2")), { turn: 3, seen: 2 });
  });

  it("leave out what is missing or is no whole number", () => {
    for (const seen of [undefined, "", "x", "-1", 2]) assert.equal(agentTurnsOf(row("idle", 3, seen)).seen, undefined);
    for (const labels of [undefined, null, "x"])
      assert.deepEqual(agentTurnsOf({ turn: "3", labels }), { turn: undefined, seen: undefined });
  });
});
