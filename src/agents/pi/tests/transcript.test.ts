import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PiConversation } from "#pi/transcript.ts";
import type { Body, FollowLine, ToolCallItem, Turn, TurnItem } from "@herdr-ade/agent-port";

// The adapter on the session files Pi 0.73.1 wrote in the Docker harness (fixtures/README.md says how), and on small
// hand-written lines for what those turns do not hold: a branch, a compaction, a reasoning block, a part the reader
// helper left out. Nothing here touches a real Pi session.

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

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

/** The lines of a fixture with the byte range each holds in its file, as the reader helper reports them. */
const fixtureLines = (name: string): FollowLine[] => linesOfText(readFileSync(join(FIXTURES, name), "utf8"));

/** Lines made from records or raw texts, one after the other from `from`, as the reader helper would report them. */
const linesOf = (records: readonly (object | string)[], from = 0): FollowLine[] =>
  linesOfText(
    records.map((record) => `${typeof record === "string" ? record : JSON.stringify(record)}\n`).join(""),
    from,
  );

const at = (second: number): string => `2026-12-19T02:00:${String(second).padStart(2, "0")}.000Z`;
const entry = (id: string, parent: string | null, second: number, message: object) => ({
  type: "message",
  id,
  parentId: parent,
  timestamp: at(second),
  message,
});
const person = (id: string, parent: string | null, second: number, content: unknown) =>
  entry(id, parent, second, { role: "user", content });
const agent = (
  id: string,
  parent: string | null,
  second: number,
  content: unknown[],
  stopReason: string | null = "stop",
) => entry(id, parent, second, { role: "assistant", content, ...(stopReason === null ? {} : { stopReason }) });
const result = (id: string, parent: string | null, second: number, callId: string, content: unknown, isError = false) =>
  entry(id, parent, second, { role: "toolResult", toolCallId: callId, toolName: "bash", content, isError });
const said = (text: string) => ({ type: "text", text });
const call = (id: string, command = "echo hi") => ({ type: "toolCall", id, name: "bash", arguments: { command } });
const textBlock = (text: string) => [{ type: "text", text }];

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

function loaded(name: string): { source: PiConversation; lines: FollowLine[] } {
  const lines = fixtureLines(name);
  const source = new PiConversation();
  source.reset(lines);
  return { source, lines };
}

const callsOf = (turns: readonly Turn[]): ToolCallItem[] =>
  turns.flatMap((turn) => turn.items.filter((item): item is ToolCallItem => item.kind === "tool-call"));

const HELLO = "Hello. There is nothing to run.";
const FINAL =
  "Done: fake-tool-ok\n\nThe shell tool ran and printed what was asked:\n\n- command: `echo fake-tool-ok`\n- output: `fake-tool-ok`\n\n```sh\n$ echo fake-tool-ok\nfake-tool-ok\n```";

describe("the conversation of a session file Pi wrote", () => {
  it("is the person's prompt and Pi's answer, finished, for a turn with no tool", () => {
    const { source } = loaded("plain.jsonl");
    const turns = source.turns();
    assert.deepEqual(outline(turns), [["person: Say hello.", `agent: ${HELLO}`]]);
    assert.equal(turns[0]?.finished, true);
    assert.equal(turns[0]?.id, "49740fb3");
  });

  it("gives the person's message no image when it holds only text", () => {
    const item = loaded("plain.jsonl").source.turns()[0]?.items[0];
    assert.equal(item?.kind, "person");
    if (item?.kind === "person") assert.deepEqual(item.images, []);
  });

  it("pairs a tool call with its result in one item, with the result's text and error flag", () => {
    const { source } = loaded("bash-resumed.jsonl");
    const [first, second] = callsOf(source.turns());
    assert.equal(first?.callId, "call_mock_1");
    assert.equal(first?.name, "bash");
    assert.deepEqual(first?.input, { command: "echo fake-tool-ok" });
    assert.deepEqual(first?.result, { body: [{ kind: "text", text: "fake-tool-ok\n" }], isError: false, images: [] });
    assert.equal(second?.callId, "call_mock_2");
    assert.deepEqual(second?.result, {
      body: [{ kind: "text", text: "partial-output\n\n\nCommand exited with code 3" }],
      isError: true,
      images: [],
    });
  });

  it("is one turn per prompt of a resumed session, each finished", () => {
    const { source } = loaded("bash-resumed.jsonl");
    const turns = source.turns();
    assert.deepEqual(outline(turns), [
      [
        "person: Run the shell command `echo fake-tool-ok` and tell me what it printed.",
        "tool: bash",
        `agent: ${FINAL}`,
      ],
      ["person: Say hello again.", `agent: ${HELLO}`],
      [
        "person: Run a failing command and tell me how it ended.",
        "tool: bash",
        "agent: The command failed with exit code 3.",
      ],
    ]);
    assert.deepEqual(
      turns.map((turn) => turn.finished),
      [true, true, true],
    );
    assert.deepEqual(
      turns.map((turn) => turn.id),
      ["09ad994c", "47cb0833", "8941358b"],
    );
  });

  it("runs the edit turn as a person's message, four tool calls in order and the closing text", () => {
    const { source } = loaded("edit.jsonl");
    assert.deepEqual(outline(source.turns()), [
      [
        "person: Write notes.txt in /work, then raise the count in it to 4.",
        "tool: write",
        "tool: read",
        "tool: edit",
        "tool: bash",
        "agent: Done: notes.txt holds count = [4].",
      ],
    ]);
    assert.deepEqual(
      callsOf(source.turns()).map((item) => item.result?.isError),
      [false, false, false, false],
    );
  });

  it("reads each turn's start and end from the entries' own times", () => {
    const turn = loaded("plain.jsonl").source.turns()[0];
    assert.equal(turn?.startedAt, 1797645581228);
    assert.equal(turn?.endedAt, 1797645581332);
  });

  it("has no time where no entry gives a readable one", () => {
    const source = new PiConversation();
    source.reset(
      linesOf([
        { ...person("u1", null, 0, "hi"), timestamp: "not a time" },
        { ...agent("a1", "u1", 1, [said("yo")]), timestamp: 7 },
      ]),
    );
    assert.deepEqual([source.turns()[0]?.startedAt, source.turns()[0]?.endedAt], [null, null]);
  });
});

describe("what is not part of the conversation", () => {
  it("leaves out the session header and the model and thinking records Pi writes first", () => {
    const { source, lines } = loaded("plain.jsonl");
    assert.deepEqual(
      lines.slice(0, 3).map((line) => JSON.parse(line.text).type),
      ["session", "model_change", "thinking_level_change"],
    );
    assert.deepEqual(outline(source.turns()), [["person: Say hello.", `agent: ${HELLO}`]]);
  });

  it("leaves out reasoning and keeps the text and calls around it", () => {
    const source = new PiConversation();
    source.reset(
      linesOf([
        person("u1", null, 0, "think"),
        agent("a1", "u1", 1, [{ type: "thinking", thinking: "secret plan" }, said("answer"), call("c1")], "toolUse"),
      ]),
    );
    assert.deepEqual(outline(source.turns()), [["person: think", "agent: answer", "tool: bash"]]);
    assert.ok(!JSON.stringify(source.turns()).includes("secret plan"));
  });

  it("leaves out the entries that carry no message: labels, names, extension data and branch summaries", () => {
    const source = new PiConversation();
    source.reset(
      linesOf([
        person("u1", null, 0, "question"),
        { type: "label", id: "l1", parentId: "u1", timestamp: at(1), targetId: "u1", label: "mark" },
        { type: "session_info", id: "n1", parentId: "l1", timestamp: at(2), name: "A name" },
        { type: "custom", id: "c1", parentId: "n1", timestamp: at(3), customType: "x", data: { a: 1 } },
        { type: "branch_summary", id: "b1", parentId: "c1", timestamp: at(4), fromId: "u1", summary: "Explored" },
        {
          type: "custom_message",
          id: "m1",
          parentId: "b1",
          timestamp: at(5),
          customType: "x",
          content: "injected",
          display: true,
        },
        agent("a1", "m1", 6, [said("answer")]),
      ]),
    );
    assert.deepEqual(outline(source.turns()), [["person: question", "agent: answer"]]);
  });

  it("leaves out a shell command the person ran with an exclamation mark and the messages an extension injected", () => {
    const source = new PiConversation();
    source.reset(
      linesOf([
        person("u1", null, 0, textBlock("question")),
        entry("x1", "u1", 1, {
          role: "bashExecution",
          command: "ls",
          output: "a\n",
          exitCode: 0,
          cancelled: false,
          truncated: false,
        }),
        entry("x2", "x1", 2, { role: "custom", customType: "x", content: "hint", display: true }),
        agent("a1", "x2", 3, [said("answer")]),
      ]),
    );
    assert.deepEqual(outline(source.turns()), [["person: question", "agent: answer"]]);
  });

  it("takes a person's message written as a plain string", () => {
    const source = new PiConversation();
    source.reset(linesOf([person("u1", null, 0, "just words"), agent("a1", "u1", 1, [said("ok")])]));
    assert.deepEqual(outline(source.turns()), [["person: just words", "agent: ok"]]);
  });

  it("shows a compaction as a notice in the turn it happened in", () => {
    const source = new PiConversation();
    source.reset(
      linesOf([
        person("u1", null, 0, "one"),
        agent("a1", "u1", 1, [said("first")]),
        {
          type: "compaction",
          id: "k1",
          parentId: "a1",
          timestamp: at(2),
          summary: "Long summary",
          firstKeptEntryId: "u1",
          tokensBefore: 9000,
        },
        person("u2", "k1", 3, "two"),
        agent("a2", "u2", 4, [said("second")]),
      ]),
    );
    assert.deepEqual(outline(source.turns()), [
      ["person: one", "agent: first", "notice: compaction"],
      ["person: two", "agent: second"],
    ]);
    const notice = source.turns()[0]?.items.at(-1);
    assert.equal(notice?.kind === "notice" ? notice.text : undefined, "Conversation compacted");
  });
});

describe("whether a turn finished", () => {
  it("is not finished while a tool call has no result, and shows the call with a null result", () => {
    const { source, lines } = loaded("bash-resumed.jsonl");
    source.reset(lines.slice(0, 5));
    assert.equal(source.turns().at(-1)?.finished, false);
    assert.equal(callsOf(source.turns())[0]?.result, null);
  });

  it("is not finished once the result is in while Pi has not answered yet, and is when its answer comes", () => {
    const { source, lines } = loaded("bash-resumed.jsonl");
    source.reset(lines.slice(0, 6));
    assert.equal(source.turns().at(-1)?.finished, false);
    assert.notEqual(callsOf(source.turns())[0]?.result, null);
    source.append(lines.slice(6, 7));
    assert.equal(source.turns().at(-1)?.finished, true);
  });

  it("is not finished while the person has had no answer", () => {
    const source = new PiConversation();
    source.reset(linesOf([person("u1", null, 0, "hello?")]));
    assert.equal(source.turns()[0]?.finished, false);
  });

  const stops: [string, boolean][] = [
    ["stop", true],
    ["length", true],
    ["error", true],
    ["aborted", true],
    ["toolUse", false],
  ];
  for (const [stop, finished] of stops) {
    it(`is ${finished ? "" : "not "}finished when Pi's last message stopped for "${stop}"`, () => {
      const source = new PiConversation();
      source.reset(linesOf([person("u1", null, 0, "go"), agent("a1", "u1", 1, [said("text")], stop)]));
      assert.equal(source.turns()[0]?.finished, finished);
    });
  }

  describe("when Pi's answer draws nothing", () => {
    const answers: [string, unknown[], string, boolean][] = [
      ["no content and the stop reason error", [], "error", true],
      ["no content and the stop reason aborted", [], "aborted", true],
      ["no content and the stop reason stop", [], "stop", true],
      ["only reasoning and the stop reason stop", [{ type: "thinking", thinking: "hmm" }], "stop", true],
      ["only reasoning and the stop reason toolUse", [{ type: "thinking", thinking: "hmm" }], "toolUse", false],
    ];
    for (const [title, content, stop, finished] of answers) {
      it(`ends the turn as ${title} say, when the lines are loaded at once`, () => {
        const source = new PiConversation();
        source.reset(linesOf([person("u1", null, 0, "go"), agent("a1", "u1", 1, content, stop)]));
        assert.equal(source.turns()[0]?.finished, finished);
      });

      it(`ends the turn as ${title} say, when the answer is appended after the person's message`, () => {
        const first = linesOf([person("u1", null, 0, "go")]);
        const source = new PiConversation();
        source.reset(first);
        const before = source.turns();
        assert.equal(before[0]?.finished, false);
        source.append(linesOf([agent("a1", "u1", 1, content, stop)], first.at(-1)?.end ?? 0));
        assert.notEqual(source.turns(), before);
        assert.equal(source.turns()[0]?.finished, finished);
      });
    }

    it("sets the turn's end to the time of the answer that drew nothing", () => {
      const source = new PiConversation();
      source.reset(linesOf([person("u1", null, 0, "go"), agent("a1", "u1", 5, [], "error")]));
      assert.equal(source.turns()[0]?.endedAt, Date.parse(at(5)));
    });
  });

  describe("when Pi's answer was aborted", () => {
    it("adds an interrupted notice after what the answer drew", () => {
      const source = new PiConversation();
      source.reset(linesOf([person("u1", null, 0, "go"), agent("a1", "u1", 1, [said("part of an answ")], "aborted")]));
      assert.deepEqual(outline(source.turns()), [["person: go", "agent: part of an answ", "notice: interrupted"]]);
      assert.equal(source.turns()[0]?.finished, true);
    });

    it("adds the notice to a turn the answer drew nothing in, and says what Pi said about it", () => {
      const source = new PiConversation();
      source.reset(
        linesOf([
          person("u1", null, 0, "go"),
          {
            ...agent("a1", "u1", 1, [], "aborted"),
            message: { role: "assistant", content: [], stopReason: "aborted", errorMessage: "Request was aborted" },
          },
        ]),
      );
      assert.deepEqual(outline(source.turns()), [["person: go", "notice: interrupted"]]);
      const notice = source.turns()[0]?.items[1];
      assert.equal(notice?.kind === "notice" ? notice.text : undefined, "Request was aborted");
    });

    const reasons: [string, string, string][] = [
      ["a single line", "Request was aborted", "Request was aborted"],
      ["a provider's raw reply after the first line", 'Request was aborted\n{"raw":1}', "Request was aborted"],
      ["blank lines and spaces around the first line", "\n  Request was aborted  \nmore", "Request was aborted"],
      ["a Windows line end", "a\r\nb", "a"],
      ["nothing", "", "Interrupted"],
      ["only spaces and line ends", " \n\t\r\n  ", "Interrupted"],
    ];
    for (const [title, errorMessage, text] of reasons) {
      it(`shows the first line of Pi's reason: ${title}`, () => {
        const source = new PiConversation();
        source.reset(
          linesOf([
            person("u1", null, 0, "go"),
            {
              ...agent("a1", "u1", 1, [], "aborted"),
              message: { role: "assistant", content: [], stopReason: "aborted", errorMessage },
            },
          ]),
        );
        const notice = source.turns()[0]?.items[1];
        assert.equal(notice?.kind === "notice" ? notice.text : undefined, text);
      });
    }

    it("says it was interrupted when Pi wrote no reason", () => {
      const source = new PiConversation();
      source.reset(linesOf([person("u1", null, 0, "go"), agent("a1", "u1", 1, [], "aborted")]));
      const notice = source.turns()[0]?.items[1];
      assert.equal(notice?.kind === "notice" ? notice.text : undefined, "Interrupted");
    });

    it("adds the notice when the aborted answer is appended later", () => {
      const first = linesOf([person("u1", null, 0, "go")]);
      const source = new PiConversation();
      source.reset(first);
      source.turns();
      source.append(linesOf([agent("a1", "u1", 1, [], "aborted")], first.at(-1)?.end ?? 0));
      assert.deepEqual(outline(source.turns()), [["person: go", "notice: interrupted"]]);
    });

    it("adds no notice for an answer that failed with an error, or one that stopped", () => {
      for (const stop of ["error", "stop", "length"]) {
        const source = new PiConversation();
        source.reset(linesOf([person("u1", null, 0, "go"), agent("a1", "u1", 1, [said("text")], stop)]));
        assert.deepEqual(outline(source.turns()), [["person: go", "agent: text"]], stop);
      }
    });
  });

  it("is not finished when Pi's last message wrote no stop reason", () => {
    const source = new PiConversation();
    source.reset(linesOf([person("u1", null, 0, "go"), agent("a1", "u1", 1, [said("partial")], null)]));
    assert.equal(source.turns()[0]?.finished, false);
  });

  it("is not finished when Pi stopped with a call that has no result", () => {
    const source = new PiConversation();
    source.reset(linesOf([person("u1", null, 0, "go"), agent("a1", "u1", 1, [call("c1")], "stop")]));
    assert.equal(source.turns()[0]?.finished, false);
  });

  it("is finished when the person's next message began, whatever Pi's last message said", () => {
    const source = new PiConversation();
    source.reset(
      linesOf([
        person("u1", null, 0, "go"),
        agent("a1", "u1", 1, [call("c1")], "toolUse"),
        person("u2", "a1", 2, "never mind"),
      ]),
    );
    assert.deepEqual(
      source.turns().map((turn) => turn.finished),
      [true, false],
    );
  });
});

describe("the agent's tool calls", () => {
  it("pairs a result that arrives in a later append", () => {
    const source = new PiConversation();
    const first = linesOf([person("u1", null, 0, "go"), agent("a1", "u1", 1, [call("c1")], "toolUse")]);
    source.reset(first);
    assert.equal(callsOf(source.turns())[0]?.result, null);
    source.append(linesOf([result("r1", "a1", 2, "c1", textBlock("out"))], first.at(-1)?.end ?? 0));
    assert.deepEqual(callsOf(source.turns())[0]?.result, {
      body: [{ kind: "text", text: "out" }],
      isError: false,
      images: [],
    });
  });

  it("pairs each of several calls of one message with its own result, whatever the order of the results", () => {
    const source = new PiConversation();
    source.reset(
      linesOf([
        person("u1", null, 0, "go"),
        agent("a1", "u1", 1, [call("c1", "one"), call("c2", "two")], "toolUse"),
        result("r2", "a1", 2, "c2", textBlock("second")),
        result("r1", "r2", 3, "c1", textBlock("first")),
        agent("a2", "r1", 4, [said("done")]),
      ]),
    );
    assert.deepEqual(
      callsOf(source.turns()).map((item) => [item.callId, flat(item.result?.body ?? [])]),
      [
        ["c1", "first"],
        ["c2", "second"],
      ],
    );
  });

  it("pairs a result with the call before it when two turns reuse one call id", () => {
    const source = new PiConversation();
    source.reset(
      linesOf([
        person("u1", null, 0, "one"),
        agent("a1", "u1", 1, [call("same", "first command")], "toolUse"),
        result("r1", "a1", 2, "same", textBlock("first out")),
        agent("a2", "r1", 3, [said("done one")]),
        person("u2", "a2", 4, "two"),
        agent("a3", "u2", 5, [call("same", "second command")], "toolUse"),
        result("r2", "a3", 6, "same", textBlock("second out")),
        agent("a4", "r2", 7, [said("done two")]),
      ]),
    );
    assert.deepEqual(
      callsOf(source.turns()).map((item) => [item.input.command, flat(item.result?.body ?? [])]),
      [
        ["first command", "first out"],
        ["second command", "second out"],
      ],
    );
  });

  it("joins the text blocks of a result by a line break and keeps its error flag", () => {
    const source = new PiConversation();
    source.reset(
      linesOf([
        person("u1", null, 0, "go"),
        agent("a1", "u1", 1, [call("c1")], "toolUse"),
        result(
          "r1",
          "a1",
          2,
          "c1",
          [
            { type: "text", text: "one" },
            { type: "text", text: "two" },
          ],
          true,
        ),
      ]),
    );
    assert.deepEqual(callsOf(source.turns())[0]?.result, {
      body: [{ kind: "text", text: "one\ntwo" }],
      isError: true,
      images: [],
    });
  });

  it("gives a result with no content an empty body", () => {
    const source = new PiConversation();
    source.reset(
      linesOf([
        person("u1", null, 0, "go"),
        agent("a1", "u1", 1, [call("c1")], "toolUse"),
        result("r1", "a1", 2, "c1", undefined),
      ]),
    );
    assert.deepEqual(callsOf(source.turns())[0]?.result, { body: [], isError: false, images: [] });
  });

  it("leaves out a result whose call is not in the conversation shown", () => {
    const source = new PiConversation();
    source.reset(
      linesOf([
        person("u1", null, 0, "go"),
        result("r1", "u1", 1, "gone", textBlock("lost")),
        agent("a1", "r1", 2, [said("ok")]),
      ]),
    );
    assert.deepEqual(outline(source.turns()), [["person: go", "agent: ok"]]);
  });

  it("leaves out a call that has no id or no name, and keeps the rest of the message", () => {
    const source = new PiConversation();
    source.reset(
      linesOf([
        person("u1", null, 0, "go"),
        agent("a1", "u1", 1, [
          { type: "toolCall", name: "bash", arguments: {} },
          { type: "toolCall", id: "c9", arguments: {} },
          said("after"),
        ]),
      ]),
    );
    assert.deepEqual(outline(source.turns()), [["person: go", "agent: after"]]);
  });

  it("gives a call whose arguments are not an object an empty input", () => {
    const source = new PiConversation();
    source.reset(
      linesOf([
        person("u1", null, 0, "go"),
        agent("a1", "u1", 1, [{ type: "toolCall", id: "c1", name: "bash", arguments: "oops" }], "toolUse"),
      ]),
    );
    assert.deepEqual(callsOf(source.turns())[0]?.input, {});
    assert.deepEqual(callsOf(source.turns())[0]?.view, { kind: "other" });
  });
});

describe("a line or a block that is damaged", () => {
  it("is skipped and the rest kept, without throwing", () => {
    const lines = fixtureLines("bash-resumed.jsonl");
    const damaged = linesOf(
      [
        "{not json",
        "[1,2]",
        "42",
        "null",
        { type: "message", parentId: "d5cc1d3a", message: { role: "user", content: "no id" } },
        { type: "message", id: "w1", parentId: "d5cc1d3a", message: "not an object" },
        { type: "message", id: "w2", parentId: "w1", message: { role: "assistant", content: "not a list" } },
        {
          type: "message",
          id: "w3",
          parentId: "w2",
          message: {
            role: "assistant",
            content: [7, null, { type: "text" }, { type: "text", text: 5 }, { type: "toolCall", id: 5, name: "bash" }],
          },
        },
        { type: "message", id: "w4", parentId: "w3", message: { role: "toolResult", content: [7] } },
        { type: "message", id: "w5", parentId: "w4" },
        { type: "something-new", id: "w6", parentId: "w5" },
      ],
      lines.at(-1)?.end ?? 0,
    );
    const source = new PiConversation();
    assert.doesNotThrow(() => source.reset([...lines, ...damaged]));
    assert.deepEqual(outline(source.turns()), outline(loaded("bash-resumed.jsonl").source.turns()));
  });

  it("keeps drawing the chain when a damaged line is the last one written", () => {
    const lines = fixtureLines("plain.jsonl");
    const source = new PiConversation();
    source.reset(lines);
    source.append(linesOf(["{broken"], lines.at(-1)?.end ?? 0));
    assert.deepEqual(outline(source.turns()), [["person: Say hello.", `agent: ${HELLO}`]]);
  });

  it("does not throw when the reader's parse does", () => {
    const source = new PiConversation({
      parse: () => {
        throw new Error("boom");
      },
    });
    assert.doesNotThrow(() => source.reset(fixtureLines("plain.jsonl")));
    assert.deepEqual(source.turns(), []);
  });
});

describe("images and parts the reader helper left out", () => {
  const elided = (bytes: number, start = 100) => ({ elided: { line: 0, start, end: start + bytes, bytes } });

  it("carries an image's line, range, media type and size so its bytes can be fetched later", () => {
    const source = new PiConversation();
    source.reset(
      linesOf([
        person("u1", null, 0, [
          { type: "text", text: "look" },
          { type: "image", data: elided(400, 300), mimeType: "image/png" },
        ]),
        agent("a1", "u1", 1, [said("seen")]),
      ]),
    );
    const item = source.turns()[0]?.items[0];
    assert.equal(item?.kind, "person");
    if (item?.kind === "person") {
      assert.deepEqual(item.images, [
        { kind: "image", line: 0, start: 300, end: 700, mediaType: "image/png", bytes: 300 },
      ]);
      assert.equal(flat(item.body), "look");
    }
  });

  const imageReference = (bytes: number, start: number, mediaType: string) => ({
    image: { line: 0, start, end: start + Math.ceil(bytes / 3) * 4, media_type: mediaType, bytes },
  });

  it("carries the line, range, media type and decoded size of an image the helper replaced by its image reference", () => {
    const source = new PiConversation();
    source.reset(
      linesOf([
        person("u1", null, 0, [{ type: "text", text: "look" }, imageReference(300, 300, "image/png")]),
        agent("a1", "u1", 1, [said("seen")]),
      ]),
    );
    const item = source.turns()[0]?.items[0];
    assert.equal(item?.kind, "person");
    if (item?.kind === "person") {
      assert.deepEqual(item.images, [
        { kind: "image", line: 0, start: 300, end: 700, mediaType: "image/png", bytes: 300 },
      ]);
      assert.equal(flat(item.body), "look");
    }
  });

  it("keeps the image reference of a tool result on the result", () => {
    const source = new PiConversation();
    source.reset(
      linesOf([
        person("u1", null, 0, "go"),
        agent("a1", "u1", 1, [call("c1")], "toolUse"),
        result("r1", "a1", 2, "c1", [{ type: "text", text: "Read image" }, imageReference(60, 50, "image/jpeg")]),
      ]),
    );
    assert.deepEqual(callsOf(source.turns())[0]?.result?.images, [
      { kind: "image", line: 0, start: 50, end: 130, mediaType: "image/jpeg", bytes: 60 },
    ]);
  });

  it("leaves out an image reference with no media type, an empty range or a size that is not a whole number", () => {
    const source = new PiConversation();
    const bad = [
      { image: { line: 0, start: 5, end: 9, bytes: 3 } },
      { image: { line: 0, start: 5, end: 9, media_type: "", bytes: 3 } },
      { image: { line: 0, start: 9, end: 9, media_type: "image/png", bytes: 3 } },
      { image: { line: 0, start: 5, end: 9, media_type: "image/png", bytes: "3" } },
    ];
    source.reset(linesOf([person("u1", null, 0, [{ type: "text", text: "look" }, ...bad])]));
    const item = source.turns()[0]?.items[0];
    assert.equal(item?.kind === "person" ? item.images.length : -1, 0);
  });

  it("keeps an image of a tool result on the result", () => {
    const source = new PiConversation();
    source.reset(
      linesOf([
        person("u1", null, 0, "go"),
        agent("a1", "u1", 1, [call("c1")], "toolUse"),
        result("r1", "a1", 2, "c1", [
          { type: "text", text: "Read image" },
          { type: "image", data: elided(80, 50), mimeType: "image/jpeg" },
        ]),
      ]),
    );
    assert.deepEqual(callsOf(source.turns())[0]?.result?.images, [
      { kind: "image", line: 0, start: 50, end: 130, mediaType: "image/jpeg", bytes: 60 },
    ]);
  });

  it("leaves out an image whose data the helper did not elide, and one with no media type", () => {
    const source = new PiConversation();
    source.reset(
      linesOf([
        person("u1", null, 0, [
          { type: "text", text: "look" },
          { type: "image", data: "QUJD", mimeType: "image/png" },
          { type: "image", data: elided(40), mimeType: "" },
        ]),
      ]),
    );
    const item = source.turns()[0]?.items[0];
    assert.equal(item?.kind === "person" ? item.images.length : -1, 0);
  });

  it("carries an elided part's size and range, in Pi's text, a tool's input and a tool's result", () => {
    const source = new PiConversation();
    source.reset(
      linesOf([
        person("u1", null, 0, "go"),
        agent(
          "a1",
          "u1",
          1,
          [
            { type: "text", text: elided(70000, 10) },
            { type: "toolCall", id: "c1", name: "write", arguments: { path: "/a", content: elided(90000, 20) } },
          ],
          "toolUse",
        ),
        result("r1", "a1", 2, "c1", [{ type: "text", text: elided(80000, 30) }]),
      ]),
    );
    const text = source.turns()[0]?.items[1];
    assert.deepEqual(text?.kind === "agent-text" ? text.body : undefined, [
      { kind: "elided", line: 0, start: 10, end: 70010, bytes: 70000 },
    ]);
    const tool = callsOf(source.turns())[0];
    assert.deepEqual(tool?.input.content, { kind: "elided", line: 0, start: 20, end: 90020, bytes: 90000 });
    assert.deepEqual(tool?.result?.body, [{ kind: "elided", line: 0, start: 30, end: 80030, bytes: 80000 }]);
  });

  it("never passes the helper's reference JSON on to a view", () => {
    const source = new PiConversation();
    source.reset(
      linesOf([
        person("u1", null, 0, [{ type: "image", data: elided(40), mimeType: "image/png" }]),
        agent("a1", "u1", 1, [{ type: "text", text: elided(70000) }]),
      ]),
    );
    assert.ok(!JSON.stringify(source.turns()).includes('"elided":{'));
  });

  it("does not throw on a reference that is malformed", () => {
    const source = new PiConversation();
    source.reset(
      linesOf([
        person("u1", null, 0, "go"),
        agent(
          "a1",
          "u1",
          1,
          [
            { type: "text", text: { elided: { line: -1, start: 5, end: 2, bytes: "x" } } },
            { type: "toolCall", id: "c1", name: "write", arguments: { content: { elided: 7 } } },
          ],
          "toolUse",
        ),
      ]),
    );
    assert.doesNotThrow(() => source.turns());
    assert.deepEqual(outline(source.turns()), [["person: go", "tool: write"]]);
  });
});

describe("the chain from the latest entry", () => {
  const abandoned = [
    person("u1", null, 0, "first question"),
    agent("a1", "u1", 1, [said("first answer")]),
    person("u2", "a1", 2, "second question, abandoned"),
    agent("a2", "u2", 3, [said("abandoned answer")]),
    person("u2b", "a1", 4, "second question, edited"),
    agent("a2b", "u2b", 5, [said("kept answer")]),
  ];

  it("draws the branch that ends at the latest entry, and none of an abandoned one", () => {
    const source = new PiConversation();
    source.reset(linesOf(abandoned));
    assert.deepEqual(outline(source.turns()), [
      ["person: first question", "agent: first answer"],
      ["person: second question, edited", "agent: kept answer"],
    ]);
  });

  it("draws the branch when an entry with no message ends the file, as Pi writes a label after one", () => {
    const source = new PiConversation();
    source.reset(
      linesOf([
        ...abandoned,
        { type: "label", id: "l1", parentId: "a2b", timestamp: at(6), targetId: "u1", label: "x" },
      ]),
    );
    assert.deepEqual(outline(source.turns()), [
      ["person: first question", "agent: first answer"],
      ["person: second question, edited", "agent: kept answer"],
    ]);
  });

  it("moves to the other branch when a later append continues an earlier entry", () => {
    const lines = linesOf(abandoned.slice(0, 4));
    const source = new PiConversation();
    source.reset(lines);
    assert.equal(outline(source.turns()).at(-1)?.[0], "person: second question, abandoned");
    source.append(linesOf(abandoned.slice(4), lines.at(-1)?.end ?? 0));
    assert.deepEqual(outline(source.turns()).at(-1), ["person: second question, edited", "agent: kept answer"]);
  });

  it("starts the chain at an entry whose parent is not loaded, and extends it backward when the parent's page comes", () => {
    const lines = fixtureLines("bash-resumed.jsonl");
    const source = new PiConversation();
    source.reset(lines.slice(7));
    assert.deepEqual(
      outline(source.turns()).map((items) => items.at(-1)),
      [`agent: ${HELLO}`, "agent: The command failed with exit code 3."],
    );
    source.prepend(lines.slice(0, 7));
    assert.equal(source.turns().length, 3);
    assert.equal(source.turns()[0]?.items[0]?.kind, "person");
  });

  it("keeps a turn whole when the page edge falls inside it, and names it after the person's message once that arrives", () => {
    const lines = fixtureLines("bash-resumed.jsonl");
    const source = new PiConversation();
    source.reset(lines.slice(5));
    const first = source.turns()[0];
    assert.equal(first?.items[0]?.kind, "agent-text");
    assert.equal(first?.id, "2dfbcf18:0");
    assert.equal(first?.finished, true);
    source.prepend(lines.slice(0, 5));
    assert.equal(source.turns()[0]?.id, "09ad994c");
    assert.deepEqual(outline(source.turns())[0]?.slice(0, 2), [
      "person: Run the shell command `echo fake-tool-ok` and tell me what it printed.",
      "tool: bash",
    ]);
    assert.notEqual(callsOf(source.turns())[0]?.result, null);
  });

  it("repeats no item when an earlier page overlaps the window", () => {
    const lines = fixtureLines("bash-resumed.jsonl");
    const source = new PiConversation();
    source.reset(lines.slice(5));
    source.prepend(lines.slice(0, 9));
    assert.equal(source.turns().length, 3);
    assert.equal(outline(source.turns()).flat().length, 8);
  });

  it("shows a line once when it is delivered twice, and once when the same id is written at two places", () => {
    const lines = fixtureLines("plain.jsonl");
    const source = new PiConversation();
    source.reset(lines);
    source.append(lines.slice(3));
    source.append(linesOf([JSON.parse(lines[4]?.text ?? "{}")], lines.at(-1)?.end ?? 0));
    assert.deepEqual(outline(source.turns()), [["person: Say hello.", `agent: ${HELLO}`]]);
  });

  it("replaces everything on reset", () => {
    const { source } = loaded("bash-resumed.jsonl");
    source.reset(fixtureLines("plain.jsonl"));
    assert.deepEqual(outline(source.turns()), [["person: Say hello.", `agent: ${HELLO}`]]);
  });

  it("adds the lines of a later append to the last turn", () => {
    const lines = fixtureLines("edit.jsonl");
    const source = new PiConversation();
    source.reset(lines.slice(0, 8));
    assert.equal(source.turns().length, 1);
    assert.equal(source.turns()[0]?.finished, false);
    source.append(lines.slice(8));
    assert.equal(source.turns().length, 1);
    assert.equal(outline(source.turns())[0]?.at(-1), "agent: Done: notes.txt holds count = [4].");
    assert.equal(source.turns()[0]?.finished, true);
  });
});

describe("what a change costs", () => {
  /** A conversation whose parser counts the lines it is asked to read. */
  function counting(): { source: PiConversation; parsed: () => number } {
    let count = 0;
    const source = new PiConversation({
      parse: (text) => {
        count += 1;
        return JSON.parse(text);
      },
    });
    return { source, parsed: () => count };
  }

  it("parses only the new lines of an append, and a line it holds already not at all", () => {
    const lines = fixtureLines("bash-resumed.jsonl");
    const { source, parsed } = counting();
    source.reset(lines.slice(0, 5));
    assert.equal(parsed(), 5);
    source.append(lines.slice(5));
    assert.equal(parsed(), lines.length);
    source.append(lines.slice(1, 5));
    assert.equal(parsed(), lines.length);
    source.turns();
    source.turns();
    assert.equal(parsed(), lines.length);
  });

  it("parses only the page of a prepend", () => {
    const lines = fixtureLines("bash-resumed.jsonl");
    const { source, parsed } = counting();
    source.reset(lines.slice(7));
    assert.equal(parsed(), lines.length - 7);
    source.prepend(lines.slice(0, 7));
    assert.equal(parsed(), lines.length);
  });

  it("keeps the turns before the last one as they were when lines are appended", () => {
    const lines = fixtureLines("bash-resumed.jsonl");
    const source = new PiConversation();
    source.reset(lines.slice(0, 8));
    const before = outline(source.turns());
    source.append(lines.slice(8));
    assert.deepEqual(outline(source.turns()).slice(0, before.length - 1), before.slice(0, -1));
    assert.equal(source.turns().length, 3);
  });

  it("returns the same turns when nothing was added since, and new turns when something was", () => {
    const lines = fixtureLines("bash-resumed.jsonl");
    const source = new PiConversation();
    source.reset(lines.slice(0, 7));
    const first = source.turns();
    assert.equal(source.turns(), first);
    source.append(lines.slice(2, 7));
    assert.equal(source.turns(), first);
    source.append(lines.slice(7));
    assert.notEqual(source.turns(), first);
    assert.equal(source.turns().length, 3);
  });

  it("returns the same turns after an append of only entries that draw nothing and extend the latest one", () => {
    const lines = fixtureLines("plain.jsonl");
    const source = new PiConversation();
    source.reset(lines);
    const first = source.turns();
    const end = lines.at(-1)?.end ?? 0;
    source.append(
      linesOf(
        [
          {
            type: "model_change",
            id: "m9",
            parentId: "aeb2a4d7",
            timestamp: at(9),
            provider: "fake",
            modelId: "other",
          },
          { type: "thinking_level_change", id: "t9", parentId: "m9", timestamp: at(10), thinkingLevel: "high" },
        ],
        end,
      ),
    );
    assert.equal(source.turns(), first);
    source.append(linesOf([person("u9", "t9", 11, "later")], end + 1000));
    assert.notEqual(source.turns(), first);
    assert.deepEqual(outline(source.turns()).at(-1), ["person: later"]);
  });

  it("draws anew when an entry with nothing to draw moves the chain onto another branch", () => {
    const lines = linesOf([
      person("u1", null, 0, "q"),
      agent("a1", "u1", 1, [said("one")]),
      person("u2", "a1", 2, "q2"),
      agent("a2", "u2", 3, [said("two")]),
    ]);
    const source = new PiConversation();
    source.reset(lines);
    const first = source.turns();
    source.append(
      linesOf(
        [{ type: "label", id: "l1", parentId: "a1", timestamp: at(4), targetId: "u1", label: "x" }],
        lines.at(-1)?.end ?? 0,
      ),
    );
    assert.notEqual(source.turns(), first);
    assert.deepEqual(outline(source.turns()), [["person: q", "agent: one"]]);
  });

  it("reads a call's output once, however many entries arrive after its result", () => {
    const lines = linesOf([
      person("u1", null, 0, "q"),
      agent("a1", "u1", 1, [call("c1")], "toolUse"),
      result("r1", "a1", 2, "c1", textBlock("hi")),
      agent("a2", "r1", 3, [said("done")]),
    ]);
    const source = new PiConversation();
    source.reset(lines.slice(0, 3));
    const [read] = callsOf(source.turns());
    assert.ok(read !== undefined && read.result !== null);
    source.append(lines.slice(3));
    assert.deepEqual(outline(source.turns()).at(-1)?.at(-1), "agent: done");
    assert.equal(callsOf(source.turns())[0], read);
  });
});

describe("the shell prefix and the permission label of Pi", () => {
  it("marks a shell command with an exclamation mark, as Pi's editor does", () => {
    assert.equal(new PiConversation().shellPrefix, "!");
  });

  it("names no permission mode, before and after lines are loaded", () => {
    const source = new PiConversation();
    assert.equal(source.permissionLabel(), undefined);
    source.reset(fixtureLines("edit.jsonl"));
    assert.equal(source.permissionLabel(), undefined);
  });
});

describe("a Pi conversation that grows line by line", () => {
  const entry = (id: string, parentId: string | null, message: object) => ({ type: "message", id, parentId, message });
  const records = [
    entry("a", null, { role: "user", content: "one" }),
    entry("b", "a", {
      role: "assistant",
      stopReason: "toolUse",
      content: [{ type: "toolCall", id: "t", name: "bash", arguments: {} }],
    }),
    { type: "model_change", id: "quiet", parentId: "b" },
    entry("c", "quiet", { role: "toolResult", toolCallId: "t", content: "got" }),
    entry("d", "c", { role: "assistant", stopReason: "stop", content: [{ type: "text", text: "done" }] }),
    entry("e", "d", { role: "user", content: "two" }),
    entry("f", "a", { role: "assistant", stopReason: "stop", content: [{ type: "text", text: "another branch" }] }),
    entry("g", "f", { role: "user", content: "three" }),
  ];
  const written = records.map((record, index) => ({
    start: index * 10,
    end: index * 10 + 9,
    text: JSON.stringify(record),
  }));
  const cases = { "a session with another branch": written, "bash-resumed.jsonl": loaded("bash-resumed.jsonl").lines };

  for (const [what, lines] of Object.entries(cases))
    it(`has the turns that reading ${what} at once gives, after each line`, () => {
      const grown = new PiConversation();
      grown.reset([]);
      for (let held = 1; held <= lines.length; held += 1) {
        grown.append(lines.slice(held - 1, held));
        const atOnce = new PiConversation();
        atOnce.reset(lines.slice(0, held));
        assert.deepEqual(grown.turns(), atOnce.turns(), `after line ${held}`);
      }
    });

  it("keeps the object of a turn no line changed", () => {
    const source = new PiConversation();
    source.reset(written.slice(0, 6));
    const [first] = source.turns();
    source.append([
      {
        start: 90,
        end: 99,
        text: JSON.stringify(
          entry("h", "e", { role: "assistant", stopReason: "stop", content: [{ type: "text", text: "yes" }] }),
        ),
      },
    ]);
    assert.equal(source.turns()[0], first);
    assert.equal(source.turns()[1]?.items.length, 2);
  });
});
