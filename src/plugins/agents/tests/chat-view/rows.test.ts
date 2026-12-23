import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  callResultLines,
  commandOutputLines,
  ConversationRows,
  Disclosure,
  formatDuration,
  imageLabel,
  type ChatRow,
  type EditRow,
  type ToolGroupRow,
  type TurnRows,
  type WorkedRow,
} from "../../src/chat-view/rows.ts";
import type {
  Body,
  DiffLine,
  EditView,
  ImageReference,
  ToolCallItem,
  ToolResult,
  ToolView,
  Turn,
  TurnItem,
} from "@herdr-ade/agent-port";

// The rows a chat view draws from the conversation port's turns. Fixtures use the port's own types, so no agent is named.

const text = (value: string): Body => [{ kind: "text", text: value }];
const person = (id: string, value: string, images: readonly ImageReference[] = []): TurnItem => ({
  kind: "person",
  id,
  body: text(value),
  images,
});
const say = (id: string, value: string): TurnItem => ({ kind: "agent-text", id, body: text(value) });
const notice = (id: string, reason: "compaction" | "interrupted", value: string): TurnItem => ({
  kind: "notice",
  id,
  reason,
  text: value,
});
const result = (value: string, over: Partial<ToolResult> = {}): ToolResult => ({
  body: text(value),
  isError: false,
  images: [],
  ...over,
});
const call = (
  id: string,
  name: string,
  input: Record<string, unknown> = {},
  outcome: ToolResult | null = result("ok"),
  view: ToolView = { kind: "other" },
): ToolCallItem => ({
  kind: "tool-call",
  id,
  callId: `call-${id}`,
  name,
  input,
  result: outcome,
  view,
});
const keep = (value: string): DiffLine => ({ op: "context", text: { kind: "text", text: value } });
const add = (value: string): DiffLine => ({ op: "add", text: { kind: "text", text: value } });
const remove = (value: string): DiffLine => ({ op: "remove", text: { kind: "text", text: value } });
/** The change of the Edit Claude Code ran in the harness: line 2 of /work/notes.txt, from count = [3] to count = [4]. */
const notesEdit: EditView = {
  kind: "edit",
  path: "/work/notes.txt",
  change: "update",
  hunks: [
    {
      oldStart: 1,
      newStart: 1,
      lines: [keep("# Notes"), remove("count = [3]"), add("count = [4]"), keep('name = "alpha"')],
    },
  ],
  added: 1,
  removed: 1,
  omitted: 0,
};
const edit = (id: string, view: EditView = notesEdit, outcome: ToolResult | null = result("ok")): ToolCallItem =>
  call(id, "Edit", {}, outcome, view);
const command = (id: string, line: string, output: readonly string[], exitCode: number | null = null): ToolCallItem =>
  call(id, "Bash", { command: line }, result(output.join("\n")), {
    kind: "command",
    command: { kind: "text", text: line },
    output: output.map((text) => ({ kind: "text", text })),
    exitCode,
  });
const editIn = (rows: readonly ChatRow[]): EditRow => {
  const row = rows.find((candidate): candidate is EditRow => candidate.kind === "edit");
  assert.ok(row !== undefined, "there is an edit row");
  return row;
};
const image = (bytes: number, mediaType = "image/png"): ImageReference => ({
  kind: "image",
  line: 0,
  start: 10,
  end: 99,
  mediaType,
  bytes,
});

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
const kinds = (rows: readonly ChatRow[]): string[] => rows.map((row) => row.kind);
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
    const body: Body = [
      { kind: "text", text: "start " },
      { kind: "elided", line: 7, start: 100, end: 900, bytes: 65_536 },
    ];
    const rows = rowsOfTurn(turnOf([person("p1", "hi"), { kind: "agent-text", id: "a1", body }]));
    const row = rows.rows[1];
    assert.equal(row?.kind === "agent-text" ? row.markdown : undefined, "start [64 KB left out]");
    assert.ok(!JSON.stringify(rows).includes('"start":100'));
  });
});

describe("tool calls", () => {
  it("form one group row for consecutive calls, with the count and the names", () => {
    const turn = turnOf([person("p1", "go"), call("c1", "Read"), call("c2", "Bash"), call("c3", "Read")], {
      finished: false,
    });
    const group = groupIn(rowsOfTurn(turn).rows);
    assert.equal(group.title, "3 tools");
    assert.equal(group.names, "Read, Bash");
    assert.equal(group.calls.length, 3);
    assert.equal(group.id, "c1#group");
  });

  it("start a new group after the agent's text", () => {
    const turn = turnOf(
      [person("p1", "go"), call("c1", "Read"), say("a1", "reading"), call("c2", "Bash"), call("c3", "Bash")],
      { finished: false },
    );
    const groups = rowsOfTurn(turn).rows.filter((row): row is ToolGroupRow => row.kind === "tool-group");
    assert.deepEqual(
      groups.map((group) => group.title),
      ["1 tool", "2 tools"],
    );
  });

  it("list a call of another tool with its input as JSON and its result when the group is opened", () => {
    const turn = turnOf([person("p1", "go"), call("c1", "WebSearch", { query: "gpui" }, result("results\n"))], {
      finished: false,
    });
    const [only] = groupIn(rowsOfTurn(turn).rows).calls;
    assert.deepEqual(only, {
      id: "c1",
      name: "WebSearch",
      content: { kind: "input", input: '{\n  "query": "gpui"\n}' },
      result: { text: "results\n", failed: false, images: [] },
    });
  });

  it("list a command as the command and its first four lines of output, counting the lines after them", () => {
    const turn = turnOf(
      [person("p1", "go"), command("c1", "npm test", ["one", "", "two", "three", "four", "five", "six"])],
      { finished: false },
    );
    const [only] = groupIn(rowsOfTurn(turn).rows).calls;
    assert.deepEqual(only?.content, {
      kind: "command",
      command: "npm test",
      head: ["one", "two", "three", "four"],
      more: 2,
      rest: "five\nsix",
      status: undefined,
    });
  });

  it("list a command with the exit status it ended with", () => {
    const turn = turnOf([person("p1", "go"), command("c1", "false", [], 1), command("c2", "true", [], 0)], {
      finished: false,
    });
    const calls = groupIn(rowsOfTurn(turn).rows).calls;
    assert.deepEqual(
      calls.map((row) => (row.content.kind === "command" ? row.content.status : "not a command")),
      ["exit 1", "exit 0"],
    );
  });

  it("list a read as its file name after its folder, and a search as its pattern, each on one line with its detail", () => {
    const read = call("c1", "Read", {}, result("x"), {
      kind: "read",
      path: "/home/me/work/src/a.ts",
      detail: "12 lines",
    });
    const search = call("c2", "Grep", {}, null, { kind: "search", pattern: "a/b", detail: null });
    const turn = turnOf([person("p1", "go"), read, search], { finished: false });
    const calls = groupIn(rowsOfTurn(turn).rows).calls;
    assert.deepEqual(
      calls.map((row) => row.content),
      [
        { kind: "line", folder: "src/", target: "a.ts", detail: "12 lines" },
        { kind: "line", folder: "", target: "a/b", detail: undefined },
      ],
    );
  });

  it("cut a long input value and say how many characters were cut", () => {
    const long = "x".repeat(250);
    const turn = turnOf([person("p1", "go"), call("c1", "Write", { content: long, short: "y".repeat(200) })], {
      finished: false,
    });
    const [only] = groupIn(rowsOfTurn(turn).rows).calls;
    const parsed: unknown = JSON.parse(only?.content.kind === "input" ? only.content.input : "null");
    assert.deepEqual(parsed, { content: `${"x".repeat(200)}… 50 more characters`, short: "y".repeat(200) });
  });

  it("show an input value left out as how much was left out, even deep in the input", () => {
    const input = { edits: [{ new_string: { kind: "elided", line: 1, start: 2, end: 3, bytes: 131_072 } }] };
    const turn = turnOf([person("p1", "go"), call("c1", "Edit", input)], { finished: false });
    const [only] = groupIn(rowsOfTurn(turn).rows).calls;
    assert.deepEqual(JSON.parse(only?.content.kind === "input" ? only.content.input : "null"), {
      edits: [{ new_string: "[128 KB left out]" }],
    });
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
    const turn = turnOf([person("p1", "go"), call("c1", "Bash", {}, result("ok")), call("c2", "Bash", {}, null)], {
      finished: false,
    });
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

describe("a change to a file", () => {
  it("is a row of its own between the groups of the calls around it, in order", () => {
    const turn = turnOf([person("p1", "go"), call("c1", "Read"), call("c2", "Grep"), edit("c3"), call("c4", "Bash")], {
      finished: false,
    });
    const rows = rowsOfTurn(turn).rows;
    assert.deepEqual(kinds(rows), ["person", "tool-group", "edit", "tool-group"]);
    const groups = rows.filter((row): row is ToolGroupRow => row.kind === "tool-group");
    assert.deepEqual(
      groups.map((group) => group.names),
      ["Read, Grep", "Bash"],
    );
    assert.equal(rows[2]?.id, "c3");
  });

  it("alone is one edit row: the file, the counts, and each line numbered with its changed words marked", () => {
    const rows = rowsOfTurn(turnOf([person("p1", "go"), edit("c1")], { finished: false })).rows;
    assert.deepEqual(kinds(rows), ["person", "edit"]);
    const lines = [
      { op: "context", number: 1, oldNumber: 1, newNumber: 1, segments: [{ text: "# Notes", changed: false }] },
      {
        op: "remove",
        number: 2,
        oldNumber: 2,
        newNumber: undefined,
        segments: [
          { text: "count = [", changed: false },
          { text: "3", changed: true },
          { text: "]", changed: false },
        ],
      },
      {
        op: "add",
        number: 2,
        oldNumber: undefined,
        newNumber: 2,
        segments: [
          { text: "count = [", changed: false },
          { text: "4", changed: true },
          { text: "]", changed: false },
        ],
      },
      { op: "context", number: 3, oldNumber: 3, newNumber: 3, segments: [{ text: 'name = "alpha"', changed: false }] },
    ] as const;
    assert.deepEqual(editIn(rows), {
      kind: "edit",
      id: "c1",
      name: "Edit",
      title: "Update",
      folder: "work/",
      file: "notes.txt",
      added: 1,
      removed: 1,
      head: [lines],
      more: 0,
      hunks: [lines],
      omitted: 0,
      result: { text: "ok", failed: false, images: [] },
    } satisfies EditRow);
  });

  it("numbers a kept or removed line as the old file counts it and an added line as the new file does", () => {
    const moved: EditView = {
      ...notesEdit,
      hunks: [{ oldStart: 10, newStart: 12, lines: [keep("a"), remove("b"), add("c"), keep("d")] }],
    };
    const row = editIn(rowsOfTurn(turnOf([person("p1", "go"), edit("c1", moved)], { finished: false })).rows);
    assert.deepEqual(
      row.hunks.flat().map((line) => line.number),
      [10, 11, 13, 12],
    );
  });

  it("numbers each line in both files for two gutters: a kept line in both, a removed one only in the old, an added one only in the new", () => {
    const moved: EditView = {
      ...notesEdit,
      hunks: [{ oldStart: 10, newStart: 12, lines: [keep("a"), remove("b"), add("c"), keep("d")] }],
    };
    const row = editIn(rowsOfTurn(turnOf([person("p1", "go"), edit("c1", moved)], { finished: false })).rows);
    assert.deepEqual(
      row.hunks.flat().map((line) => [line.oldNumber, line.newNumber]),
      [
        [10, 12],
        [11, undefined],
        [undefined, 13],
        [12, 14],
      ],
    );
  });

  it("numbers a made file's lines only in the new file, and a change with no start in neither", () => {
    const created: EditView = {
      kind: "edit",
      path: "notes.txt",
      change: "create",
      hunks: [{ oldStart: null, newStart: 1, lines: [add("a"), add("b")] }],
      added: 2,
      removed: 0,
      omitted: 0,
    };
    const made = editIn(
      rowsOfTurn(turnOf([person("p1", "go"), call("c1", "Write", {}, result("ok"), created)], { finished: false }))
        .rows,
    );
    assert.deepEqual(
      made.hunks.flat().map((line) => [line.oldNumber, line.newNumber]),
      [
        [undefined, 1],
        [undefined, 2],
      ],
    );
    const running: EditView = {
      ...notesEdit,
      hunks: [{ oldStart: null, newStart: null, lines: [keep("x"), remove("y")] }],
    };
    const unnumbered = editIn(
      rowsOfTurn(turnOf([person("p1", "go"), edit("c2", running, null)], { finished: false })).rows,
    );
    assert.deepEqual(
      unnumbered.hunks.flat().map((line) => [line.oldNumber, line.newNumber]),
      [
        [undefined, undefined],
        [undefined, undefined],
      ],
    );
  });

  it("opens its first 40 lines across its hunks and counts the rest behind them", () => {
    const lines = (count: number, from: number): DiffLine[] =>
      Array.from({ length: count }, (_, index) => add(`line ${from + index}`));
    const long: EditView = {
      ...notesEdit,
      hunks: [
        { oldStart: 1, newStart: 1, lines: lines(30, 1) },
        { oldStart: 50, newStart: 80, lines: lines(15, 31) },
      ],
      added: 45,
      removed: 0,
    };
    const row = editIn(rowsOfTurn(turnOf([person("p1", "go"), edit("c1", long)], { finished: false })).rows);
    assert.deepEqual(
      row.head.map((hunk) => hunk.length),
      [30, 10],
    );
    assert.equal(row.more, 5);
    assert.deepEqual(
      row.hunks.map((hunk) => hunk.length),
      [30, 15],
    );
    assert.equal(row.head[1]?.at(-1)?.number, 89);
  });

  it("opens a change of 40 lines whole", () => {
    const whole: EditView = {
      ...notesEdit,
      hunks: [{ oldStart: 1, newStart: 1, lines: Array.from({ length: 40 }, () => keep("x")) }],
    };
    const row = editIn(rowsOfTurn(turnOf([person("p1", "go"), edit("c1", whole)], { finished: false })).rows);
    assert.deepEqual([row.head[0]?.length, row.more], [40, 0]);
  });

  it("one after another are consecutive edit rows", () => {
    const rows = rowsOfTurn(turnOf([person("p1", "go"), edit("c1"), edit("c2")], { finished: false })).rows;
    assert.deepEqual(kinds(rows), ["person", "edit", "edit"]);
  });

  it("while it runs is an edit row with no result, and with no numbers where the change gives none", () => {
    const running: EditView = {
      ...notesEdit,
      hunks: [{ oldStart: null, newStart: null, lines: [remove("count = [3]"), add("count = [4]")] }],
    };
    const row = editIn(rowsOfTurn(turnOf([person("p1", "go"), edit("c1", running, null)], { finished: false })).rows);
    assert.equal(row.result, undefined);
    assert.deepEqual(
      row.hunks.flat().map((line) => line.number),
      [undefined, undefined],
    );
  });

  it("that makes a file is titled Create and counts the lines it leaves out", () => {
    const created: EditView = {
      kind: "edit",
      path: "notes.txt",
      change: "create",
      hunks: [{ oldStart: null, newStart: 1, lines: [add("a"), add("b")] }],
      added: 30,
      removed: 0,
      omitted: 28,
    };
    const row = editIn(
      rowsOfTurn(turnOf([person("p1", "go"), call("c1", "Write", {}, result("ok"), created)], { finished: false }))
        .rows,
    );
    assert.deepEqual([row.title, row.folder, row.file, row.added, row.omitted], ["Create", "", "notes.txt", 30, 28]);
    assert.deepEqual(
      row.hunks.flat().map((line) => [line.number, line.segments]),
      [
        [1, [{ text: "a", changed: false }]],
        [2, [{ text: "b", changed: false }]],
      ],
    );
  });

  it("that failed keeps the error it got", () => {
    const row = editIn(
      rowsOfTurn(
        turnOf([person("p1", "go"), edit("c1", notesEdit, result("File has not been read yet.", { isError: true }))], {
          finished: false,
        }),
      ).rows,
    );
    assert.deepEqual(row.result, { text: "File has not been read yet.", failed: true, images: [] });
  });

  it("stays in sight after its turn ends, after the fold of the other work and before the last text", () => {
    const rows = rowsOfTurn(
      turnOf([
        person("p1", "go"),
        say("a1", "editing"),
        call("c1", "Read"),
        edit("c2"),
        call("c3", "Bash"),
        edit("c4"),
        say("a2", "done"),
      ]),
    );
    assert.deepEqual(kinds(rows.rows), ["person", "worked", "edit", "edit", "agent-text"]);
    assert.deepEqual(
      rows.rows.filter((row) => row.kind === "edit").map((row) => row.id),
      ["c2", "c4"],
    );
    assert.deepEqual(kinds(worked(rows).rows), ["agent-text", "tool-group", "tool-group"]);
  });

  it("stays in sight after a turn that ended without text, after the fold of its other calls", () => {
    const rows = rowsOfTurn(turnOf([person("p1", "go"), call("c1", "Read"), edit("c2")]));
    assert.deepEqual(kinds(rows.rows), ["person", "worked", "edit"]);
  });

  it("leaves no Worked row when it was the only work before the last text", () => {
    const rows = rowsOfTurn(turnOf([person("p1", "go"), edit("c1"), say("a1", "done")]));
    assert.deepEqual(kinds(rows.rows), ["person", "edit", "agent-text"]);
  });
});

describe("a finished turn", () => {
  it("folds what lies between the person's message and the last text behind one Worked row, closed by default", () => {
    const turn = turnOf([
      person("p1", "go"),
      say("a1", "let me look"),
      call("c1", "Read"),
      call("c2", "Bash"),
      say("a2", "all done"),
    ]);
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
    const rows = rowsOfTurn(
      turnOf([person("p1", "go"), call("c1", "Bash"), notice("n1", "interrupted", "Interrupted by the person")]),
    );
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
    const turn = turnOf([person("p1", "go"), say("a1", "looking"), call("c1", "Read"), call("c2", "Read")], {
      finished: false,
    });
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
    assert.deepEqual(
      [label(60_000), label(61_000), label(120_000), label(3_599_000)],
      ["1 min", "1 min 1 s", "2 min", "59 min 59 s"],
    );
  });

  it("is hours and minutes from an hour: 1 h 2 min, 1 h and 25 h", () => {
    assert.deepEqual(
      [label(3_720_000), label(3_600_000), label(3_725_000), label(25 * 3_600_000)],
      ["1 h 2 min", "1 h", "1 h 2 min", "25 h"],
    );
  });

  it("is 0 s when the end lies before the start", () => {
    assert.equal(label(-5000), "0 s");
  });

  it("is what a Worked row says for the turn's times", () => {
    const turn = turnOf([person("p1", "go"), call("c1", "Bash"), say("a1", "ok")], {
      startedAt: 1000,
      endedAt: 1000 + 3_720_000,
    });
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
    const second = model.of([
      settled(),
      turnOf([person("p2", "next"), say("a2", "typing")], { finished: false, endedAt: null }),
    ]);
    assert.equal(second[0], first[0]);
    assert.notEqual(second[1], first[1]);
    assert.deepEqual(
      second[1]?.rows.map((row) => row.kind),
      ["person", "agent-text"],
    );
  });

  it("make a turn's rows anew when a result arrives for one of its calls", () => {
    const model = new ConversationRows();
    const running = turnOf([person("p1", "go"), call("c1", "Bash", {}, null)], { finished: false, endedAt: null });
    const done = turnOf([person("p1", "go"), call("c1", "Bash", {}, result("fake-tool-ok"))], {
      finished: false,
      endedAt: null,
    });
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
    assert.deepEqual(
      new ConversationRows().of(turns).map((turn) => turn.id),
      ["p1", "p2"],
    );
  });
});

describe("the lines drawn under a call for its result", () => {
  const picture = image(2048);
  const callOf = (item: ToolCallItem) => {
    const [only] = groupIn(rowsOfTurn(turnOf([person("p1", "go"), item], { finished: false })).rows).calls;
    assert.ok(only?.result !== undefined, "the call has a result row");
    return { content: only.content, result: only.result };
  };
  const resultOf = (outcome: ToolResult) => callOf(call("c1", "WebSearch", { query: "x" }, outcome)).result;
  const commandRow = (outcome: ToolResult, output: readonly string[]) => {
    const { content, result: row } = callOf({ ...command("c1", "ls", output), result: outcome });
    assert.ok(content.kind === "command", "the call is a command");
    return { content, result: row };
  };

  it("is a line saying there was no output for a result with neither text nor an image", () => {
    assert.deepEqual(callResultLines(resultOf(result(""))), ["(No output)"]);
  });

  it("is no line for a result that holds only an image, which is drawn under the call", () => {
    assert.deepEqual(callResultLines(resultOf(result("", { images: [picture] }))), []);
  });

  it("is the text's lines for a result with text, whether or not it holds an image", () => {
    assert.deepEqual(callResultLines(resultOf(result("a\nb"))), ["a", "b"]);
    assert.deepEqual(callResultLines(resultOf(result("a\nb", { images: [picture] }))), ["a", "b"]);
  });

  it("is a line saying there was no output for a command that printed nothing and returned no image", () => {
    const { content, result: outcome } = commandRow(result(""), []);
    assert.deepEqual(commandOutputLines(content, outcome, false), ["(No output)"]);
  });

  it("is no line for a command that printed nothing and returned only an image", () => {
    const { content, result: outcome } = commandRow(result("", { images: [picture] }), []);
    assert.deepEqual(commandOutputLines(content, outcome, false), []);
    assert.deepEqual(commandOutputLines(content, outcome, true), []);
  });

  it("is a command's first lines, and all of them once opened", () => {
    const lines = ["1", "2", "3", "4", "5", "6"];
    const { content, result: outcome } = commandRow(result(lines.join("\n"), { images: [picture] }), lines);
    assert.deepEqual(commandOutputLines(content, outcome, false), lines.slice(0, 4));
    assert.deepEqual(commandOutputLines(content, outcome, true), lines);
  });
});

describe("which rows are open", () => {
  it("is each row's own default until the person opens or closes it", () => {
    const disclosure = new Disclosure();
    assert.equal(disclosure.isOpen({ id: "w", defaultOpen: false }), false);
    assert.equal(disclosure.isOpen({ id: "g", defaultOpen: true }), true);
  });

  it("flips a row on each toggle", () => {
    const row = { id: "w", defaultOpen: false };
    const opened = new Disclosure().toggled(row);
    assert.equal(opened.isOpen(row), true);
    assert.equal(opened.toggled(row).isOpen(row), false);
    assert.equal(opened.isOpen(row), true, "a toggle changes the choices it was asked of");
  });

  it("stays as the person left it across a redraw that adds lines, by the row's id", () => {
    const model = new ConversationRows();
    const before = [turnOf([person("p1", "go"), call("c1", "Bash"), say("a1", "ok")])];
    const fold = worked(model.of(before)[0] ?? { id: "", rows: [] });
    const disclosure = new Disclosure().toggled(fold);
    const after = [...before, turnOf([person("p2", "more"), say("a2", "sure")], { finished: false })];
    const [firstTurn] = model.of(after);
    const sameFold = worked(firstTurn ?? { id: "", rows: [] });
    assert.equal(disclosure.isOpen(sameFold), true);
  });

  it("keeps what the person chose for a tool group when its turn finishes and the group moves into the fold", () => {
    const model = new ConversationRows();
    const running = turnOf([person("p1", "go"), call("c1", "Bash")], { finished: false });
    const group = groupIn(rowsOfTurn(running).rows);
    const disclosure = new Disclosure().toggled(group);
    assert.equal(disclosure.isOpen(group), false);
    const finished = turnOf([person("p1", "go"), call("c1", "Bash"), say("a1", "ok")]);
    const [turnRows] = model.of([finished]);
    const moved = groupIn(worked(turnRows ?? { id: "", rows: [] }).rows);
    assert.equal(moved.id, group.id);
    assert.equal(disclosure.isOpen(moved), false);
  });
});

describe("a sub-agent the turn started", () => {
  const agentView = (over: Partial<Extract<ToolView, { kind: "agent" }>> = {}): ToolView => ({
    kind: "agent",
    agentType: "reviewer",
    task: "Review chat per pane",
    background: false,
    agentId: null,
    state: "running",
    toolUses: null,
    durationMs: null,
    summary: null,
    ...over,
  });
  const subAgent = (id: string, over: Partial<Extract<ToolView, { kind: "agent" }>> = {}): ToolCallItem =>
    call(id, "Agent", { description: "Review chat per pane" }, null, agentView(over));

  it("is a row of its own between the groups of the calls around it, with its call id, type, task and state", () => {
    const { rows } = rowsOfTurn(
      turnOf([person("p", "go"), call("c1", "Read"), subAgent("s1"), call("c2", "Grep")], { finished: false }),
    );
    assert.deepEqual(kinds(rows), ["person", "tool-group", "sub-agent", "tool-group"]);
    const row = rows[2];
    assert.deepEqual(row, {
      kind: "sub-agent",
      id: "s1",
      callId: "call-s1",
      agentType: "reviewer",
      task: "Review chat per pane",
      background: false,
      state: "running",
      toolUses: null,
      durationMs: null,
      summary: null,
    });
  });

  it("stays in sight after its turn ends, after the fold of the other work and before the last text", () => {
    const { rows } = rowsOfTurn(
      turnOf([
        person("p", "go"),
        call("c1", "Read"),
        subAgent("s1", { state: "done", toolUses: 2, durationMs: 42_000, summary: "No failure." }),
        say("t", "Done."),
      ]),
    );
    assert.deepEqual(kinds(rows), ["person", "worked", "sub-agent", "agent-text"]);
  });

  it("is drawn anew when the sub-agent ends though its call's result did not change", () => {
    const model = new ConversationRows();
    const [before] = model.of([turnOf([person("p", "go"), subAgent("s1", { background: true })], { finished: false })]);
    const [afterwards] = model.of([
      turnOf([person("p", "go"), subAgent("s1", { background: true, state: "done", toolUses: 1 })], {
        finished: false,
      }),
    ]);
    assert.notEqual(afterwards, before);
    assert.equal(afterwards?.rows[1]?.kind === "sub-agent" ? afterwards.rows[1].state : undefined, "done");
  });
});

describe("a request the agent made of the person", () => {
  const questions = (state: "waiting" | "answered" | "declined", answers: readonly (string | null)[]): ToolView => ({
    kind: "questions",
    state,
    questions: [
      { header: "Tests", question: "Which suites should run?", answer: answers[0] ?? null },
      { header: "Branch", question: "Where should I commit?", answer: answers[1] ?? null },
    ],
  });
  const ask = (id: string, view: ToolView, outcome: ToolResult | null): ToolCallItem =>
    call(id, "AskUserQuestion", { questions: [{ question: "Which suites should run?" }] }, outcome, view);
  const requestIn = (rows: readonly ChatRow[]): Extract<ChatRow, { kind: "request" }> => {
    const row = rows.find(
      (candidate): candidate is Extract<ChatRow, { kind: "request" }> => candidate.kind === "request",
    );
    assert.ok(row !== undefined, "there is a request row");
    return row;
  };

  it("names the questions in one line while they wait, and never shows the call's input", () => {
    const { rows } = rowsOfTurn(
      turnOf([person("p1", "ask"), ask("q1", questions("waiting", []), null)], { finished: false }),
    );
    assert.deepEqual(kinds(rows), ["person", "request"]);
    assert.deepEqual(requestIn(rows), {
      kind: "request",
      id: "q1",
      request: "questions",
      title: "Asking 2 questions",
      detail: "Tests · Branch",
      state: "waiting",
      answers: [],
    });
  });

  it("says one question in the singular", () => {
    const view: ToolView = {
      kind: "questions",
      state: "waiting",
      questions: [{ header: "Color", question: "Which color?", answer: null }],
    };
    assert.equal(
      requestIn(rowsOfTurn(turnOf([person("p1", "ask"), ask("q1", view, null)], { finished: false })).rows).title,
      "Asking 1 question",
    );
  });

  it("shows each question with its answers once answered, and stays in sight after the fold", () => {
    const answered = ask("q1", questions("answered", ["Unit, End-to-end", "Stay on main"]), result("answered"));
    const { rows } = rowsOfTurn(turnOf([person("p1", "ask"), call("r1", "Read"), answered, say("a1", "Thanks.")]));
    assert.deepEqual(kinds(rows), ["person", "worked", "request", "agent-text"]);
    assert.deepEqual(requestIn(rows), {
      kind: "request",
      id: "q1",
      request: "questions",
      title: "Asked 2 questions",
      detail: undefined,
      state: "answered",
      answers: [
        { label: "Tests", answer: "Unit, End-to-end" },
        { label: "Branch", answer: "Stay on main" },
      ],
    });
  });

  it("says Skipped for a question the person skipped", () => {
    const row = requestIn(
      rowsOfTurn(turnOf([person("p1", "ask"), ask("q1", questions("answered", ["Unit", null]), result("answered"))]))
        .rows,
    );
    assert.deepEqual(row.answers, [
      { label: "Tests", answer: "Unit" },
      { label: "Branch", answer: "Skipped" },
    ]);
  });

  it("names a question by its text when it has no header", () => {
    const view: ToolView = {
      kind: "questions",
      state: "answered",
      questions: [{ header: "", question: "Which color?", answer: "teal" }],
    };
    assert.deepEqual(requestIn(rowsOfTurn(turnOf([person("p1", "ask"), ask("q1", view, result("ok"))])).rows).answers, [
      { label: "Which color?", answer: "teal" },
    ]);
  });

  it("says the questions were declined when the person dismissed them", () => {
    const row = requestIn(
      rowsOfTurn(
        turnOf([person("p1", "ask"), ask("q1", questions("declined", []), result("declined", { isError: true }))]),
      ).rows,
    );
    assert.deepEqual(
      { title: row.title, detail: row.detail, state: row.state, answers: row.answers },
      { title: "Asked 2 questions", detail: "Declined", state: "declined", answers: [] },
    );
  });

  it("shows a plan by its title, waiting, approved or rejected", () => {
    const plan = (state: "waiting" | "approved" | "rejected"): Extract<ChatRow, { kind: "request" }> =>
      requestIn(
        rowsOfTurn(
          turnOf(
            [
              person("p1", "plan"),
              call("x1", "ExitPlanMode", { plan: "## Rename the parser" }, state === "waiting" ? null : result("ok"), {
                kind: "plan",
                title: "Rename the parser",
                state,
              }),
            ],
            { finished: state === "waiting" ? false : true },
          ),
        ).rows,
      );
    assert.deepEqual(
      [plan("waiting").title, plan("approved").title, plan("rejected").title],
      ["Plan waiting for approval", "Plan approved", "Plan rejected"],
    );
    assert.deepEqual(
      { request: plan("approved").request, detail: plan("approved").detail, state: plan("rejected").state },
      { request: "plan", detail: "Rename the parser", state: "rejected" },
    );
  });

  it("shows a denied call as the tool and its command, not as a failed tool", () => {
    const denied = call("b1", "Bash", { command: "rm -rf /work/build-probe" }, result("denied", { isError: true }), {
      kind: "denied",
      tool: "Bash",
      subject: "rm -rf /work/build-probe",
    });
    const { rows } = rowsOfTurn(turnOf([person("p1", "remove"), denied, say("a1", "Stopped.")]));
    assert.deepEqual(kinds(rows), ["person", "request", "agent-text"]);
    assert.deepEqual(requestIn(rows), {
      kind: "request",
      id: "b1",
      request: "permission",
      title: "Denied",
      detail: "Bash · rm -rf /work/build-probe",
      state: "denied",
      answers: [],
    });
  });

  it("names a denied call by its tool alone when it has no command or file", () => {
    const denied = call("w1", "WebFetch", {}, result("denied", { isError: true }), {
      kind: "denied",
      tool: "WebFetch",
      subject: "",
    });
    assert.equal(requestIn(rowsOfTurn(turnOf([person("p1", "fetch"), denied])).rows).detail, "WebFetch");
  });

  it("is drawn anew when the questions are answered", () => {
    const rows = new ConversationRows();
    const waiting = rows.of([
      turnOf([person("p1", "ask"), ask("q1", questions("waiting", []), null)], { finished: false }),
    ]);
    const answered = rows.of([
      turnOf([person("p1", "ask"), ask("q1", questions("answered", ["Unit", "Stay on main"]), result("answered"))], {
        finished: false,
      }),
    ]);
    assert.notEqual(answered[0], waiting[0]);
    assert.equal(requestIn(answered[0]?.rows ?? []).state, "answered");
  });
});

describe("how the tool calls show, as chosen in Settings > Look", () => {
  const work = (over: Partial<Turn> = {}): Turn =>
    turnOf([person("p1", "go"), call("c1", "Read"), command("c2", "ls", ["a"]), say("a1", "done")], over);
  const rowsAs = (turn: Turn, shown: "automatic" | "open" | "closed"): TurnRows => {
    const [only] = new ConversationRows().of([turn], shown);
    assert.ok(only !== undefined);
    return only;
  };

  it("keeps a working turn's groups open and folds a finished turn's work, when automatic", () => {
    assert.equal(groupIn(rowsAs(work({ finished: false }), "automatic").rows).defaultOpen, true);
    assert.deepEqual(kinds(rowsAs(work(), "automatic").rows), ["person", "worked", "agent-text"]);
  });

  it("keeps a finished turn's groups open and in sight, when open", () => {
    const rows = rowsAs(work(), "open").rows;
    assert.deepEqual(kinds(rows), ["person", "tool-group", "agent-text"]);
    assert.equal(groupIn(rows).defaultOpen, true);
  });

  it("shows every group as one closed line, even while the agent works, when closed", () => {
    assert.equal(groupIn(rowsAs(work({ finished: false }), "closed").rows).defaultOpen, false);
    assert.equal(groupIn(worked(rowsAs(work(), "closed")).rows).defaultOpen, false);
  });

  it("draws the rows again when the choice changes, for the same turns", () => {
    const model = new ConversationRows();
    const turns = [work()];
    const automatic = model.of(turns);
    assert.equal(model.of(turns, "automatic"), automatic);
    const open = model.of(turns, "open");
    assert.notEqual(open, automatic);
    assert.deepEqual(kinds(open[0]?.rows ?? []), ["person", "tool-group", "agent-text"]);
  });
});
