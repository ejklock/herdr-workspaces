import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  subAgentsOf,
  type AgentView,
  type SubAgent,
  type ToolCallItem,
  type ToolView,
  type Turn,
  type TurnItem,
} from "@herdr-ade/agent-port";
import type { ChatRows } from "../../src/chat-view/rows.ts";
import {
  callLabel,
  elapsedOf,
  firstLine,
  listedSubAgents,
  statesLabel,
  promptOf,
  statsOf,
  usesAndTime,
  viewingPlaceholder,
} from "../../src/chat-view/subagent-lines.ts";
import type { SubAgentLive } from "../../src/chat-view/subagents.ts";

// What the chat writes about a sub-agent: the line naming the call it runs now, its tool uses and time, the sub-agents
// the list under the card shows, and the prompt the main agent gave it, drawn apart from its own conversation.

const call = (name: string, view: ToolView, input: Record<string, unknown> = {}): ToolCallItem => ({
  kind: "tool-call",
  id: name,
  callId: `call-${name}`,
  name,
  input,
  result: null,
  view,
});
const agent = (id: string, over: Partial<AgentView> = {}): ToolCallItem => ({
  ...call("Agent", {
    kind: "agent",
    agentType: "reviewer",
    task: `task ${id}`,
    background: false,
    agentId: null,
    state: "done",
    toolUses: 3,
    durationMs: 5000,
    summary: "ok",
    ...over,
  }),
  id,
  callId: `call-${id}`,
});
const turnOf = (id: string, items: readonly TurnItem[]): Turn => ({
  id,
  items,
  startedAt: 0,
  endedAt: 1,
  finished: true,
});
const person = (id: string): TurnItem => ({ kind: "person", id, body: [{ kind: "text", text: "go" }], images: [] });
const live = (over: Partial<SubAgentLive> = {}): SubAgentLive => ({
  turns: [],
  loaded: true,
  toolUses: 2,
  current: undefined,
  startedAt: 1000,
  source: undefined,
  ...over,
});

describe("the line naming the call a sub-agent runs", () => {
  it("is the tool's name and what it acts on: a command, a file, a pattern", () => {
    assert.equal(
      callLabel(
        call("Bash", {
          kind: "command",
          command: { kind: "text", text: "sleep 10\necho done" },
          output: [],
          exitCode: null,
        }),
      ),
      "Bash sleep 10",
    );
    assert.equal(callLabel(call("Read", { kind: "read", path: "src/main.ts", detail: null })), "Read src/main.ts");
    assert.equal(callLabel(call("Grep", { kind: "search", pattern: "A after", detail: null })), 'Grep "A after"');
    assert.equal(
      callLabel(
        call("Edit", { kind: "edit", path: "notes.md", change: "update", hunks: [], added: 1, removed: 0, omitted: 0 }),
      ),
      "Edit notes.md",
    );
  });

  it("is a plan's title and a refused call's command, and the bare name for questions", () => {
    assert.equal(
      callLabel(call("ExitPlanMode", { kind: "plan", title: "Rename the parser", state: "waiting" })),
      "ExitPlanMode Rename the parser",
    );
    assert.equal(
      callLabel(call("Bash", { kind: "denied", tool: "Bash", subject: "rm -rf build" })),
      "Bash rm -rf build",
    );
    assert.equal(
      callLabel(call("AskUserQuestion", { kind: "questions", state: "waiting", questions: [] })),
      "AskUserQuestion",
    );
  });

  it("is the bare name for another tool, and a cut command reads as one", () => {
    assert.equal(callLabel(call("WebFetch", { kind: "other" })), "WebFetch");
    assert.equal(
      callLabel(
        call("Bash", {
          kind: "command",
          command: { kind: "elided", line: 0, start: 0, end: 9, bytes: 9000 },
          output: [],
          exitCode: null,
        }),
      ),
      "Bash …",
    );
  });
});

describe("a sub-agent's tool uses and time", () => {
  it("counts its tool uses and writes its time as a turn's", () => {
    assert.equal(usesAndTime(7, 130_000), "7 tool uses · 2 min 10 s");
    assert.equal(usesAndTime(1, null), "1 tool use");
    assert.equal(usesAndTime(null, 4000), "4 s");
    assert.equal(usesAndTime(null, null), "");
  });

  it("is the time the parent reported once it ended, and the time since its first line while it runs", () => {
    const done = { ...(agent("a").view as AgentView), callId: "call-a" };
    assert.equal(elapsedOf(done, live(), 9000), 5000);
    const running = { ...done, state: "running" as const, durationMs: null };
    assert.equal(elapsedOf(running, live({ startedAt: 1000 }), 9000), 8000);
    assert.equal(elapsedOf(running, undefined, 9000), null);
    assert.equal(elapsedOf(running, live({ startedAt: null }), 9000), null);
  });

  it("moves later only while it runs with a known start, reading its own transcript again each time", () => {
    const done = { ...(agent("a").view as AgentView), callId: "call-a" };
    const running = { ...done, state: "running" as const, durationMs: null, toolUses: null };
    let reading = live({ startedAt: 1000, toolUses: 2 });
    const moving = statsOf(running, reading, 9000, () => reading);
    reading = live({ startedAt: 1000, toolUses: 3 });
    assert.deepEqual([moving.words, moving.later?.(61_000)], ["2 tool uses · 8 s", "3 tool uses · 1 min"]);
    const ended = statsOf(done, live(), 9000, () => live());
    assert.deepEqual([ended.words, ended.later], ["3 tool uses · 5 s", undefined]);
    const unstarted = statsOf(running, live({ startedAt: null, toolUses: 1 }), 9000, () => live());
    assert.deepEqual([unstarted.words, unstarted.later], ["1 tool use", undefined]);
  });
});

describe("the sub-agents of a conversation's turns", () => {
  it("are found once per turns array: the same array asked again gives the same answer, a new array a new one", () => {
    const turns = [turnOf("t1", [person("p1"), agent("a"), agent("b", { state: "running" })])];
    const first = subAgentsOf(turns);
    assert.deepEqual(
      first.map((entry) => entry.callId),
      ["call-a", "call-b"],
    );
    assert.equal(subAgentsOf(turns), first);
    assert.notEqual(subAgentsOf([...turns]), first);
  });
});

describe("the sub-agents the list under the card shows", () => {
  it("are those of the last turn that started any, with those still running from earlier turns", () => {
    const turns = [
      turnOf("t1", [person("p1"), agent("old-done"), agent("old-running", { state: "running" })]),
      turnOf("t2", [person("p2"), agent("new-a"), agent("new-b", { state: "failed" })]),
      turnOf("t3", [person("p3")]),
    ];
    assert.deepEqual(
      listedSubAgents(turns).map((entry) => entry.callId),
      ["call-old-running", "call-new-a", "call-new-b"],
    );
  });

  it("are all of them, however many the turn started", () => {
    const many = Array.from({ length: 30 }, (_unused, index) => agent(`a${index}`));
    assert.equal(listedSubAgents([turnOf("t", many)]).length, 30);
  });

  it("are none when no turn started a sub-agent", () => {
    assert.deepEqual(listedSubAgents([turnOf("t", [person("p")])]), []);
  });
});

describe("what the folded list says", () => {
  const states = (...of: SubAgent["state"][]) => of.map((state) => ({ state }));

  it("counts the sub-agents of each state, those that run first, and leaves out a state with none", () => {
    assert.equal(
      statesLabel(states("done", "failed", "running", "done", "failed", "done")),
      "1 running · 3 done · 2 failed",
    );
    assert.equal(statesLabel(states("done")), "1 done");
    assert.equal(statesLabel([]), "");
  });
});

describe("the prompt the main agent gave a sub-agent", () => {
  it("is the person's message of its first turn, taken out of the rows drawn under it", () => {
    const rows: ChatRows = [
      {
        id: "t1",
        rows: [
          { kind: "person", id: "p", text: "Review chat per pane", images: [] },
          { kind: "agent-text", id: "a", markdown: "On it" },
        ],
      },
      { id: "t2", rows: [{ kind: "agent-text", id: "b", markdown: "Done" }] },
    ];
    const split = promptOf(rows);
    assert.equal(split.prompt, "Review chat per pane");
    assert.deepEqual(
      split.turns.map((turn) => turn.rows.map((row) => row.id)),
      [["a"], ["b"]],
    );
  });

  it("is absent while the first turn holds no message", () => {
    const rows: ChatRows = [{ id: "t1", rows: [{ kind: "agent-text", id: "a", markdown: "On it" }] }];
    assert.deepEqual(promptOf(rows), { prompt: undefined, turns: rows });
    assert.deepEqual(promptOf([]), { prompt: undefined, turns: [] });
  });
});

describe("the words around a sub-agent", () => {
  it("takes the first line that holds text of what it reported", () => {
    assert.equal(firstLine("\n  The slow helper waited.\nMore"), "The slow helper waited.");
    assert.equal(firstLine(null), undefined);
    assert.equal(firstLine(" \n "), undefined);
  });

  it("tells the person the field still writes to the main agent", () => {
    assert.equal(
      viewingPlaceholder("reviewer"),
      "Viewing reviewer (read-only) — Esc back to main; messages go to main",
    );
  });
});
