import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ConversationRows, Disclosure, formatDuration, imageLabel,type ChatRow, type ToolGroupRow, type TurnRows, type WorkedRow } from "../../src/chat-view/rows.ts";
import type { Body, ImageReference, ToolCallItem, ToolResult, Turn, TurnItem } from "../../src/port/conversation.ts";

// The rows a chat view draws from the conversation port's turns. Fixtures use the port's own types, so no agent is named.

const text = (value: string): Body => [{ kind: "text", text: value }];
const person = (id: string, value: string, images: readonly ImageReference[] = []): TurnItem => ({ kind: "person", id, body: text(value), images });
const say = (id: string, value: string): TurnItem => ({ kind: "agent-text", id, body: text(value) });
const notice = (id: string, reason: "compaction" | "interrupted", value: string): TurnItem => ({ kind: "notice", id, reason, text: value });
const result = (value: string, over: Partial<ToolResult> = {}): ToolResult => ({ body: text(value), isError: false, images: [], ...over });
const call = (id: string, name: string, input: Record<string, unknown> = {}, outcome: ToolResult | null = result("ok")): ToolCallItem => ({
  kind: "tool-call",
  id,
  callId: `call-${id}`,
  name,
  input,
  result: outcome,
});
const image = (bytes: number, mediaType = "image/png"): ImageReference => ({ kind: "image", line: 0, start: 10, end: 99, mediaType, bytes });

const SECOND = 1000;
const turnOf = (items: readonly TurnItem[], over: Partial<Turn> = {}): Turn => ({
  id: items[0]?.id ?? "turn",
  items,
  startedAt: 0,
  endedAt: 12 * SECOND,
  finished: true,
  ...over,
});

const rowsOfTurn = (turn: Turn): TurnRows => {
  const [only] = new ConversationRows().of([turn]);
  assert.ok(only !== undefined);
  return only;
};
const kinds = (rows: readonly ChatRow[]): string[] => rows.map(row => row.kind);
const worked = (turn: TurnRows): WorkedRow => {
  const row = turn.rows.find((candidate): candidate is WorkedRow => candidate.kind === "worked");
  assert.ok(row !== undefined, "the turn has a worked row");
  return row;
};
const groupIn = (rows: readonly ChatRow[]): ToolGroupRow => {
  const row = rows.find((candidate): candidate is ToolGroupRow => candidate.kind === "tool-group");
  assert.ok(row !== undefined, "there is a tool group");
  return row;
};

describe("the person's message", () => {
  it("is a bubble row with the text", () => {
    const rows = rowsOfTurn(turnOf([person("p1", "run the tests"), say("a1", "done")]));
    assert.deepEqual(rows.rows[0], { kind: "person", id: "p1", text: "run the tests", images: [] });
  });

  it("holds the references of the images attached, in the order they were attached", () => {
    const first = image(2048);
    const second = { ...image(3 * 1024 * 1024, "image/jpeg"), start: 500, end: 900 };
    const rows = rowsOfTurn(turnOf([person("p1", "see", [first, second]), say("a1", "ok")]));
    assert.deepEqual(rows.rows[0], { kind: "person", id: "p1", text: "see", images: [first, second] });
  });

  it("holds no images for a message that attached none", () => {
    const first = rowsOfTurn(turnOf([person("p1", "plain"), say("a1", "ok")])).rows[0];
    assert.equal(first?.kind === "person" ? first.images.length : undefined, 0);
  });

  it("labels an image by its media type and size, for a place that cannot draw it", () => {
    assert.equal(imageLabel(image(2048)), "image/png, 2 KB");
    assert.equal(imageLabel(image(3 * 1024 * 1024, "image/jpeg")), "image/jpeg, 3 MB");
  });

  it("keeps the text that surrounds a part left out, and says how much was left out", () => {
    const body: Body = [
      { kind: "text", text: "before " },
      { kind: "elided", line: 0, start: 1, end: 2, bytes: 300_000 },
      { kind: "text", text: " after" },
    ];
    const rows = rowsOfTurn(turnOf([{ kind: "person", id: "p1", body, images: [] }, say("a1", "ok")]));
    const first = rows.rows[0];
    assert.equal(first?.kind === "person" ? first.text : undefined, "before [293 KB left out] after");
  });
});

describe("the agent's text", () => {
  it("is a Markdown row of the whole text", () => {
    const rows = rowsOfTurn(turnOf([person("p1", "hi"), say("a1", "# Title\n\n- one\n- two")]));
    assert.deepEqual(rows.rows[1], { kind: "agent-text", id: "a1", markdown: "# Title\n\n- one\n- two" });
  });

  it("says how much of an elided part was left out instead of showing the reference", () => {
    const body: Body = [{ kind: "text", text: "start " }, { kind: "elided", line: 7, start: 100, end: 900, bytes: 65_536 }];
    const rows = rowsOfTurn(turnOf([person("p1", "hi"), { kind: "agent-text", id: "a1", body }]));
    const row = rows.rows[1];
    assert.equal(row?.kind === "agent-text" ? row.markdown : undefined, "start [64 KB left out]");
    assert.ok(!JSON.stringify(rows).includes('"start":100'));
  });
});

describe("tool calls", () => {
  it("form one group row for consecutive calls, with the count and the names", () => {
    const turn = turnOf([person("p1", "go"), call("c1", "Read"), call("c2", "Bash"), call("c3", "Read")], { finished: false });
    const group = groupIn(rowsOfTurn(turn).rows);
    assert.equal(group.title, "3 tools");
    assert.equal(group.names, "Read, Bash");
    assert.equal(group.calls.length, 3);
    assert.equal(group.id, "c1#group");
  });

  it("start a new group after the agent's text", () => {
    const turn = turnOf([person("p1", "go"), call("c1", "Read"), say("a1", "reading"), call("c2", "Bash"), call("c3", "Bash")], { finished: false });
    const groups = rowsOfTurn(turn).rows.filter((row): row is ToolGroupRow => row.kind === "tool-group");
    assert.deepEqual(groups.map(group => group.title), ["1 tool", "2 tools"]);
  });

  it("list each call with its input as JSON and its result when the group is opened", () => {
    const turn = turnOf([person("p1", "go"), call("c1", "Bash", { command: "echo hi" }, result("hi\n"))], { finished: false });
    const [only] = groupIn(rowsOfTurn(turn).rows).calls;
    assert.deepEqual(only, { id: "c1", name: "Bash", input: '{\n  "command": "echo hi"\n}', result: { text: "hi\n", failed: false, images: [] } });
  });

  it("cut a long input value and say how many characters were cut", () => {
    const long = "x".repeat(250);
    const turn = turnOf([person("p1", "go"), call("c1", "Write", { content: long, short: "y".repeat(200) })], { finished: false });
    const [only] = groupIn(rowsOfTurn(turn).rows).calls;
    const parsed: unknown = JSON.parse(only?.input ?? "null");
    assert.deepEqual(parsed, { content: `${"x".repeat(200)}… 50 more characters`, short: "y".repeat(200) });
  });

  it("show an input value left out as how much was left out, even deep in the input", () => {
    const input = { edits: [{ new_string: { kind: "elided", line: 1, start: 2, end: 3, bytes: 131_072 } }] };
    const turn = turnOf([person("p1", "go"), call("c1", "Edit", input)], { finished: false });
    const [only] = groupIn(rowsOfTurn(turn).rows).calls;
    assert.deepEqual(JSON.parse(only?.input ?? "null"), { edits: [{ new_string: "[128 KB left out]" }] });
  });

  it("show a result with its error flag and the references of its images", () => {
    const picture = image(5000);
    const outcome = result("boom", { isError: true, images: [picture] });
    const turn = turnOf([person("p1", "go"), call("c1", "Bash", {}, outcome)], { finished: false });
    const group = groupIn(rowsOfTurn(turn).rows);
    assert.deepEqual(group.calls[0]?.result, { text: "boom", failed: true, images: [picture] });
    assert.equal(group.failed, true);
  });

  it("show no images for a result that holds none", () => {
    const turn = turnOf([person("p1", "go"), call("c1", "Bash", {}, result("ok"))], { finished: false });
    assert.deepEqual(groupIn(rowsOfTurn(turn).rows).calls[0]?.result?.images, []);
  });

  it("cut a long result text and say how many characters were cut", () => {
    const turn = turnOf([person("p1", "go"), call("c1", "Bash", {}, result("z".repeat(4001)))], { finished: false });
    const [only] = groupIn(rowsOfTurn(turn).rows).calls;
    assert.equal(only?.result?.text, `${"z".repeat(4000)}… 1 more characters`);
  });

  it("show a call with no result yet as running, and its group too", () => {
    const turn = turnOf([person("p1", "go"), call("c1", "Bash", {}, result("ok")), call("c2", "Bash", {}, null)], { finished: false });
    const group = groupIn(rowsOfTurn(turn).rows);
    assert.equal(group.calls[0]?.result !== undefined, true);
    assert.equal(group.calls[1]?.result, undefined);
    assert.equal(group.running, true);
  });

  it("show a group whose calls all have results as not running", () => {
    const turn = turnOf([person("p1", "go"), call("c1", "Bash")], { finished: false });
    assert.equal(groupIn(rowsOfTurn(turn).rows).running, false);
  });
});

describe("a finished turn", () => {
  it("folds what lies between the person's message and the last text behind one Worked row, closed by default", () => {
    const turn = turnOf([person("p1", "go"), say("a1", "let me look"), call("c1", "Read"), call("c2", "Bash"), say("a2", "all done")]);
    const rows = rowsOfTurn(turn);
    assert.deepEqual(kinds(rows.rows), ["person", "worked", "agent-text"]);
    const fold = worked(rows);
    assert.equal(fold.label, "Worked for 12 s");
    assert.equal(fold.defaultOpen, false);
    assert.deepEqual(kinds(fold.rows), ["agent-text", "tool-group"]);
    const last = rows.rows[2];
    assert.equal(last?.kind === "agent-text" ? last.markdown : undefined, "all done");
  });

  it("has no Worked row when nothing lies between the message and the text", () => {
    const rows = rowsOfTurn(turnOf([person("p1", "hi"), say("a1", "hello")]));
    assert.deepEqual(kinds(rows.rows), ["person", "agent-text"]);
  });

  it("folds a turn of only tool calls with no final text, and shows nothing as the answer", () => {
    const rows = rowsOfTurn(turnOf([person("p1", "go"), call("c1", "Bash"), call("c2", "Bash")]));
    assert.deepEqual(kinds(rows.rows), ["person", "worked"]);
    assert.deepEqual(kinds(worked(rows).rows), ["tool-group"]);
  });

  it("keeps a notice after the work visible as a muted line outside the fold", () => {
    const rows = rowsOfTurn(turnOf([person("p1", "go"), call("c1", "Bash"), notice("n1", "interrupted", "Interrupted by the person")]));
    assert.deepEqual(kinds(rows.rows), ["person", "worked", "notice"]);
    assert.deepEqual(rows.rows[2], { kind: "notice", id: "n1", text: "Interrupted by the person" });
  });

  it("names a notice that carries no text by its reason", () => {
    const rows = rowsOfTurn(turnOf([person("p1", "go"), say("a1", "ok"), notice("n1", "compaction", "")]));
    assert.deepEqual(rows.rows[2], { kind: "notice", id: "n1", text: "Conversation compacted" });
  });

  it("draws a turn whose person message is on an earlier page without a person row", () => {
    const rows = rowsOfTurn(turnOf([call("c1", "Bash"), say("a1", "done")], { id: "c1" }));
    assert.deepEqual(kinds(rows.rows), ["worked", "agent-text"]);
  });

  it("says only Worked when the turn has no times", () => {
    const rows = rowsOfTurn(turnOf([person("p1", "go"), call("c1", "Bash"), say("a1", "ok")], { startedAt: null }));
    assert.equal(worked(rows).label, "Worked");
  });

  it("gives the Worked row an id that stays when more turns follow it", () => {
    const first = turnOf([person("p1", "go"), call("c1", "Bash"), say("a1", "ok")]);
    const next = turnOf([person("p2", "again"), say("a2", "ok")], { finished: false });
    const before = worked(rowsOfTurn(first)).id;
    const [firstRows] = new ConversationRows().of([first, next]);
    assert.equal(worked(firstRows ?? { id: "", rows: [] }).id, before);
  });
});

describe("an unfinished turn", () => {
  it("shows everything, in order, with its tool groups open", () => {
    const turn = turnOf([person("p1", "go"), say("a1", "looking"), call("c1", "Read"), call("c2", "Read")], { finished: false });
    const rows = rowsOfTurn(turn);
    assert.deepEqual(kinds(rows.rows), ["person", "agent-text", "tool-group"]);
    assert.equal(groupIn(rows.rows).defaultOpen, true);
  });
});

describe("a duration", () => {
  const label = (milliseconds: number): string => formatDuration(milliseconds);

  it("is seconds under a minute: 0 s and 59 s", () => {
    assert.deepEqual([label(0), label(59_000), label(59_999)], ["0 s", "59 s", "59 s"]);
  });

  it("is minutes and seconds from a minute: 61 s, 2 min and 59 min 59 s", () => {
    assert.deepEqual([label(60_000), label(61_000), label(120_000), label(3_599_000)], ["1 min", "1 min 1 s", "2 min", "59 min 59 s"]);
  });

  it("is hours and minutes from an hour: 1 h 2 min, 1 h and 25 h", () => {
    assert.deepEqual([label(3_720_000), label(3_600_000), label(3_725_000), label(25 * 3_600_000)], ["1 h 2 min", "1 h", "1 h 2 min", "25 h"]);
  });

  it("is 0 s when the end lies before the start", () => {
    assert.equal(label(-5000), "0 s");
  });

  it("is what a Worked row says for the turn's times", () => {
    const turn = turnOf([person("p1", "go"), call("c1", "Bash"), say("a1", "ok")], { startedAt: 1000, endedAt: 1000 + 3_720_000 });
    assert.equal(worked(rowsOfTurn(turn)).label, "Worked for 1 h 2 min");
  });
});

describe("the rows of one conversation", () => {
  it("are the same object when the same turns come again, so the view does no work", () => {
    const model = new ConversationRows();
    const turns = [turnOf([person("p1", "hi"), say("a1", "hello")])];
    assert.equal(model.of(turns), model.of(turns));
  });

  it("are made anew when the turns are another array", () => {
    const model = new ConversationRows();
    const first = model.of([turnOf([person("p1", "hi"), say("a1", "hello")])]);
    const second = model.of([turnOf([person("p1", "hi"), say("a1", "hello")])]);
    assert.notEqual(first, second);
    assert.deepEqual(first, second);
  });

  it("keep the rows of a turn that did not change when the turns are made anew, and make only the changed turn's", () => {
    const model = new ConversationRows();
    const settled = (): Turn => turnOf([person("p1", "hi"), call("c1", "Bash"), say("a1", "hello")]);
    const first = model.of([settled(), turnOf([person("p2", "next")], { finished: false, endedAt: null })]);
    const second = model.of([settled(), turnOf([person("p2", "next"), say("a2", "typing")], { finished: false, endedAt: null })]);
    assert.equal(second[0], first[0]);
    assert.notEqual(second[1], first[1]);
    assert.deepEqual(second[1]?.rows.map(row => row.kind), ["person", "agent-text"]);
  });

  it("make a turn's rows anew when a result arrives for one of its calls", () => {
    const model = new ConversationRows();
    const running = turnOf([person("p1", "go"), call("c1", "Bash", {}, null)], { finished: false, endedAt: null });
    const done = turnOf([person("p1", "go"), call("c1", "Bash", {}, result("fake-tool-ok"))], { finished: false, endedAt: null });
    const first = model.of([running]);
    const second = model.of([done]);
    assert.notEqual(second[0], first[0]);
    assert.equal(groupIn(second[0]?.rows ?? []).calls[0]?.result?.text, "fake-tool-ok");
  });

  it("make a turn's rows anew when it finishes or its text grows", () => {
    const model = new ConversationRows();
    const first = model.of([turnOf([person("p1", "go"), say("a1", "one")], { finished: false })]);
    const grown = model.of([turnOf([person("p1", "go"), say("a1", "one two")], { finished: false })]);
    const finished = model.of([turnOf([person("p1", "go"), say("a1", "one two")])]);
    assert.notEqual(grown[0], first[0]);
    assert.notEqual(finished[0], grown[0]);
  });

  it("hold one entry per turn, in order, named by the turn", () => {
    const turns = [turnOf([person("p1", "one"), say("a1", "x")]), turnOf([person("p2", "two"), say("a2", "y")])];
    assert.deepEqual(new ConversationRows().of(turns).map(turn => turn.id), ["p1", "p2"]);
  });
});

describe("which rows are open", () => {
  it("is each row's own default until the person opens or closes it", () => {
    const disclosure = new Disclosure();
    assert.equal(disclosure.isOpen({ id: "w", defaultOpen: false }), false);
    assert.equal(disclosure.isOpen({ id: "g", defaultOpen: true }), true);
  });

  it("flips a row on each toggle", () => {
    const disclosure = new Disclosure();
    const row = { id: "w", defaultOpen: false };
    disclosure.toggle(row);
    assert.equal(disclosure.isOpen(row), true);
    disclosure.toggle(row);
    assert.equal(disclosure.isOpen(row), false);
  });

  it("stays as the person left it across a redraw that adds lines, by the row's id", () => {
    const model = new ConversationRows();
    const disclosure = new Disclosure();
    const before = [turnOf([person("p1", "go"), call("c1", "Bash"), say("a1", "ok")])];
    const fold = worked(model.of(before)[0] ?? { id: "", rows: [] });
    disclosure.toggle(fold);
    const after = [...before, turnOf([person("p2", "more"), say("a2", "sure")], { finished: false })];
    const [firstTurn] = model.of(after);
    const sameFold = worked(firstTurn ?? { id: "", rows: [] });
    assert.equal(disclosure.isOpen(sameFold), true);
  });

  it("keeps what the person chose for a tool group when its turn finishes and the group moves into the fold", () => {
    const model = new ConversationRows();
    const disclosure = new Disclosure();
    const running = turnOf([person("p1", "go"), call("c1", "Bash")], { finished: false });
    const group = groupIn(rowsOfTurn(running).rows);
    disclosure.toggle(group);
    assert.equal(disclosure.isOpen(group), false);
    const finished = turnOf([person("p1", "go"), call("c1", "Bash"), say("a1", "ok")]);
    const [turnRows] = model.of([finished]);
    const moved = groupIn(worked(turnRows ?? { id: "", rows: [] }).rows);
    assert.equal(moved.id, group.id);
    assert.equal(disclosure.isOpen(moved), false);
  });
});
