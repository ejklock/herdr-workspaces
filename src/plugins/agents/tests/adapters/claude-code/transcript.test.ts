import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { appendFile, copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ClaudeCodeConversation } from "../../../src/adapters/claude-code/transcript.ts";
import { landings, type PendingMessage } from "../../../src/chat-view/pending.ts";
import { createTranscriptFollower, type FollowLine } from "../../../src/follow/follow.ts";
import { helperTargetDir } from "../../follow/helper-target-dir.ts";
import { createHelperRunners, type HelperHost, type HelperTarget } from "../../../src/helper/runner.ts";
import { HELPER_VERSION } from "../../../src/helper/version.ts";
import type { Exec } from "../../../src/reader/read.ts";
import type { Body, ConversationSource, Turn, TurnItem } from "../../../src/port/conversation.ts";

// The adapter on the transcript Claude Code 2.1.351 wrote in the Docker harness, on small hand-written transcripts for
// the cases that harness turn does not hold (see fixtures/README.md), and with the real helper between the file and
// the adapter. Nothing here touches a real Claude Code session.

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(HERE, "fixtures");

/** The lines of a fixture with the byte range each holds in its file, as the helper reports them. */
function fixtureLines(name: string): FollowLine[] {
  return linesOfText(readFileSync(join(FIXTURES, name), "utf8"));
}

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

/** Lines made from records or raw texts, one after the other from `from`, as the helper would report them. */
const linesOf = (records: readonly (object | string)[], from = 0): FollowLine[] =>
  linesOfText(
    records.map((record) => `${typeof record === "string" ? record : JSON.stringify(record)}\n`).join(""),
    from,
  );

const at = (second: number): string => `2026-12-17T10:00:${String(second).padStart(2, "0")}.000Z`;
const person = (uuid: string, parent: string | null, second: number, content: unknown, more: object = {}) => ({
  type: "user",
  uuid,
  parentUuid: parent,
  isSidechain: false,
  timestamp: at(second),
  message: { role: "user", content },
  ...more,
});
const agent = (
  uuid: string,
  parent: string | null,
  second: number,
  id: string,
  content: unknown[],
  stop: string | null,
) => ({
  type: "assistant",
  uuid,
  parentUuid: parent,
  isSidechain: false,
  timestamp: at(second),
  message: { id, role: "assistant", content, stop_reason: stop },
});
const said = (text: string) => ({ type: "text", text });

const flat = (body: Body): string =>
  body.map((part) => (part.kind === "text" ? part.text : `[${part.bytes} bytes]`)).join("");

/** One short text per item, so a whole conversation reads as one list. */
function outline(turns: readonly Turn[]): string[][] {
  const describeItem = (item: TurnItem): string => {
    switch (item.kind) {
      case "person":
        return `person: ${flat(item.body)}`;
      case "agent-text":
        return `agent: ${flat(item.body)}`;
      case "tool-call":
        return `tool: ${item.name}`;
      case "notice":
        return `notice: ${item.reason}`;
      default: {
        const unreachable: never = item;
        return unreachable;
      }
    }
  };
  return turns.map((turn) => turn.items.map(describeItem));
}

/** A conversation source loaded with the lines of one fixture. */
function loaded(name: string): { source: ClaudeCodeConversation; lines: FollowLine[] } {
  const lines = fixtureLines(name);
  const source = new ClaudeCodeConversation();
  source.reset(lines);
  return { source, lines };
}

const toolCall = (turns: readonly Turn[], callId: string) => {
  for (const turn of turns)
    for (const item of turn.items) if (item.kind === "tool-call" && item.callId === callId) return item;
  return undefined;
};

describe("the conversation of a transcript Claude Code wrote", () => {
  it("is the person's text, the tool call with its result and the agent's reply, finished", () => {
    const { source } = loaded("harness-turn.jsonl");
    const [turn, ...others] = source.turns();
    assert.equal(others.length, 0);
    assert.ok(turn);
    assert.deepEqual(outline([turn]), [
      [
        "person: Run the shell command `echo fake-tool-ok` and tell me what it printed.",
        "tool: Bash",
        `agent: ${replyOfHarness()}`,
      ],
    ]);
    const call = toolCall([turn], "toolu_mock_1");
    assert.deepEqual(call?.input, { command: "echo fake-tool-ok", description: "Print fake-tool-ok" });
    assert.deepEqual(call?.result, { body: [{ kind: "text", text: "fake-tool-ok" }], isError: false, images: [] });
    assert.equal(turn.finished, true);
    assert.equal(turn.startedAt, Date.parse("2026-12-18T00:06:31.151Z"));
    assert.equal(turn.endedAt, Date.parse("2026-12-18T00:06:31.266Z"));
  });
});

/** The text of the last reply of the steer fixture, read from the fixture's own last assistant line. */
function replyOfSteer(): string {
  const last = fixtureLines("harness-steer.jsonl")
    .filter((line) => line.text.includes('"type":"assistant"'))
    .at(-1);
  const content = (JSON.parse(last?.text ?? "{}") as { message: { content: { text: string }[] } }).message.content;
  return content[0]?.text ?? "";
}

const STEERED = "Steered from the card into the running turn.";
const QUEUED = "Queued from the card while the turn runs.";

describe("a message the person sent into a running turn, in the transcript Claude Code wrote for it", () => {
  it("is one person's item with its exact text, after what the agent wrote before it and before what it wrote after", () => {
    const { source } = loaded("harness-steer.jsonl");
    assert.deepEqual(outline(source.turns()), [
      ["person: Wait here until I stop you.", "agent: Holding here until you stop me.", "tool: Bash"],
      [`person: ${STEERED}`, `agent: ${replyOfSteer()}`],
      [`person: ${QUEUED}`, `agent: ${replyOfSteer()}`],
    ]);
  });

  it("shows the message once though a queue operation and an attachment both carry its text", () => {
    const { source } = loaded("harness-steer.jsonl");
    const shown = source
      .turns()
      .flatMap((turn) => turn.items)
      .filter((item) => item.kind === "person" && flat(item.body) === STEERED);
    assert.equal(shown.length, 1);
  });

  it("leaves a message queued in the chat and sent after the turn as its one ordinary user line", () => {
    const { source } = loaded("harness-steer.jsonl");
    const sent = source
      .turns()
      .flatMap((turn) => turn.items)
      .filter((item) => item.kind === "person" && flat(item.body) === QUEUED);
    assert.equal(sent.length, 1);
  });

  it("starts the turn the agent answers it in, at the time Claude Code gave it", () => {
    const { source } = loaded("harness-steer.jsonl");
    assert.equal(source.turns()[1]?.startedAt, Date.parse("2026-12-20T00:31:31.368Z"));
  });

  /** A question and the agent's first words, the given attachment line, and the agent going on after it, as the chain runs through the attachment. */
  const withAttachment = (attachment: object, more: object = {}) => {
    const source = new ClaudeCodeConversation();
    source.reset(
      linesOf([
        person("p1", null, 0, "start"),
        agent("a1", "p1", 1, "m1", [said("working")], "tool_use"),
        { type: "attachment", uuid: "t1", parentUuid: "a1", isSidechain: false, timestamp: at(5), attachment, ...more },
        agent("a2", "t1", 6, "m2", [said("going on")], "end_turn"),
      ]),
    );
    return outline(source.turns());
  };
  const START_ONLY = [["person: start", "agent: working", "agent: going on"]];

  it("draws the text of a queued command that the person sent, between the agent's words before it and after it", () => {
    assert.deepEqual(
      withAttachment({
        type: "queued_command",
        prompt: "say it again",
        commandMode: "prompt",
        origin: { kind: "human" },
      }),
      [
        ["person: start", "agent: working"],
        ["person: say it again", "agent: going on"],
      ],
    );
  });

  const notThePersons: [string, object][] = [
    [
      "a peer's message that the transcript marks isMeta",
      {
        type: "queued_command",
        prompt: "text of a peer",
        commandMode: "prompt",
        origin: { kind: "peer" },
        isMeta: true,
      },
    ],
    [
      "a message the person sent that the transcript marks isMeta",
      {
        type: "queued_command",
        prompt: "text marked meta",
        commandMode: "prompt",
        origin: { kind: "human" },
        isMeta: true,
      },
    ],
    [
      "a plugin's message",
      { type: "queued_command", prompt: "text of a plugin", commandMode: "prompt", origin: { kind: "plugin" } },
    ],
    [
      "a message of an automatic continuation",
      {
        type: "queued_command",
        prompt: "text of a continuation",
        commandMode: "prompt",
        origin: { kind: "auto-continuation" },
      },
    ],
    [
      "a task's notification",
      {
        type: "queued_command",
        prompt: "a task finished",
        commandMode: "task-notification",
        origin: { kind: "task-notification" },
      },
    ],
    [
      "a queued command with an empty prompt",
      { type: "queued_command", prompt: "", commandMode: "prompt", origin: { kind: "human" } },
    ],
    [
      "an attachment of another kind",
      { type: "date", prompt: "text of another kind of attachment", commandMode: "prompt" },
    ],
  ];
  for (const [what, attachment] of notThePersons) {
    it(`leaves out ${what}`, () => {
      assert.deepEqual(withAttachment(attachment), START_ONLY);
    });
  }

  it("leaves out a queued command of a sub-agent", () => {
    assert.deepEqual(
      withAttachment(
        { type: "queued_command", prompt: "text of a sub-agent", commandMode: "prompt", origin: { kind: "human" } },
        { isSidechain: true },
      ),
      START_ONLY,
    );
  });

  it("leaves out the queue operations, which carry no line of the chain", () => {
    const source = new ClaudeCodeConversation();
    source.reset(
      linesOf([
        person("p1", null, 0, "start"),
        agent("a1", "p1", 1, "m1", [said("working")], "end_turn"),
        { type: "queue-operation", operation: "enqueue", timestamp: at(2), content: "text of a queue operation" },
        { type: "queue-operation", operation: "remove", timestamp: at(3) },
      ]),
    );
    assert.deepEqual(outline(source.turns()), [["person: start", "agent: working"]]);
  });

  it("lands the pending row of the steered message on the line that holds it", () => {
    const { source } = loaded("harness-steer.jsonl");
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

describe("the views of the calls Claude Code ran for the edit prompt", () => {
  const add = (text: string) => ({ op: "add", text: { kind: "text", text } }) as const;
  const remove = (text: string) => ({ op: "remove", text: { kind: "text", text } }) as const;
  const keep = (text: string) => ({ op: "context", text: { kind: "text", text } }) as const;

  it("show the Write as the four lines it put in the new file, numbered from 1", () => {
    const { source } = loaded("harness-edit.jsonl");
    assert.deepEqual(toolCall(source.turns(), "toolu_mock_2")?.view, {
      kind: "edit",
      path: "/work/notes.txt",
      change: "create",
      hunks: [
        {
          oldStart: null,
          newStart: 1,
          lines: [add("# Notes"), add("count = [3]"), add('name = "alpha"'), add("done = false")],
        },
      ],
      added: 4,
      removed: 0,
      omitted: 0,
    });
  });

  it("show the Read as the file and how many lines Claude Code says it read", () => {
    const { source } = loaded("harness-edit.jsonl");
    assert.deepEqual(toolCall(source.turns(), "toolu_mock_3")?.view, {
      kind: "read",
      path: "/work/notes.txt",
      detail: "5 lines",
    });
  });

  it("show the Edit as the patch Claude Code recorded: line 1 on, one line removed and one added", () => {
    const { source } = loaded("harness-edit.jsonl");
    assert.deepEqual(toolCall(source.turns(), "toolu_mock_4")?.view, {
      kind: "edit",
      path: "/work/notes.txt",
      change: "update",
      hunks: [
        {
          oldStart: 1,
          newStart: 1,
          lines: [
            keep("# Notes"),
            remove("count = [3]"),
            add("count = [4]"),
            keep('name = "alpha"'),
            keep("done = false"),
          ],
        },
      ],
      added: 1,
      removed: 1,
      omitted: 0,
    });
  });

  it("show the Edit from its strings with no line numbers until its result arrives, then as the patch", () => {
    const lines = fixtureLines("harness-edit.jsonl");
    const answer = lines.findIndex((line) => line.text.includes('"tool_use_id":"toolu_mock_4"'));
    assert.ok(answer > 0);
    const source = new ClaudeCodeConversation();
    source.reset(lines.slice(0, answer));
    assert.deepEqual(toolCall(source.turns(), "toolu_mock_4")?.view, {
      kind: "edit",
      path: "/work/notes.txt",
      change: "update",
      hunks: [{ oldStart: null, newStart: null, lines: [remove("count = [3]"), add("count = [4]")] }],
      added: 1,
      removed: 1,
      omitted: 0,
    });
    source.append(lines.slice(answer));
    const view = toolCall(source.turns(), "toolu_mock_4")?.view;
    assert.equal(view?.kind === "edit" ? view.hunks[0]?.oldStart : undefined, 1);
  });

  it("show the command as its text and the lines it printed, with no exit status, which Claude Code does not record", () => {
    const { source } = loaded("harness-edit.jsonl");
    const view = toolCall(source.turns(), "toolu_mock_5")?.view;
    assert.equal(view?.kind, "command");
    if (view?.kind !== "command") return;
    assert.deepEqual(view.command, { kind: "text", text: "sleep 15 && cat -n /work/notes.txt && ls -la /work" });
    assert.deepEqual(
      view.output.slice(0, 5),
      ["     1\t# Notes", "     2\tcount = [4]", '     3\tname = "alpha"', "     4\tdone = false", "total 4"].map(
        (text) => ({ kind: "text", text }),
      ),
    );
    assert.equal(view.exitCode, null);
  });

  it("show the shell call of the first harness turn as its command and its output", () => {
    const { source } = loaded("harness-turn.jsonl");
    assert.deepEqual(toolCall(source.turns(), "toolu_mock_1")?.view, {
      kind: "command",
      command: { kind: "text", text: "echo fake-tool-ok" },
      output: [{ kind: "text", text: "fake-tool-ok" }],
      exitCode: null,
    });
  });
});

/** The text of the harness turn's final reply, read from the fixture's own last assistant line. */
function replyOfHarness(): string {
  const last = fixtureLines("harness-turn.jsonl")
    .filter((line) => line.text.includes('"type":"assistant"'))
    .at(-1);
  const content = (JSON.parse(last?.text ?? "{}") as { message: { content: { text: string }[] } }).message.content;
  return content[0]?.text ?? "";
}

describe("what is not part of the conversation", () => {
  const rules: [string, string][] = [
    ["a line marked isMeta", "meta text the person never typed"],
    ["a message a tool call produced (sourceToolUseID)", "Base directory for this skill"],
    ["a compaction's summary message (isCompactSummary)", "Summary of the compacted history"],
    ["a message shown only in the transcript (isVisibleInTranscriptOnly)", "a note visible only in the transcript"],
    ["a message whose origin is not the person's", "a message from a channel"],
    ["a reminder in a system-reminder tag", "the agent's private reminder"],
    ["a local command's caveat", "Caveat: the messages below were generated"],
    ["a local command's output", "output of a local command"],
    ["a progress line", "hook_progress"],
    ["an attachment line", "hook text"],
    ["a system line that is not a compaction", "an informational system line"],
    ["a thinking block", "private reasoning"],
    ["a line of a sub-agent (isSidechain), even the last one written", "what a sub-agent said"],
  ];
  for (const [rule, marker] of rules) {
    it(`leaves out ${rule}`, () => {
      const { source } = loaded("hidden-lines.jsonl");
      const shown = JSON.stringify(source.turns());
      assert.ok(shown.includes("the real answer"), "the conversation around it is kept");
      assert.equal(shown.includes(marker), false, `${marker} is shown`);
    });
  }

  it("keeps drawing the main turns when the last line written is a sub-agent's, whose parent is off the main chain", () => {
    const lines = fixtureLines("linear.jsonl");
    const last = lines.at(-1)?.end ?? 0;
    const source = new ClaudeCodeConversation();
    source.reset([
      ...lines,
      ...linesOf(
        [{ ...agent("side9", "nowhere", 9, "m9", [said("a sub-agent's work")], "end_turn"), isSidechain: true }],
        last,
      ),
    ]);
    assert.deepEqual(outline(source.turns()), [
      ["person: question one", "agent: answer one"],
      ["person: question two", "agent: answer two"],
      ["person: question three", "agent: answer three"],
    ]);
  });

  it("keeps the person's messages and the agent's text, and shows a typed command as the person typed it", () => {
    const { source } = loaded("hidden-lines.jsonl");
    assert.deepEqual(outline(source.turns()), [
      ["person: the real question", "agent: the real answer"],
      ["person: /review main", "agent: reviewed"],
    ]);
  });

  it("shows an interrupt marker as a notice and not as a message of the person", () => {
    const source = new ClaudeCodeConversation();
    source.reset(
      linesOf([
        person("u1", null, 0, "go on"),
        agent("a1", "u1", 1, "m1", [said("working")], "tool_use"),
        person("u2", "a1", 2, [{ type: "text", text: "[Request interrupted by user]" }]),
      ]),
    );
    assert.deepEqual(outline(source.turns()), [["person: go on", "agent: working", "notice: interrupted"]]);
  });

  it("leaves out a message that a refusal fallback retracted", () => {
    const source = new ClaudeCodeConversation();
    source.reset(
      linesOf([
        person("u1", null, 0, "Draft the release notes"),
        { ...agent("a1", "u1", 1, "m1", [said("I can't help with that.")], "end_turn"), apiBlockIndex: 0 },
        {
          type: "system",
          subtype: "model_refusal_fallback",
          uuid: "f1",
          parentUuid: "a1",
          timestamp: at(2),
          retractedMessageUuids: ["a1"],
        },
        { ...agent("a2", "f1", 3, "m2", [said("Here are the release notes.")], "end_turn"), apiBlockIndex: 0 },
      ]),
    );
    assert.deepEqual(outline(source.turns()), [
      ["person: Draft the release notes", "agent: Here are the release notes."],
    ]);
  });

  it("draws one block once when two lines of the chain carry the same message id and block index", () => {
    const source = new ClaudeCodeConversation();
    source.reset(
      linesOf([
        person("u1", null, 0, "q"),
        { ...agent("a1", "u1", 1, "m1", [said("the block")], null), apiBlockIndex: 0 },
        { ...agent("a1b", "a1", 2, "m1", [said("the block")], "end_turn"), apiBlockIndex: 0 },
        { ...agent("a2", "a1b", 3, "m1", [said("the next block")], "end_turn"), apiBlockIndex: 1 },
      ]),
    );
    assert.deepEqual(outline(source.turns()), [["person: q", "agent: the block", "agent: the next block"]]);
  });

  it("draws the copy of a block the chain passes through, not the one beside it, when two lines carry the same block", () => {
    const source = new ClaudeCodeConversation();
    source.reset(
      linesOf([
        person("u1", null, 0, "q"),
        { ...agent("copy", "u1", 1, "m1", [said("copied block")], null), apiBlockIndex: 0 },
        { ...agent("a1", "u1", 2, "m1", [said("the block")], "tool_use"), apiBlockIndex: 0 },
        { ...agent("a2", "a1", 3, "m2", [said("after")], "end_turn"), apiBlockIndex: 0 },
      ]),
    );
    assert.deepEqual(outline(source.turns()), [["person: q", "agent: the block", "agent: after"]]);
  });

  it("never draws a teammate's lines, and never ends the chain at one even when it is the last line written", () => {
    const source = new ClaudeCodeConversation();
    source.reset(
      linesOf([
        person("u1", null, 0, "q"),
        agent("a1", "u1", 1, "m1", [said("main answer")], "end_turn"),
        { ...agent("t1", "elsewhere", 2, "m9", [said("what a teammate said")], "end_turn"), teamName: "research" },
        { ...person("t2", "t1", 3, "a message in a teammate's chat"), teamName: "research" },
      ]),
    );
    assert.deepEqual(outline(source.turns()), [["person: q", "agent: main answer"]]);
  });
});

describe("the agent's message and its tool calls", () => {
  it("turns assistant lines that share one message id into one run of items in block order", () => {
    const { source } = loaded("images-and-elided.jsonl");
    assert.deepEqual(outline(source.turns()), [
      ["person: look at this", "agent: a long text:", "agent: [80000 bytes]", "tool: Write"],
    ]);
  });

  it("pairs a tool call with the result of the same id, whatever the form of its content", () => {
    const { source } = loaded("tool-results.jsonl");
    const turns = source.turns();
    assert.deepEqual(toolCall(turns, "toolu_text")?.result, {
      body: [{ kind: "text", text: "contents of a.txt" }],
      isError: false,
      images: [],
    });
    assert.deepEqual(toolCall(turns, "toolu_blocks")?.result, {
      body: [{ kind: "text", text: "first block\nsecond block" }],
      isError: true,
      images: [],
    });
    assert.deepEqual(toolCall(turns, "toolu_image")?.result, {
      body: [{ kind: "text", text: "an image follows" }],
      isError: false,
      images: [{ kind: "image", line: 4000, start: 4210, end: 9210, mediaType: "image/png", bytes: 3750 }],
    });
  });

  it("gives a call with no result yet a null result, and pairs it when the result arrives in a later append", () => {
    const lines = fixtureLines("tool-results.jsonl");
    const source = new ClaudeCodeConversation();
    source.reset(lines.slice(0, 2));
    assert.equal(toolCall(source.turns(), "toolu_text")?.result, null);
    source.append(lines.slice(2, 3));
    assert.deepEqual(toolCall(source.turns(), "toolu_text")?.result, {
      body: [{ kind: "text", text: "contents of a.txt" }],
      isError: false,
      images: [],
    });
    source.append(lines.slice(3));
    assert.equal(toolCall(source.turns(), "toolu_pending")?.result, null);
  });

  it("recovers the result of each parallel call, though it hangs off its own call and not off the chain", () => {
    const { source } = loaded("parallel-tools.jsonl");
    const turns = source.turns();
    assert.deepEqual(outline(turns), [["person: run two commands", "tool: Bash", "tool: Bash", "agent: both ran"]]);
    assert.equal(flat(toolCall(turns, "toolu_1")?.result?.body ?? []), "one");
    assert.equal(flat(toolCall(turns, "toolu_2")?.result?.body ?? []), "two");
  });

  it("recovers the calls and results of a message when a dead-end result is the last line written", () => {
    const lines = fixtureLines("parallel-tools.jsonl");
    const reordered = linesOf([lines[0], lines[1], lines[2], lines[4], lines[3]].map((line) => line?.text ?? ""));
    const source = new ClaudeCodeConversation();
    source.reset(reordered);
    const turns = source.turns();
    assert.deepEqual(outline(turns), [["person: run two commands", "tool: Bash", "tool: Bash"]]);
    assert.equal(flat(toolCall(turns, "toolu_1")?.result?.body ?? []), "one");
    assert.equal(flat(toolCall(turns, "toolu_2")?.result?.body ?? []), "two");
  });
});

describe("whether a turn finished, and how long it took", () => {
  it("is finished when its last assistant message ended with end_turn", () => {
    const source = new ClaudeCodeConversation();
    source.reset(linesOf([person("u1", null, 0, "q"), agent("a1", "u1", 5, "m1", [said("done")], "end_turn")]));
    const [turn] = source.turns();
    assert.equal(turn?.finished, true);
  });

  it("is not finished while its last assistant message wants a tool, or stopped for another reason", () => {
    for (const stop of ["tool_use", "max_tokens", null]) {
      const source = new ClaudeCodeConversation();
      source.reset(linesOf([person("u1", null, 0, "q"), agent("a1", "u1", 5, "m1", [said("so far")], stop)]));
      assert.equal(source.turns()[0]?.finished, false, `stop reason ${String(stop)}`);
    }
  });

  it("is not finished when the person has sent nothing and the agent has not answered", () => {
    const source = new ClaudeCodeConversation();
    source.reset(linesOf([person("u1", null, 0, "q")]));
    assert.equal(source.turns()[0]?.finished, false);
  });

  it("is finished when the person's next message began, whatever its last assistant message said", () => {
    const source = new ClaudeCodeConversation();
    source.reset(
      linesOf([
        person("u1", null, 0, "q1"),
        agent("a1", "u1", 5, "m1", [said("cut off")], "tool_use"),
        person("u2", "a1", 9, "q2"),
      ]),
    );
    const [first, second] = source.turns();
    assert.equal(first?.finished, true);
    assert.equal(second?.finished, false);
  });

  it("is finished when an interrupt notice ends it, though its last assistant message wanted a tool", () => {
    const source = new ClaudeCodeConversation();
    source.reset(
      linesOf([
        person("u1", null, 0, "go on"),
        agent(
          "a1",
          "u1",
          1,
          "m1",
          [{ type: "tool_use", id: "toolu_1", name: "Bash", input: { command: "sleep 60" } }],
          "tool_use",
        ),
        person("u2", "a1", 2, [
          {
            type: "tool_result",
            tool_use_id: "toolu_1",
            content: "[Request interrupted by user for tool use]",
            is_error: true,
          },
        ]),
        person("u3", "u2", 3, [{ type: "text", text: "[Request interrupted by user for tool use]" }]),
      ]),
    );
    const [turn, ...others] = source.turns();
    assert.equal(others.length, 0);
    assert.deepEqual(outline([turn as Turn]), [["person: go on", "tool: Bash", "notice: interrupted"]]);
    assert.equal(turn?.finished, true);
    assert.equal(turn?.endedAt, Date.parse(at(3)));
  });

  it("is not finished by an interrupt notice that a later assistant message answers", () => {
    const source = new ClaudeCodeConversation();
    source.reset(
      linesOf([
        person("u1", null, 0, "go on"),
        person("u2", "u1", 1, [{ type: "text", text: "[Request interrupted by user]" }]),
        agent("a1", "u2", 2, "m1", [said("continuing")], "tool_use"),
      ]),
    );
    assert.equal(source.turns()[0]?.finished, false);
  });

  it("runs from the person's message to the last line of the turn, tool results and bookkeeping lines included", () => {
    const { source } = loaded("linear.jsonl");
    const [first, second] = source.turns();
    assert.equal(first?.startedAt, Date.parse(at(0)));
    assert.equal(first?.endedAt, Date.parse(at(1)));
    assert.equal(second?.startedAt, Date.parse(at(2)));
    assert.equal(second?.endedAt, Date.parse(at(3)));
    const withTool = new ClaudeCodeConversation();
    withTool.reset(fixtureLines("tool-results.jsonl"));
    assert.equal(withTool.turns()[0]?.startedAt, Date.parse(at(0)));
    assert.equal(withTool.turns()[0]?.endedAt, Date.parse(at(7)));
  });

  it("has no time where no line gives a readable one", () => {
    const source = new ClaudeCodeConversation();
    source.reset(linesOf([{ ...person("u1", null, 0, "q"), timestamp: "yesterday" }]));
    assert.equal(source.turns()[0]?.startedAt, null);
    assert.equal(source.turns()[0]?.endedAt, null);
  });
});

describe("a line or a block that is damaged", () => {
  it("is skipped and the rest kept, without throwing", () => {
    const { source } = loaded("damaged.jsonl");
    assert.deepEqual(outline(source.turns()), [
      ["person: a question before the damage", "agent: kept text", "agent: kept second text"],
    ]);
  });

  it("does not throw on a reference that is malformed or on input nested far deeper than a sensible tool call", () => {
    const deep = `${"[".repeat(3000)}${"]".repeat(3000)}`;
    const source = new ClaudeCodeConversation();
    source.reset(
      linesOf([
        person("u1", null, 0, [
          said("see"),
          { image: { line: "x", start: 1, end: 2, media_type: "image/png", bytes: 3 } },
          { image: { line: 1, start: 9, end: 2, media_type: "image/png", bytes: 3 } },
        ]),
        `{"type":"assistant","uuid":"a1","parentUuid":"u1","message":{"id":"m1","content":[{"type":"tool_use","id":"t1","name":"X","input":{"deep":${deep}}}],"stop_reason":"end_turn"}}`,
      ]),
    );
    const [turn] = source.turns();
    assert.equal(turn?.items[0]?.kind === "person" ? turn.items[0].images.length : -1, 0);
    assert.equal(toolCall([turn as Turn], "t1")?.name, "X");
  });
});

describe("images and parts the helper left out", () => {
  it("carries an image's line, range, media type and size so its bytes can be fetched later", () => {
    const { source } = loaded("images-and-elided.jsonl");
    const [first] = source.turns()[0]?.items ?? [];
    assert.deepEqual(first, {
      kind: "person",
      id: first?.id,
      body: [{ kind: "text", text: "look at this" }],
      images: [{ kind: "image", line: 100, start: 150, end: 5150, mediaType: "image/jpeg", bytes: 3750 }],
    });
  });

  it("carries an elided part's size and range, in the agent's text, a tool's input and a tool's result", () => {
    const { source } = loaded("images-and-elided.jsonl");
    const turns = source.turns();
    const text = turns[0]?.items[2];
    assert.deepEqual(text?.kind === "agent-text" ? text.body : undefined, [
      { kind: "elided", line: 900, start: 950, end: 80950, bytes: 80000 },
    ]);
    const call = toolCall(turns, "toolu_w");
    assert.deepEqual(call?.input, {
      file_path: "/work/big.txt",
      content: { kind: "elided", line: 1200, start: 1300, end: 99999, bytes: 98699 },
    });
    assert.deepEqual(call?.result?.body, [{ kind: "elided", line: 2000, start: 2100, end: 90000, bytes: 87900 }]);
  });

  it("never passes the helper's reference JSON on to a view", () => {
    const { source } = loaded("images-and-elided.jsonl");
    const shown = JSON.stringify(source.turns());
    assert.equal(shown.includes('"media_type"'), false);
    assert.equal(shown.includes('"elided":'), false);
    assert.equal(shown.includes('"image":'), false);
  });
});

describe("the chain from the latest line", () => {
  it("leaves out the lines of an abandoned branch after an edited message", () => {
    const { source } = loaded("branches.jsonl");
    assert.deepEqual(outline(source.turns()), [
      ["person: first question", "agent: first answer"],
      ["person: edited question", "agent: edited answer"],
    ]);
  });

  it("joins a compaction across its logicalParentUuid and shows one notice", () => {
    const { source } = loaded("compaction.jsonl");
    assert.deepEqual(outline(source.turns()), [
      ["person: question before", "agent: answer before", "notice: compaction"],
      ["person: question after", "agent: answer after"],
    ]);
    const notice = source.turns()[0]?.items[2];
    assert.equal(notice?.kind === "notice" ? notice.text : undefined, "Conversation compacted");
  });

  it("starts the chain at a line whose parent is not loaded, and extends it backward when the parent's page comes", () => {
    const lines = fixtureLines("linear.jsonl");
    const source = new ClaudeCodeConversation();
    source.reset(lines.slice(3));
    const startOfWindow = source.turns();
    assert.deepEqual(outline(startOfWindow), [
      ["agent: answer two"],
      ["person: question three", "agent: answer three"],
    ]);
    assert.equal(startOfWindow[0]?.items[0]?.kind, "agent-text");

    source.prepend(lines.slice(0, 3));
    assert.deepEqual(outline(source.turns()), [
      ["person: question one", "agent: answer one"],
      ["person: question two", "agent: answer two"],
      ["person: question three", "agent: answer three"],
    ]);
  });

  it("repeats no item when an earlier page overlaps the window", () => {
    const lines = fixtureLines("linear.jsonl");
    const source = new ClaudeCodeConversation();
    source.reset(lines.slice(2));
    source.prepend(lines.slice(0, 4));
    assert.deepEqual(outline(source.turns()), [
      ["person: question one", "agent: answer one"],
      ["person: question two", "agent: answer two"],
      ["person: question three", "agent: answer three"],
    ]);
  });

  it("keeps a turn whole when the page edge falls inside it, and names it after the person's message once that arrives", () => {
    const lines = fixtureLines("linear.jsonl");
    const source = new ClaudeCodeConversation();
    source.reset(lines.slice(3));
    assert.deepEqual(
      source.turns().map((turn) => turn.id),
      ["a2:0", "u3"],
    );
    source.prepend(lines.slice(2, 3));
    const turns = source.turns();
    assert.deepEqual(outline(turns).slice(0, 2), [
      ["person: question two", "agent: answer two"],
      ["person: question three", "agent: answer three"],
    ]);
    assert.deepEqual(
      turns.map((turn) => turn.id),
      ["u2", "u3"],
    );
  });

  describe("a compaction that preserves messages", () => {
    const before = [
      person("p1", null, 0, "First question"),
      agent("a1", "p1", 1, "m1", [said("First answer")], "end_turn"),
      { type: "system", subtype: "turn_duration", uuid: "t1", parentUuid: "a1", timestamp: at(2) },
      person("p2", "t1", 3, "Second question"),
      agent("a2", "p2", 4, "m2", [said("Second answer")], "end_turn"),
      { type: "system", subtype: "turn_duration", uuid: "t2", parentUuid: "a2", timestamp: at(5) },
    ];
    const boundary = (more: object) => ({
      type: "system",
      subtype: "compact_boundary",
      uuid: "b1",
      parentUuid: null,
      timestamp: at(6),
      content: "Conversation compacted",
      ...more,
    });
    const after = [
      person("s1", "b1", 7, "Summary: two questions were answered.", {
        isCompactSummary: true,
        isVisibleInTranscriptOnly: true,
      }),
      person("p3", "s1", 8, "Third question"),
      agent("a3", "p3", 9, "m3", [said("Third answer")], "end_turn"),
    ];
    const all = [
      ["person: First question", "agent: First answer"],
      ["person: Second question", "agent: Second answer", "notice: compaction"],
      ["person: Third question", "agent: Third answer"],
    ];
    const forms: [string, object][] = [
      [
        "preserved messages",
        { logicalParentUuid: "t2", compactMetadata: { preservedMessages: { anchorUuid: "s1", uuids: ["p2", "a2"] } } },
      ],
      [
        "a preserved segment",
        {
          logicalParentUuid: "t2",
          compactMetadata: { preservedSegment: { headUuid: "p2", anchorUuid: "s1", tailUuid: "t2" } },
        },
      ],
      [
        "a preserved segment and no logical parent",
        { compactMetadata: { preservedSegment: { headUuid: "p2", anchorUuid: "s1", tailUuid: "t2" } } },
      ],
    ];
    for (const [name, more] of forms) {
      it(`keeps the history above it when it names ${name}`, () => {
        const source = new ClaudeCodeConversation();
        source.reset(linesOf([...before, boundary(more), ...after]));
        assert.deepEqual(outline(source.turns()), all);
      });
    }

    it("keeps the history above it when its logical parent is a preserved line written after the boundary", () => {
      const source = new ClaudeCodeConversation();
      source.reset(
        linesOf([
          person("u1", null, 0, "old question"),
          agent("a1", "u1", 1, "m1", [said("old answer")], "end_turn"),
          boundary({ logicalParentUuid: "p2" }),
          person("s1", "b1", 7, "Summary", { isCompactSummary: true }),
          person("p2", "s1", 8, "new question"),
          agent("a2", "p2", 9, "m2", [said("new answer")], "end_turn"),
        ]),
      );
      assert.deepEqual(outline(source.turns()), [
        ["person: old question", "agent: old answer", "notice: compaction"],
        ["person: new question", "agent: new answer"],
      ]);
    });

    it("keeps the history above it when the boundary names the preserved tail, written after it", () => {
      const source = new ClaudeCodeConversation();
      const metadata = {
        preservedMessages: { anchorUuid: "s1", uuids: ["p2", "a2", "x1"] },
        preservedSegment: { headUuid: "p2", anchorUuid: "s1", tailUuid: "x1" },
      };
      source.reset(
        linesOf([
          ...before,
          boundary({ logicalParentUuid: "x1", compactMetadata: metadata }),
          person("s1", "b1", 7, "Summary", { isCompactSummary: true }),
          { type: "attachment", uuid: "x1", parentUuid: "s1" },
          person("p3", "x1", 8, "Third question"),
          agent("a3", "p3", 9, "m3", [said("Third answer")], "end_turn"),
        ]),
      );
      assert.deepEqual(outline(source.turns()), all);
    });

    it("waits for the earlier page when the logical parent is not loaded and nothing preserved says where the history goes", () => {
      const source = new ClaudeCodeConversation();
      const lines = linesOf([...before, boundary({ logicalParentUuid: "t2" }), ...after]);
      source.reset(lines.slice(6));
      assert.deepEqual(outline(source.turns()), [
        ["notice: compaction"],
        ["person: Third question", "agent: Third answer"],
      ]);
      source.prepend(lines.slice(0, 6));
      assert.deepEqual(outline(source.turns()), all);
    });
  });

  it("does not take a progress line or a fork briefing for the end of the history above a boundary that names no logical parent", () => {
    const history = [
      person("u0", null, 0, "first question"),
      agent("a0", "u0", 1, "m0", [said("first answer")], "end_turn"),
      person("u1", "a0", 2, "second question"),
      agent("a1", "u1", 3, "m1", [said("second answer")], "end_turn"),
    ];
    const boundary = {
      type: "system",
      subtype: "compact_boundary",
      uuid: "b1",
      parentUuid: null,
      timestamp: at(8),
      content: "Conversation compacted",
    };
    const later = [
      person("u3", "b1", 9, "third question"),
      agent("a3", "u3", 10, "m3", [said("third answer")], "end_turn"),
    ];
    const all = [
      ["person: first question", "agent: first answer"],
      ["person: second question", "agent: second answer", "notice: compaction"],
      ["person: third question", "agent: third answer"],
    ];
    const noise: [string, object][] = [
      ["a progress line", { type: "progress", uuid: "pg", parentUuid: "a0" }],
      ["a fork briefing", { type: "attachment", uuid: "pg", parentUuid: "a0", attachment: { type: "fork_briefing" } }],
    ];
    for (const [name, line] of noise) {
      const source = new ClaudeCodeConversation();
      source.reset(linesOf([...history, line, boundary, ...later]));
      assert.deepEqual(outline(source.turns()), all, name);
    }
  });

  it("draws the history above a boundary when its logical parent arrives in a later append", () => {
    const lines = [
      person("u0", null, 0, "old question"),
      agent("a0", "u0", 1, "m0", [said("old answer")], "end_turn"),
      {
        type: "system",
        subtype: "compact_boundary",
        uuid: "b1",
        parentUuid: null,
        logicalParentUuid: "L",
        timestamp: at(2),
        content: "Conversation compacted",
      },
      person("u3", "b1", 3, "new question"),
      agent("a3", "u3", 4, "m3", [said("new answer")], "end_turn"),
    ];
    const source = new ClaudeCodeConversation();
    const written = linesOf(lines);
    source.reset(written);
    const first = source.turns();
    const stub = linesOf([{ type: "attachment", uuid: "L", parentUuid: "zz" }], written.at(-1)?.end ?? 0);
    source.append(stub);
    const fresh = new ClaudeCodeConversation();
    fresh.reset([...written, ...stub]);
    assert.notEqual(source.turns(), first);
    assert.deepEqual(source.turns(), fresh.turns());
  });

  it("walks the chain through the stub the helper leaves for a line it dropped, and draws nothing for it", () => {
    const source = new ClaudeCodeConversation();
    source.reset(
      linesOf([
        person("u1", null, 0, "question"),
        { type: "attachment", uuid: "s1", parentUuid: "u1" },
        { type: "queue-operation", uuid: "s2", parentUuid: "s1", logicalParentUuid: null },
        agent("a1", "s2", 1, "m1", [said("answer")], "end_turn"),
      ]),
    );
    assert.deepEqual(outline(source.turns()), [["person: question", "agent: answer"]]);
  });

  it("replaces everything on reset", () => {
    const source = new ClaudeCodeConversation();
    source.reset(fixtureLines("linear.jsonl"));
    source.reset(fixtureLines("branches.jsonl"));
    assert.deepEqual(outline(source.turns()), [
      ["person: first question", "agent: first answer"],
      ["person: edited question", "agent: edited answer"],
    ]);
    source.reset([]);
    assert.deepEqual(source.turns(), []);
  });

  it("shows a line once when it is delivered twice, in an append or in a page that overlaps the window", () => {
    const lines = fixtureLines("linear.jsonl");
    const source = new ClaudeCodeConversation();
    source.reset(lines.slice(0, 4));
    source.append(lines.slice(2, 5));
    source.append(lines.slice(4));
    assert.deepEqual(outline(source.turns()), [
      ["person: question one", "agent: answer one"],
      ["person: question two", "agent: answer two"],
      ["person: question three", "agent: answer three"],
    ]);
  });

  it("shows a line once when the same uuid is written at two places", () => {
    const source = new ClaudeCodeConversation();
    const first = person("u1", null, 0, "only once");
    source.reset(linesOf([first, agent("a1", "u1", 1, "m1", [said("reply")], "end_turn")]));
    source.append(linesOf([first], 10_000));
    assert.deepEqual(outline(source.turns()), [["person: only once", "agent: reply"]]);
  });

  it("adds the lines of a later append to the last turn, and draws only the newest branch after an edit", () => {
    const lines = fixtureLines("branches.jsonl");
    const source = new ClaudeCodeConversation();
    source.reset(lines.slice(0, 4));
    assert.deepEqual(outline(source.turns()), [
      ["person: first question", "agent: first answer"],
      ["person: abandoned question", "agent: abandoned answer"],
    ]);
    source.append(lines.slice(4));
    assert.deepEqual(outline(source.turns()), [
      ["person: first question", "agent: first answer"],
      ["person: edited question", "agent: edited answer"],
    ]);
  });
});

describe("what a change costs", () => {
  /** A conversation whose parser counts the lines it is asked to read. */
  function counting(): { source: ClaudeCodeConversation; parsed: () => number } {
    let count = 0;
    const source = new ClaudeCodeConversation({
      parse: (text) => {
        count += 1;
        return JSON.parse(text);
      },
    });
    return { source, parsed: () => count };
  }

  it("parses only the new lines of an append, and a line it holds already not at all", () => {
    const lines = fixtureLines("linear.jsonl");
    const { source, parsed } = counting();
    source.reset(lines.slice(0, 3));
    assert.equal(parsed(), 3);
    source.append(lines.slice(3));
    assert.equal(parsed(), 6);
    source.append(lines.slice(1, 5));
    assert.equal(parsed(), 6);
    source.turns();
    source.turns();
    assert.equal(parsed(), 6);
  });

  it("parses only the page of a prepend", () => {
    const lines = fixtureLines("linear.jsonl");
    const { source, parsed } = counting();
    source.reset(lines.slice(3));
    assert.equal(parsed(), 3);
    source.prepend(lines.slice(0, 3));
    assert.equal(parsed(), 6);
  });

  it("returns the same turns after an append of only the stubs the helper leaves for dropped lines", () => {
    const lines = fixtureLines("linear.jsonl");
    const source = new ClaudeCodeConversation();
    source.reset(lines);
    const first = source.turns();
    const end = lines.at(-1)?.end ?? 0;
    source.append(
      linesOf(
        [
          { type: "attachment", uuid: "s1", parentUuid: "a3" },
          { type: "queue-operation", uuid: "s2", parentUuid: "s1" },
        ],
        end,
      ),
    );
    assert.equal(source.turns(), first);
    source.append(linesOf([agent("a4", "s2", 20, "m4", [said("later")], "end_turn")], end + 1000));
    assert.notEqual(source.turns(), first);
    assert.deepEqual(outline(source.turns()).at(-1), ["person: question three", "agent: answer three", "agent: later"]);
  });

  it("returns the same turns when nothing was added since, and new turns when something was", () => {
    const lines = fixtureLines("linear.jsonl");
    const source = new ClaudeCodeConversation();
    source.reset(lines.slice(0, 4));
    const first = source.turns();
    assert.equal(source.turns(), first);
    source.append(lines.slice(2, 4));
    assert.equal(source.turns(), first);
    source.append(lines.slice(4));
    assert.notEqual(source.turns(), first);
    assert.equal(source.turns().length, 3);
  });
});

describe("the permission label Claude Code's mode shows and the prefix of a shell command", () => {
  const asking = (uuid: string, second: number, more: object = {}) => person(uuid, null, second, "go", more);

  it("is none until a line carries a mode", () => {
    const source = new ClaudeCodeConversation();
    assert.equal(source.permissionLabel(), undefined);
    source.reset(linesOf([asking("u1", 0)]));
    assert.equal(source.permissionLabel(), undefined);
  });

  it("names the mode of the latest line that carries one, and nothing for the default mode", () => {
    const source = new ClaudeCodeConversation();
    source.reset(linesOf([asking("u1", 0, { permissionMode: "default" })]));
    assert.equal(source.permissionLabel(), undefined);
    source.append(linesOf([asking("u2", 1, { permissionMode: "plan" })], 10_000));
    assert.equal(source.permissionLabel(), "plan");
    source.append(linesOf([asking("u3", 2, { permissionMode: "default" })], 20_000));
    assert.equal(source.permissionLabel(), undefined);
  });

  it("writes a mode's name as words", () => {
    const source = new ClaudeCodeConversation();
    source.reset(linesOf([asking("u1", 0, { permissionMode: "acceptEdits" })]));
    assert.equal(source.permissionLabel(), "accept edits");
    source.reset(linesOf([asking("u1", 0, { permissionMode: "bypassPermissions" })]));
    assert.equal(source.permissionLabel(), "bypass permissions");
  });

  it("is read from a line that is no message, as Claude Code writes one when the mode changes", () => {
    const source = new ClaudeCodeConversation();
    source.reset(
      linesOf([
        asking("u1", 0, { permissionMode: "default" }),
        { type: "permission-mode", permissionMode: "acceptEdits", sessionId: "s" },
      ]),
    );
    assert.equal(source.permissionLabel(), "accept edits");
  });

  it("keeps the last mode when a later line says none", () => {
    const source = new ClaudeCodeConversation();
    source.reset(
      linesOf([asking("u1", 0, { permissionMode: "plan" }), agent("a1", "u1", 1, "m1", [said("ok")], "end_turn")]),
    );
    assert.equal(source.permissionLabel(), "plan");
  });

  it("is not moved by an earlier page, which is older than what is held", () => {
    const earlier = linesOf([asking("u0", 0, { permissionMode: "default" })]);
    const source = new ClaudeCodeConversation();
    source.reset(linesOf([asking("u1", 1, { permissionMode: "plan" })], 10_000));
    source.prepend(earlier);
    assert.equal(source.permissionLabel(), "plan");
  });

  it("ignores a mode that is not a string", () => {
    const source = new ClaudeCodeConversation();
    source.reset(
      linesOf([
        asking("u1", 0, { permissionMode: "plan" }),
        asking("u2", 1, { permissionMode: 7 }),
        asking("u3", 2, { permissionMode: null }),
      ]),
    );
    assert.equal(source.permissionLabel(), "plan");
  });

  it("is unknown again after a reset", () => {
    const source = new ClaudeCodeConversation();
    source.reset(linesOf([asking("u1", 0, { permissionMode: "plan" })]));
    source.reset(linesOf([asking("u2", 1)]));
    assert.equal(source.permissionLabel(), undefined);
  });

  it("is none on the transcript Claude Code wrote in the harness, whose mode is the default", () => {
    assert.equal(loaded("harness-turn.jsonl").source.permissionLabel(), undefined);
  });

  it("marks a shell command with an exclamation mark", () => {
    assert.equal(new ClaudeCodeConversation().shellPrefix, "!");
  });
});

// The lines of the harness turn between the real helper and the adapter.

const CRATE = resolve(HERE, "../../../helper");
const BUILD_TIMEOUT_MS = 570_000;
const LOCAL: HelperTarget = { terminal: "t1", machine: null, local: true };

/** The release target the runner picks on this computer, or undefined for a system the helper is not released for. */
function targetOfThisComputer(): string | undefined {
  const cpu = process.arch === "arm64" ? "aarch64" : process.arch === "x64" ? "x86_64" : undefined;
  if (cpu === undefined) return undefined;
  if (process.platform === "linux") return `${cpu}-unknown-linux-musl`;
  if (process.platform === "darwin") return `${cpu}-apple-darwin`;
  return undefined;
}

const skipReason = (): string | false => {
  if (spawnSync("cargo", ["--version"], { stdio: "ignore" }).status !== 0)
    return "cargo is not installed: the adapter is not run against the real helper";
  if (targetOfThisComputer() === undefined) return `no helper is released for ${process.platform} ${process.arch}`;
  return false;
};

/** A local `exec` that runs the program with an argument array and answers its status, whatever it is. */
const exec: Exec = (command, args = [], options = {}) =>
  new Promise((done) => {
    execFile(
      command,
      args,
      { timeout: options.timeout, maxBuffer: 64 << 20, encoding: "utf8" },
      (error, stdout, stderr) => {
        done({ code: error === null ? 0 : typeof error.code === "number" ? error.code : 1, stdout, stderr });
      },
    );
  });

describe("the adapter on what the real helper delivers", { skip: skipReason() }, () => {
  let scratch = "";
  let runners: ReturnType<typeof createHelperRunners>;

  before(
    async () => {
      scratch = await mkdtemp(join(tmpdir(), "conversation-real-"));
      const appHome = join(scratch, "app-home");
      const targetDir = helperTargetDir(CRATE);
      const build = spawnSync(
        "cargo",
        ["build", "--release", "--locked", "--manifest-path", join(CRATE, "Cargo.toml"), "--target-dir", targetDir],
        {
          encoding: "utf8",
          timeout: BUILD_TIMEOUT_MS - 10_000,
        },
      );
      assert.equal(build.status, 0, `cargo build failed:\n${build.stderr}`);
      const target = targetOfThisComputer() ?? "";
      const installed = join(appHome, "helpers", "reader-helper", HELPER_VERSION);
      await mkdir(join(installed, target), { recursive: true });
      await copyFile(join(targetDir, "release", "reader-helper"), join(installed, target, "reader-helper"));
      const sha256 = createHash("sha256")
        .update(await readFile(join(installed, target, "reader-helper")))
        .digest("hex");
      await writeFile(
        join(installed, "manifest.json"),
        JSON.stringify({ version: HELPER_VERSION, binaries: { [target]: { sha256 } } }),
      );
      const host: HelperHost = {
        exec,
        hc: async () => ({ code: 1, stdout: "", stderr: "no hc here" }),
        appHome: () => appHome,
        readTextFile: async (path) => readFile(path, "utf8").catch(() => null),
      };
      runners = createHelperRunners(host);
    },
    { timeout: BUILD_TIMEOUT_MS },
  );

  after(async () => {
    await rm(scratch, { recursive: true, force: true });
  });

  it("draws the whole turn, an image reference inside the file, and adds a later line to the last turn", async () => {
    const harness = readFileSync(join(FIXTURES, "harness-turn.jsonl"), "utf8");
    const lastReply =
      harness
        .trimEnd()
        .split("\n")
        .filter((line) => line.includes('"type":"assistant"'))
        .at(-1) ?? "";
    const replyUuid = (JSON.parse(lastReply) as { uuid: string }).uuid;
    const picture = Buffer.from("not really a picture, but bytes of one").toString("base64");
    const imageLine = JSON.stringify({
      type: "user",
      uuid: randomUUID(),
      parentUuid: replyUuid,
      isSidechain: false,
      timestamp: "2026-12-18T00:07:00.000Z",
      message: {
        role: "user",
        content: [
          { type: "text", text: "and this picture?" },
          { type: "image", source: { type: "base64", media_type: "image/png", data: picture } },
        ],
      },
    });
    const imageUuid = (JSON.parse(imageLine) as { uuid: string }).uuid;
    const folder = join(scratch, "projects", "-work");
    await mkdir(folder, { recursive: true });
    const path = join(folder, `${randomUUID()}.jsonl`);
    await writeFile(path, `${harness}${imageLine}\n`);

    const follower = createTranscriptFollower(runners, LOCAL, path, { window: 1 << 20, waitSeconds: 5 });
    const source: ConversationSource = new ClaudeCodeConversation();
    const opened = await follower.open();
    assert.equal(opened.kind, "lines");
    if (opened.kind !== "lines") return;
    source.reset(opened.lines);

    const turns = source.turns();
    assert.deepEqual(outline(turns), [
      [
        "person: Run the shell command `echo fake-tool-ok` and tell me what it printed.",
        "tool: Bash",
        `agent: ${replyOfHarness()}`,
      ],
      ["person: and this picture?"],
    ]);
    assert.equal(toolCall(turns, "toolu_mock_1")?.result?.body.length, 1);
    const picked = turns[1]?.items[0];
    const reference = picked?.kind === "person" ? picked.images[0] : undefined;
    assert.ok(reference, "the image reference");
    const size = (await stat(path)).size;
    assert.ok(
      reference.start >= 0 && reference.start < reference.end && reference.end <= size,
      "the range lies inside the file",
    );
    assert.equal((await readFile(path)).subarray(reference.start, reference.end).toString("utf8"), picture);
    assert.equal(reference.mediaType, "image/png");

    const reply = JSON.stringify({
      type: "assistant",
      uuid: randomUUID(),
      parentUuid: imageUuid,
      isSidechain: false,
      timestamp: "2026-12-18T00:07:05.000Z",
      message: {
        id: "msg_after",
        role: "assistant",
        content: [{ type: "text", text: "a nice picture" }],
        stop_reason: "end_turn",
      },
    });
    await appendFile(path, `${reply}\n`);
    const next = await follower.next();
    assert.equal(next.kind, "lines");
    if (next.kind !== "lines") return;
    assert.equal(next.reset, false);
    source.append(next.lines);
    assert.deepEqual(outline(source.turns()).at(-1), ["person: and this picture?", "agent: a nice picture"]);
    follower.close();
  });

  it("draws a message steered into a running turn once, in its place, from the file the helper read", async () => {
    const folder = join(scratch, "projects", "-work");
    await mkdir(folder, { recursive: true });
    const path = join(folder, `${randomUUID()}.jsonl`);
    await copyFile(join(FIXTURES, "harness-steer.jsonl"), path);

    const follower = createTranscriptFollower(runners, LOCAL, path, { window: 1 << 20, waitSeconds: 5 });
    const opened = await follower.open();
    assert.equal(opened.kind, "lines");
    if (opened.kind !== "lines") return;
    const source: ConversationSource = new ClaudeCodeConversation();
    source.reset(opened.lines);

    assert.deepEqual(outline(source.turns()), [
      ["person: Wait here until I stop you.", "agent: Holding here until you stop me.", "tool: Bash"],
      [`person: ${STEERED}`, `agent: ${replyOfSteer()}`],
      [`person: ${QUEUED}`, `agent: ${replyOfSteer()}`],
    ]);
    follower.close();
  });

  it("draws the picture a tool result returns with its data written before its media type", async () => {
    const picture = Buffer.from("bytes of a picture a tool read").toString("base64");
    const folder = join(scratch, "projects", "-work");
    await mkdir(folder, { recursive: true });
    const path = join(folder, `${randomUUID()}.jsonl`);
    const call = JSON.stringify(
      agent(
        "a1",
        null,
        1,
        "m1",
        [{ type: "tool_use", id: "toolu_read", name: "Read", input: { file_path: "/work/picture.png" } }],
        "tool_use",
      ),
    );
    const part = `{"type":"image","source":{"type":"base64","data":"${picture}","media_type":"image/png"}}`;
    const result = `{"type":"user","uuid":"r1","parentUuid":"a1","isSidechain":false,"timestamp":"${at(2)}","message":{"role":"user","content":[{"tool_use_id":"toolu_read","type":"tool_result","content":[${part}]}]}}`;
    await writeFile(path, `${JSON.stringify(person("p1", null, 0, "look"))}\n${call}\n${result}\n`);

    const follower = createTranscriptFollower(runners, LOCAL, path, { window: 1 << 20, waitSeconds: 5 });
    const opened = await follower.open();
    assert.equal(opened.kind, "lines");
    if (opened.kind !== "lines") return;
    const source: ConversationSource = new ClaudeCodeConversation();
    source.reset(opened.lines);

    const images = toolCall(source.turns(), "toolu_read")?.result?.images ?? [];
    assert.equal(images.length, 1);
    const reference = images[0];
    assert.ok(reference, "the image reference");
    assert.equal(reference.mediaType, "image/png");
    assert.equal(reference.bytes, Buffer.from(picture, "base64").length);
    assert.equal((await readFile(path)).subarray(reference.start, reference.end).toString("utf8"), picture);
    follower.close();
  });
});

describe("the sub-agents a turn starts, in the transcript Claude Code wrote for three of them", () => {
  /** What the view of each sub-agent call says, by its call id, after the lines of `lines`. */
  const agentsAfter = (lines: readonly FollowLine[]) => {
    const source = new ClaudeCodeConversation();
    source.reset(lines);
    return source
      .turns()
      .flatMap((turn) => turn.items)
      .flatMap((item) =>
        item.kind === "tool-call" && item.view.kind === "agent" ? [{ callId: item.callId, ...item.view }] : [],
      );
  };
  const all = fixtureLines("harness-subagents.jsonl");
  /** The fixture's lines up to the first one that holds `text`, which is left out. */
  const before = (text: string): FollowLine[] =>
    all.slice(
      0,
      all.findIndex((line) => line.text.includes(text)),
    );

  it("reads each Agent call as a sub-agent with its type, task, way of running, agent id, state and tool count once it ended", () => {
    assert.deepEqual(agentsAfter(all), [
      {
        callId: "toolu_mock_1",
        kind: "agent",
        agentType: "general-purpose",
        task: "Count the lines",
        background: false,
        agentId: "a796e7e0ec19a7c9c",
        state: "done",
        toolUses: 1,
        durationMs: 147,
        summary: "The quick helper counted its lines: quick-helper-ok.",
      },
      {
        callId: "toolu_mock_2",
        kind: "agent",
        agentType: "Explore",
        task: "Wait for a while",
        background: false,
        agentId: "ac76b39b71e01fa72",
        state: "done",
        toolUses: 1,
        durationMs: 10109,
        summary: "The slow helper waited: slow-helper-ok.",
      },
      {
        callId: "toolu_mock_3",
        kind: "agent",
        agentType: "general-purpose",
        task: "Wait in the background",
        background: true,
        agentId: "ae9e21d4d65dacae9",
        state: "done",
        toolUses: 1,
        durationMs: 20097,
        summary: "The background helper waited: background-helper-ok.",
      },
    ]);
  });

  it("keeps a waited-for sub-agent running with no agent id until its tool result comes", () => {
    const states = agentsAfter(before('"tool_use_id":"toolu_mock_1"')).map(({ callId, state, agentId }) => [
      callId,
      state,
      agentId,
    ]);
    assert.deepEqual(states, [
      ["toolu_mock_1", "running", null],
      ["toolu_mock_2", "running", null],
      ["toolu_mock_3", "running", "ae9e21d4d65dacae9"],
    ]);
  });

  it("keeps a background sub-agent running, with the agent id its launch gave, until the notification that it ended", () => {
    const background = agentsAfter(before("<task-notification>")).find((view) => view.callId === "toolu_mock_3");
    assert.deepEqual(background, {
      callId: "toolu_mock_3",
      kind: "agent",
      agentType: "general-purpose",
      task: "Wait in the background",
      background: true,
      agentId: "ae9e21d4d65dacae9",
      state: "running",
      toolUses: null,
      durationMs: null,
      summary: null,
    });
  });

  /** The harness lines with the third sub-agent's end notice rewritten: its status, the task id and the call id it names. */
  const noticeOfThirdAgent = (status: string, taskId: string, callId: string) =>
    all.map((line) => ({
      ...line,
      text: line.text.includes("<task-notification>")
        ? line.text
            .replace("<status>completed</status>", `<status>${status}</status>`)
            .replace("<task-id>ae9e21d4d65dacae9</task-id>", `<task-id>${taskId}</task-id>`)
            .replace("<tool-use-id>toolu_mock_3</tool-use-id>", `<tool-use-id>${callId}</tool-use-id>`)
        : line.text,
    }));
  const stateOfThird = (lines: ReturnType<typeof noticeOfThirdAgent>) =>
    agentsAfter(lines).find((view) => view.callId === "toolu_mock_3")?.state;

  it("ends a background sub-agent as failed when the notification says it did not complete", () => {
    assert.equal(stateOfThird(noticeOfThirdAgent("killed", "ae9e21d4d65dacae9", "toolu_mock_3")), "failed");
  });

  it("ignores a notification for another sub-agent, whose call and task id are both not this one's", () => {
    assert.equal(stateOfThird(noticeOfThirdAgent("completed", "a0000000000000000", "toolu_other")), "running");
  });

  it("ends a background sub-agent whose notification names a call that is no sub-agent's but names its task id", () => {
    assert.equal(stateOfThird(noticeOfThirdAgent("completed", "ae9e21d4d65dacae9", "toolu_other")), "done");
  });

  it("reads a sub-agent call whose tool result is an error as failed", () => {
    const failed = all.map((line) => ({
      ...line,
      text: line.text.includes('"tool_use_id":"toolu_mock_2"')
        ? line.text
            .replace('"is_error":false', '"is_error":true')
            .replace('"type":"tool_result",', '"type":"tool_result","is_error":true,')
        : line.text,
    }));
    assert.equal(agentsAfter(failed).find((view) => view.callId === "toolu_mock_2")?.state, "failed");
  });

  it("draws nothing of a sub-agent's own transcript as the session's conversation", () => {
    const source = new ClaudeCodeConversation();
    source.reset(fixtureLines("harness-subagent.jsonl"));
    assert.deepEqual(source.turns(), []);
  });

  it("draws a sub-agent's own transcript when told it is one: the prompt it was given, its tool call and its answer", () => {
    const source = new ClaudeCodeConversation({ subAgent: true });
    source.reset(fixtureLines("harness-subagent.jsonl"));
    assert.deepEqual(outline(source.turns()), [
      [
        "person: Wait ten seconds with a shell command and tell me when you are done.",
        "tool: Bash",
        "agent: The slow helper waited: slow-helper-ok.",
      ],
    ]);
    assert.equal(source.turns()[0]?.finished, true);
  });
});
