import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ClaudeCodeConversation } from "#claude-code/transcript.ts";
import { listSubAgentIds, subAgentTranscript } from "#claude-code/subagents.ts";
import {
  subAgentsOf,
  type FollowLine,
  type HelperRun,
  type HelperRunners,
  type HelperTarget,
  type SubAgent,
} from "@herdr-ade/agent-port";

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

// How the chat reads the end of a background sub-agent from the parent's transcript, on two fixtures:
// - harness-handback.jsonl, captured: Claude Code 2.1.351 in the Docker harness (`sh test/agents/run.sh handback`). One
//   prompt started four background sub-agents. The first ended and was resumed through SendMessage and ended again; its
//   second notice names the SendMessage call, not the Agent call that started it. The second ended with an ordinary
//   notice, the third had no notice when the run stopped, and the fourth Agent call was refused before it launched.
// - handback-notice.jsonl, written by hand and NOT captured: the notice of a sub-agent that ended through its hand-back,
//   which names its task id and no call (the shape seen on 2026-12-20; the pinned Claude Code offers no sub-agent the
//   hand-back tool offline, so the harness cannot write one).

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

/** The lines of a text with the byte range each holds in its file, from byte `from`, as the helper reports them. */
function linesOfText(text: string, from = 0): FollowLine[] {
  const lines: FollowLine[] = [];
  let start = from;
  for (const part of text.split("\n").slice(0, -1)) {
    const end = start + Buffer.byteLength(part) + 1;
    lines.push({ start, end, text: part });
    start = end;
  }
  return lines;
}

const fixtureLines = (name: string): FollowLine[] => linesOfText(readFileSync(join(FIXTURES, name), "utf8"));

/** The sub-agents of the conversation the lines make, in the order their calls were made. */
function subAgentsAfter(lines: readonly FollowLine[]): readonly SubAgent[] {
  const source = new ClaudeCodeConversation();
  source.reset(lines);
  return subAgentsOf(source.turns());
}

const callOf = (agents: readonly SubAgent[], callId: string): SubAgent | undefined =>
  agents.find((agent) => agent.callId === callId);

/** The entries the list under the input card shows besides main: the sub-agents that run. */
const listed = (agents: readonly SubAgent[]): string[] =>
  agents.filter((agent) => agent.state === "running").map((agent) => agent.callId);

const CAPTURED = fixtureLines("harness-handback.jsonl");

/** The captured transcript followed by one more line: a message the person typed, which hangs off the last answer. */
function capturedThen(personText: string): FollowLine[] {
  const last: { uuid: string; sessionId: string } = JSON.parse(CAPTURED.at(-1)?.text ?? "{}");
  const typed = {
    parentUuid: last.uuid,
    isSidechain: false,
    promptId: "c2000000-0000-4000-8000-000000000001",
    type: "user",
    message: { role: "user", content: personText },
    uuid: "c1000000-0000-4000-8000-000000000001",
    timestamp: "2026-12-21T01:53:00.000Z",
    userType: "external",
    cwd: "/root/handback-work",
    sessionId: last.sessionId,
    version: "2.1.351",
  };
  return [...CAPTURED, ...linesOfText(`${JSON.stringify(typed)}\n`, CAPTURED.at(-1)?.end ?? 0)];
}

/** The notice Claude Code would write for the third sub-agent had it ended: the text a person might quote. */
const NOTICE_OF_THE_RUNNING_ONE = [
  "<task-notification>",
  "<task-id>a5b0013a6f899692f</task-id>",
  "<tool-use-id>toolu_handback_running</tool-use-id>",
  "<status>completed</status>",
  '<summary>Agent "Wait for a long time" finished</summary>',
  "<result>The third helper waited: running-helper-ok.</result>",
  "<usage><subagent_tokens>7474</subagent_tokens><tool_uses>1</tool_uses><duration_ms>300000</duration_ms></usage>",
  "</task-notification>",
].join("\n");

describe("a resumed sub-agent that ended again, in the transcript Claude Code wrote for it", () => {
  it("shows on its card the result, tool uses and time of its second end, whose notice names the SendMessage call and not the Agent call", () => {
    assert.deepEqual(callOf(subAgentsAfter(CAPTURED), "toolu_handback_resumed"), {
      callId: "toolu_handback_resumed",
      kind: "agent",
      agentType: "general-purpose",
      task: "Report twice",
      background: true,
      agentId: "a56f5bca417acbe36",
      state: "done",
      toolUses: 1,
      durationMs: 246,
      summary: "The first helper reported again: second-report-ok.",
    });
  });
});

describe("a sub-agent resumed through SendMessage, between that call and its next end notice, in the transcript Claude Code wrote for it", () => {
  const RESUMED = {
    callId: "toolu_handback_resumed",
    kind: "agent",
    agentType: "general-purpose",
    task: "Report twice",
    background: true,
    agentId: "a56f5bca417acbe36",
    state: "running",
    toolUses: null,
    durationMs: null,
    summary: null,
  };
  // Where the SendMessage call is, and where the second end notice the session wrote is (the first came before the call).
  const SEND_CALL = CAPTURED.findIndex((line) => line.text.includes('"id":"toolu_handback_send","name":"SendMessage"'));
  const SECOND_NOTICE =
    CAPTURED.flatMap((line, at) => (line.text.includes('"kind":"task-notification"') ? [at] : []))[1] ?? -1;

  it("shows its card running and lists it from the SendMessage call, before the call has a result", () => {
    const agents = subAgentsAfter(CAPTURED.slice(0, SEND_CALL + 1));
    assert.deepEqual(callOf(agents, "toolu_handback_resumed"), RESUMED);
    assert.ok(listed(agents).includes("toolu_handback_resumed"));
  });

  it("keeps its card running and listed once the call is answered and until the second notice", () => {
    const agents = subAgentsAfter(CAPTURED.slice(0, SECOND_NOTICE));
    assert.deepEqual(callOf(agents, "toolu_handback_resumed"), RESUMED);
    assert.deepEqual(listed(agents), ["toolu_handback_resumed", "toolu_handback_ordinary", "toolu_handback_running"]);
  });

  it("leaves a sub-agent that ended done when the SendMessage names an agent that is not one of the conversation's", () => {
    const strangers = CAPTURED.map((line) => ({
      ...line,
      text: line.text.replaceAll('"to":"a56f5bca417acbe36"', '"to":"a00000000000000000"'),
    }));
    const agents = subAgentsAfter(strangers.slice(0, SECOND_NOTICE));
    assert.equal(callOf(agents, "toolu_handback_resumed")?.state, "done");
  });

  it("leaves a sub-agent that ended done when the SendMessage call was refused, so nothing resumed it", () => {
    const refused = CAPTURED.map((line) => ({
      ...line,
      text: line.text.includes('"tool_use_id":"toolu_handback_send"')
        ? line.text.replace('"type":"tool_result",', '"type":"tool_result","is_error":true,')
        : line.text,
    }));
    const agents = subAgentsAfter(refused.slice(0, SECOND_NOTICE));
    assert.equal(callOf(agents, "toolu_handback_resumed")?.state, "done");
    assert.ok(!listed(agents).includes("toolu_handback_resumed"));
  });
});

describe("a sub-agent that ended through its hand-back, in a notice written by hand that names its task id and no call", () => {
  const handback = subAgentsAfter(fixtureLines("handback-notice.jsonl"));

  it("shows its card done, with its tool uses, time and what it handed back", () => {
    assert.deepEqual(callOf(handback, "toolu_handback_card"), {
      callId: "toolu_handback_card",
      kind: "agent",
      agentType: "general-purpose",
      task: "Report and hand back",
      background: true,
      agentId: "a7c3e91d2f4b6085a",
      state: "done",
      toolUses: 3,
      durationMs: 41250,
      summary: "Report delivered to your caller.",
    });
  });

  it("leaves the list under the input card", () => {
    assert.deepEqual(listed(handback), []);
  });
});

describe("the sub-agents that ended, the one with no end notice and the call refused, in the captured transcript", () => {
  it("keeps the sub-agent with no end notice listed and running while the ones that ended leave the list", () => {
    const agents = subAgentsAfter(CAPTURED);
    assert.deepEqual(listed(agents), ["toolu_handback_running"]);
    assert.equal(callOf(agents, "toolu_handback_ordinary")?.state, "done");
  });

  it("ends nothing for a person's message that quotes a notice after some words of their own", () => {
    const agents = subAgentsAfter(capturedThen(`Did this one end? ${NOTICE_OF_THE_RUNNING_ONE}`));
    assert.deepEqual(listed(agents), ["toolu_handback_running"]);
  });

  it("ends nothing for a person's message that quotes a notice and nothing else", () => {
    const agents = subAgentsAfter(capturedThen(NOTICE_OF_THE_RUNNING_ONE));
    assert.deepEqual(listed(agents), ["toolu_handback_running"]);
  });

  it("never lists an Agent call that was refused before it launched, which has an error result and no agent id", () => {
    const refused = callOf(subAgentsAfter(CAPTURED), "toolu_handback_refused");
    assert.equal(refused?.state, "failed");
    assert.equal(refused?.agentId, null);
    assert.ok(!listed(subAgentsAfter(CAPTURED)).includes("toolu_handback_refused"));
  });
});

// The ends the parent was told of while it was inside a tool call, on harness-midcall.jsonl, captured: Claude Code 2.1.351
// in the Docker harness (`sh test/agents/run.sh midcall`). One prompt started three background sub-agents, then ran a slow
// shell command. Two sub-agents ended during it; Claude Code wrote each end as an attachment of a queued command (its
// mode and origin say task notification) right after the command's result, not as a user line. The parent then resumed
// the second one through SendMessage and ran a second slow command, during which it ended again; that notice names the
// SendMessage call and was written the same way. The third sub-agent had no notice when the run stopped.
const MIDCALL = fixtureLines("harness-midcall.jsonl");
const ENDED = "toolu_midcall_ended";
const RESUMED_ONE = "toolu_midcall_resumed";
const STILL_RUNNING = "toolu_midcall_running";
/** Where the lines that deliver a notice are, in the order they were written: first end of each, then the second end of the resumed one. */
const NOTICE_LINES = MIDCALL.flatMap((line, at) =>
  line.text.includes('"commandMode":"task-notification"') ? [at] : [],
);
const MIDCALL_SEND = MIDCALL.findIndex((line) => line.text.includes('"id":"toolu_midcall_send","name":"SendMessage"'));

describe("a background sub-agent whose end notice came while the parent was inside a tool call, in the transcript Claude Code wrote for it", () => {
  it("shows its card done, with its tool uses, time and what it reported", () => {
    assert.deepEqual(callOf(subAgentsAfter(MIDCALL), ENDED), {
      callId: ENDED,
      kind: "agent",
      agentType: "general-purpose",
      task: "Report once",
      background: true,
      agentId: "adc644544604bf97d",
      state: "done",
      toolUses: 1,
      durationMs: 142,
      summary: "The first helper reported: first-helper-ok.",
    });
  });

  it("keeps its card running until its notice is written", () => {
    assert.equal(callOf(subAgentsAfter(MIDCALL.slice(0, NOTICE_LINES[0])), ENDED)?.state, "running");
  });

  it("shows its card done as soon as its notice is written, before the parent writes another line", () => {
    const ended = MIDCALL.slice(0, (NOTICE_LINES[0] ?? 0) + 1);
    assert.equal(callOf(subAgentsAfter(ended), ENDED)?.state, "done");
  });

  it("keeps the sub-agent with no notice listed and running once every end is read", () => {
    assert.deepEqual(listed(subAgentsAfter(MIDCALL)), [STILL_RUNNING]);
  });

  it("ends nothing for a message the person sent into the turn that quotes the notice", () => {
    const typed = MIDCALL.map((line, at) =>
      at === NOTICE_LINES[0]
        ? {
            ...line,
            text: line.text
              .replace('"commandMode":"task-notification"', '"commandMode":"prompt"')
              .replace('"origin":{"kind":"task-notification","producer":"session-task"},', ""),
          }
        : line,
    );
    assert.equal(callOf(subAgentsAfter(typed), ENDED)?.state, "running");
  });
});

describe("a background sub-agent resumed through SendMessage and ended again while the parent was inside a tool call, in the transcript Claude Code wrote for it", () => {
  it("shows its card done with its first end from the first notice until the call that resumes it", () => {
    const agent = callOf(subAgentsAfter(MIDCALL.slice(0, MIDCALL_SEND)), RESUMED_ONE);
    assert.equal(agent?.state, "done");
    assert.equal(agent?.summary, "The second helper reported: second-helper-ok.");
  });

  it("shows its card running and lists it from the resuming call until its second notice", () => {
    const agents = subAgentsAfter(MIDCALL.slice(0, NOTICE_LINES[2]));
    assert.equal(callOf(agents, RESUMED_ONE)?.state, "running");
    assert.deepEqual(listed(agents), [RESUMED_ONE, STILL_RUNNING]);
  });

  it("shows its card done with the tool uses, time and words of its second end, which names the SendMessage call", () => {
    assert.deepEqual(callOf(subAgentsAfter(MIDCALL), RESUMED_ONE), {
      callId: RESUMED_ONE,
      kind: "agent",
      agentType: "general-purpose",
      task: "Report twice",
      background: true,
      agentId: "a07afe0c0e29eba33",
      state: "done",
      toolUses: 2,
      durationMs: 16209,
      summary: "The second helper reported again: second-report-ok.",
    });
  });
});

describe("the background sub-agents after earlier pages of the transcript are read, in the transcript Claude Code wrote for them", () => {
  /** The sub-agents of a conversation that loaded the lines from `cut` on first and the lines before it as an earlier page. */
  function afterReadingBack(cut: number): readonly SubAgent[] {
    const source = new ClaudeCodeConversation();
    source.reset(MIDCALL.slice(cut));
    source.prepend(MIDCALL.slice(0, cut));
    return subAgentsOf(source.turns());
  }

  it("shows every sub-agent as it shows after the whole transcript was read, whichever line the first page began at", () => {
    const whole = subAgentsAfter(MIDCALL);
    for (let cut = 1; cut < MIDCALL.length; cut += 1)
      assert.deepEqual(afterReadingBack(cut), whole, `first page from line ${cut}`);
  });

  it("lists only the sub-agent with no notice when the first page held every notice and the page read after it the calls", () => {
    const calls = MIDCALL.findIndex((line) => line.text.includes('"id":"toolu_midcall_slow","name":"Bash"'));
    assert.deepEqual(listed(afterReadingBack(calls)), [STILL_RUNNING]);
  });
});
