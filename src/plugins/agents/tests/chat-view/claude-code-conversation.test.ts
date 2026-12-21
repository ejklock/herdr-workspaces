import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ClaudeCodeConversation } from "@herdr-ade/agent-claude-code";
import { subAgentsOf, type FollowLine } from "@herdr-ade/agent-port";
import { landings, type PendingMessage } from "../../src/chat-view/pending.ts";
import { runningLabel } from "../../src/chat-view/subagent-keys.ts";
import { listedSubAgents } from "../../src/chat-view/subagent-lines.ts";

// What the chat view makes of the conversation a Claude Code transcript gives it, on the transcripts Claude Code wrote
// in the Docker harness, which are the Claude Code package's own fixtures.

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "../../../../agents/claude-code/tests/fixtures");

/** The lines of a fixture with the byte range each holds in its file, as the helper reports them. */
function fixtureLines(name: string): FollowLine[] {
  const lines: FollowLine[] = [];
  let start = 0;
  for (const part of readFileSync(join(FIXTURES, name), "utf8").split("\n").slice(0, -1)) {
    const end = start + Buffer.byteLength(part) + 1;
    lines.push({ start, end, text: part });
    start = end;
  }
  return lines;
}

/** A conversation source loaded with the lines of one fixture. */
function loaded(name: string): ClaudeCodeConversation {
  const source = new ClaudeCodeConversation();
  source.reset(fixtureLines(name));
  return source;
}

const STEERED = "Steered from the card into the running turn.";

describe("a message the person sent into a running turn, in the transcript Claude Code wrote for it", () => {
  it("lands the pending row of the steered message on the line that holds it", () => {
    const source = loaded("harness-steer.jsonl");
    // At the press the transcript held the held turn up to its Bash call; its result was written after the steer.
    const message: PendingMessage = {
      id: 1,
      text: STEERED,
      files: [],
      at: Date.parse("2026-12-20T00:31:31.374Z"),
      baseline: Date.parse("2026-12-20T00:31:22.000Z"),
    };
    assert.deepEqual(
      [...landings([message], source.turns(), new Set())],
      [[1, "2be1eb88-319f-4ac0-9cdf-91749b39223b"]],
    );
  });
});

/** The sub-agents of a fixture that are running, as the list under the input card shows them. */
const runningIn = (name: string): number =>
  subAgentsOf(loaded(name).turns()).filter((agent) => agent.state === "running").length;

describe("the status line's count of the sub-agents that run, on the transcripts Claude Code wrote", () => {
  it("counts no more a sub-agent that ended through its hand-back, in a notice written by hand that names its task id and no call", () => {
    assert.equal(runningLabel(runningIn("handback-notice.jsonl")), undefined);
  });

  it("counts the sub-agent with no end notice and none of the ones that ended, in the captured transcript", () => {
    assert.equal(runningLabel(runningIn("harness-handback.jsonl")), "1 sub-agent running");
  });

  it("counts the sub-agent with no end notice and none of the ones whose end came while the parent was inside a tool call", () => {
    assert.equal(runningLabel(runningIn("harness-midcall.jsonl")), "1 sub-agent running");
  });
});

describe("the list under the input card after the earlier pages of a transcript are read, on the transcript Claude Code wrote while sub-agents ended inside a tool call", () => {
  const lines = fixtureLines("harness-midcall.jsonl");
  /** Each entry the list shows, with its state, once the lines from `cut` on were read first and the lines before them as an earlier page. */
  function listedAfterReadingBack(cut: number): string[] {
    const source = new ClaudeCodeConversation();
    source.reset(lines.slice(cut));
    source.prepend(lines.slice(0, cut));
    return listedSubAgents(source.turns()).map((entry) => `${entry.callId} ${entry.state}`);
  }

  it("shows the sub-agents that ended as done and only the one with no end notice as running, whichever line the first page began at", () => {
    for (let cut = 1; cut < lines.length; cut += 1)
      assert.deepEqual(
        listedAfterReadingBack(cut),
        ["toolu_midcall_ended done", "toolu_midcall_resumed done", "toolu_midcall_running running"],
        `first page from line ${cut}`,
      );
  });
});
