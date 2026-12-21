import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { listSubAgentIds, subAgentTranscript } from "../../../src/adapters/claude-code/subagents.ts";
import type { HelperRun, HelperRunners, HelperTarget } from "../../../src/helper/runner.ts";

// Where a session's sub-agents are on the agent's machine: the ids the helper lists, and the path of each one's own
// transcript. The helper is a fake that records each run.

const TARGET: HelperTarget = { terminal: "t1", machine: null, local: true };
const SESSION = "/home/u/.claude/projects/-work/0aaaaaaa-0000-4000-8000-000000000001.jsonl";

function runners(answer: HelperRun): { runners: HelperRunners; calls: string[][] } {
  const calls: string[][] = [];
  return {
    calls,
    runners: {
      runnerFor: () => ({ run: async (args: string[]) => (calls.push(args), answer) }),
    } as unknown as HelperRunners,
  };
}

const ran = (stdout: string, code = 0): HelperRun => ({
  kind: "ran",
  code,
  stdout,
  stderr: code === 0 ? "" : "no such file: x\n",
});

describe("the ids of a session's sub-agents", () => {
  it("asks the helper for the session's sub-agents and maps each call id to its agent id, leaving out lines it cannot read", async () => {
    const fake = runners(
      ran(
        '{"agentId":"a1","toolUseId":"toolu_1","finished":true}\nnot json\n{"agentId":"a/2","toolUseId":"toolu_2"}\n{"agentId":"b3","toolUseId":"toolu_3","finished":false}\n',
      ),
    );
    const answer = await listSubAgentIds(fake.runners, TARGET, SESSION);
    assert.deepEqual(fake.calls, [["subagents", "/home/u/.claude/projects", SESSION]]);
    assert.deepEqual(answer, {
      kind: "ids",
      ids: new Map([
        ["toolu_1", "a1"],
        ["toolu_3", "b3"],
      ]),
    });
  });

  it("says why when the helper fails, has no binary for the machine or cannot run", async () => {
    assert.deepEqual(await listSubAgentIds(runners(ran("", 3)).runners, TARGET, SESSION), {
      kind: "failed",
      message: "the reader helper stopped with status 3: no such file: x",
    });
    assert.deepEqual(
      await listSubAgentIds(runners({ kind: "unsupported", message: "no binary" }).runners, TARGET, SESSION),
      { kind: "failed", message: "no binary" },
    );
    assert.deepEqual(
      await listSubAgentIds(runners({ kind: "failed", message: "exec failed" }).runners, TARGET, SESSION),
      { kind: "failed", message: "exec failed" },
    );
  });

  it("runs nothing for a path that is not a session's transcript", async () => {
    const fake = runners(ran(""));
    const answer = await listSubAgentIds(
      fake.runners,
      TARGET,
      "/home/u/.claude/projects/-work/0aaaaaaa-0000-4000-8000-000000000001/subagents/agent-a1.jsonl",
    );
    assert.equal(answer.kind, "failed");
    assert.deepEqual(fake.calls, []);
  });
});

describe("the path of a sub-agent's own transcript", () => {
  it("is the agent's file in the session's subagents folder", () => {
    assert.equal(
      subAgentTranscript(SESSION, "a1b2"),
      "/home/u/.claude/projects/-work/0aaaaaaa-0000-4000-8000-000000000001/subagents/agent-a1b2.jsonl",
    );
  });

  it("is none for an id that is not plain or a path that is not a session's transcript", () => {
    assert.equal(subAgentTranscript(SESSION, "../x"), undefined);
    assert.equal(subAgentTranscript(SESSION, ""), undefined);
    assert.equal(subAgentTranscript("/home/u/notes.txt", "a1"), undefined);
  });
});
