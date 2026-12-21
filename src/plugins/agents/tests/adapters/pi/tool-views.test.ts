import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PiConversation } from "../../../src/adapters/pi/transcript.ts";
import type { FollowLine } from "../../../src/follow/records.ts";
import type { DiffLine, ElidedPart, TextPart, ToolView, Turn } from "../../../src/port/conversation.ts";

// What each of Pi's tool calls looks like as a view, read through the adapter from session lines. The write, read, edit
// and bash results follow fixtures/edit.jsonl and fixtures/bash-resumed.jsonl, which Pi 0.73.1 wrote; the others are
// written by hand in the shape Pi's tools document. The diff of the two-hunk edit is what Pi's own `generateDiffString`
// printed for a twenty-line file with a change near each end.

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

function linesOf(records: readonly object[]): FollowLine[] {
  const lines: FollowLine[] = [];
  let start = 0;
  for (const record of records) {
    const text = JSON.stringify(record);
    const end = start + Buffer.byteLength(text) + 1;
    lines.push({ start, end, text });
    start = end;
  }
  return lines;
}

const at = "2026-12-19T02:00:00.000Z";
type Call = { name: string; input: unknown };
type Outcome = { content?: unknown; isError?: boolean; details?: unknown };

const calls = (turns: readonly Turn[]) =>
  turns.flatMap((turn) => turn.items.flatMap((item) => (item.kind === "tool-call" ? [item] : [])));

/** The view the adapter gives one call, with its result line when `outcome` is given. */
function viewOf(call: Call, outcome?: Outcome): ToolView | undefined {
  const records: object[] = [
    {
      type: "message",
      id: "u1",
      parentId: null,
      timestamp: at,
      message: { role: "user", content: [{ type: "text", text: "go" }] },
    },
    {
      type: "message",
      id: "a1",
      parentId: "u1",
      timestamp: at,
      message: {
        role: "assistant",
        content: [{ type: "toolCall", id: "c1", name: call.name, arguments: call.input }],
        stopReason: "toolUse",
      },
    },
  ];
  if (outcome !== undefined) {
    const message = {
      role: "toolResult",
      toolCallId: "c1",
      toolName: call.name,
      content: outcome.content ?? [{ type: "text", text: "ok" }],
      isError: outcome.isError ?? false,
      ...(outcome.details === undefined ? {} : { details: outcome.details }),
    };
    records.push({ type: "message", id: "r1", parentId: "a1", timestamp: at, message });
  }
  const source = new PiConversation();
  source.reset(linesOf(records));
  return calls(source.turns())[0]?.view;
}

/** The view of the first call of a tool in a fixture, or of the nth when `nth` is given. */
function fixtureView(name: string, tool: string, nth = 0): ToolView | undefined {
  const source = new PiConversation();
  const text = readFileSync(join(FIXTURES, name), "utf8");
  const lines: FollowLine[] = [];
  let start = 0;
  for (const part of text.split("\n").slice(0, -1)) {
    const end = start + Buffer.byteLength(part) + 1;
    lines.push({ start, end, text: part });
    start = end;
  }
  source.reset(lines);
  return calls(source.turns()).filter((item) => item.name === tool)[nth]?.view;
}

const text = (value: string): TextPart => ({ kind: "text", text: value });
const context = (value: string): DiffLine => ({ op: "context", text: text(value) });
const added = (value: string): DiffLine => ({ op: "add", text: text(value) });
const removed = (value: string): DiffLine => ({ op: "remove", text: text(value) });
const elided = (bytes: number): ElidedPart => ({ kind: "elided", line: 10, start: 20, end: 20 + bytes, bytes });
const helperElided = (bytes: number) => ({ elided: { line: 10, start: 20, end: 20 + bytes, bytes } });
const body = (value: string) => [{ type: "text", text: value }];
const OTHER: ToolView = { kind: "other" };

describe("a bash call", () => {
  it("is its command and the lines it printed, with no exit status when Pi gives none", () => {
    assert.deepEqual(fixtureView("bash-resumed.jsonl", "bash", 0), {
      kind: "command",
      command: text("echo fake-tool-ok"),
      output: [text("fake-tool-ok")],
      exitCode: null,
    } satisfies ToolView);
  });

  it("is the command, the lines it printed and the exit code Pi appended when it failed", () => {
    assert.deepEqual(fixtureView("bash-resumed.jsonl", "bash", 1), {
      kind: "command",
      command: text("echo partial-output; exit 3"),
      output: [text("partial-output")],
      exitCode: 3,
    } satisfies ToolView);
  });

  it("is the command of the edit turn with the numbered file and the listing it printed", () => {
    const view = fixtureView("edit.jsonl", "bash");
    assert.equal(view?.kind, "command");
    if (view?.kind === "command") {
      assert.deepEqual(view.command, text("cat -n /work/notes.txt && ls -la /work"));
      assert.deepEqual(view.output.slice(0, 5), [
        text("     1\t# Notes"),
        text("     2\tcount = [4]"),
        text('     3\tname = "alpha"'),
        text("     4\tdone = false"),
        text("total 4"),
      ]);
      assert.equal(view.exitCode, null);
    }
  });

  it("while it runs is its command with no output and no exit code", () => {
    assert.deepEqual(viewOf({ name: "bash", input: { command: "sleep 600" } }), {
      kind: "command",
      command: text("sleep 600"),
      output: [],
      exitCode: null,
    } satisfies ToolView);
  });

  it("keeps an empty line in the middle of the output and drops the line break that ends it", () => {
    assert.deepEqual(viewOf({ name: "bash", input: { command: "x" } }, { content: body("one\n\ntwo\n") }), {
      kind: "command",
      command: text("x"),
      output: [text("one"), text(""), text("two")],
      exitCode: null,
    } satisfies ToolView);
  });

  it("takes the exit code of a failure that printed nothing", () => {
    assert.deepEqual(
      viewOf(
        { name: "bash", input: { command: "false" } },
        { content: body("Command exited with code 1"), isError: true },
      ),
      { kind: "command", command: text("false"), output: [], exitCode: 1 } satisfies ToolView,
    );
  });

  it("takes the exit code of a failure whose output is Pi's note that there was none", () => {
    assert.deepEqual(
      viewOf(
        { name: "bash", input: { command: "false" } },
        { content: body("(no output)\n\nCommand exited with code 127"), isError: true },
      ),
      { kind: "command", command: text("false"), output: [text("(no output)")], exitCode: 127 } satisfies ToolView,
    );
  });

  it("has no exit code for a call that timed out or was aborted, and keeps Pi's note in the output", () => {
    assert.deepEqual(
      viewOf(
        { name: "bash", input: { command: "sleep 9" } },
        { content: body("partial\n\nCommand timed out after 5 seconds"), isError: true },
      ),
      {
        kind: "command",
        command: text("sleep 9"),
        output: [text("partial"), text(""), text("Command timed out after 5 seconds")],
        exitCode: null,
      } satisfies ToolView,
    );
  });

  it("does not take a line that says an exit code for one when the call did not fail", () => {
    assert.deepEqual(
      viewOf({ name: "bash", input: { command: "echo" } }, { content: body("Command exited with code 3") }),
      {
        kind: "command",
        command: text("echo"),
        output: [text("Command exited with code 3")],
        exitCode: null,
      } satisfies ToolView,
    );
  });

  it("does not take the words of a failure's output for the exit code when they are not its last line", () => {
    const content = body("Command exited with code 4\nmore output\n\nCommand exited with code 9");
    const view = viewOf({ name: "bash", input: { command: "x" } }, { content, isError: true });
    assert.equal(view?.kind === "command" ? view.exitCode : undefined, 9);
    assert.equal(view?.kind === "command" ? view.output.length : undefined, 2);
  });

  it("carries a command and an output the helper left out as the parts they are", () => {
    assert.deepEqual(
      viewOf(
        { name: "bash", input: { command: helperElided(70000) } },
        { content: [{ type: "text", text: helperElided(80000) }] },
      ),
      {
        kind: "command",
        command: elided(70000),
        output: [elided(80000)],
        exitCode: null,
      } satisfies ToolView,
    );
  });
});

describe("a read call", () => {
  it("is the path it read; Pi counts no lines", () => {
    assert.deepEqual(fixtureView("edit.jsonl", "read"), {
      kind: "read",
      path: "/work/notes.txt",
      detail: null,
    } satisfies ToolView);
  });
});

describe("a write call", () => {
  it("is a new file shown as the lines Pi was asked to put in it, numbered from 1", () => {
    assert.deepEqual(fixtureView("edit.jsonl", "write"), {
      kind: "edit",
      path: "/work/notes.txt",
      change: "create",
      hunks: [
        {
          oldStart: null,
          newStart: 1,
          lines: [added("# Notes"), added("count = [3]"), added('name = "alpha"'), added("done = false")],
        },
      ],
      added: 4,
      removed: 0,
      omitted: 0,
    } satisfies ToolView);
  });

  it("shows the first ten lines of a longer file and counts the rest as omitted", () => {
    const content = Array.from({ length: 12 }, (_, index) => `line ${index + 1}`).join("\n");
    const view = viewOf({ name: "write", input: { path: "/a.txt", content } });
    assert.equal(view?.kind, "edit");
    if (view?.kind === "edit") {
      assert.equal(view.hunks[0]?.lines.length, 10);
      assert.deepEqual(view.hunks[0]?.lines.at(-1), added("line 10"));
      assert.deepEqual([view.added, view.removed, view.omitted], [12, 0, 2]);
    }
  });

  it("shows a file with no line break at its end by all its lines, and an empty file by none", () => {
    assert.deepEqual(viewOf({ name: "write", input: { path: "/a", content: "one\ntwo" } }), {
      kind: "edit",
      path: "/a",
      change: "create",
      hunks: [{ oldStart: null, newStart: 1, lines: [added("one"), added("two")] }],
      added: 2,
      removed: 0,
      omitted: 0,
    } satisfies ToolView);
    assert.deepEqual(viewOf({ name: "write", input: { path: "/a", content: "" } }), {
      kind: "edit",
      path: "/a",
      change: "create",
      hunks: [],
      added: 0,
      removed: 0,
      omitted: 0,
    } satisfies ToolView);
  });

  it("shows content the helper left out as one added line that stands for it", () => {
    assert.deepEqual(viewOf({ name: "write", input: { path: "/a", content: helperElided(90000) } }), {
      kind: "edit",
      path: "/a",
      change: "create",
      hunks: [{ oldStart: null, newStart: 1, lines: [{ op: "add", text: elided(90000) }] }],
      added: 1,
      removed: 0,
      omitted: 0,
    } satisfies ToolView);
  });
});

describe("an edit call", () => {
  const TWO_HUNKS =
    "  1 L1\n- 2 L2\n+ 2 X2a\n+ 3 X2b\n  3 L3\n  4 L4\n  5 L5\n  6 L6\n    ...\n 14 L14\n 15 L15\n 16 L16\n 17 L17\n-18 L18\n+19 Y18\n 19 L19\n 20 L20";
  const input = { path: "/work/app.ts", edits: [{ oldText: "count = [3]\nname", newText: "count = [4]\nname" }] };
  const fromInput = {
    kind: "edit",
    path: "/work/app.ts",
    change: "update",
    hunks: [
      {
        oldStart: null,
        newStart: null,
        lines: [removed("count = [3]"), removed("name"), added("count = [4]"), added("name")],
      },
    ],
    added: 2,
    removed: 2,
    omitted: 0,
  } satisfies ToolView;

  it("is the diff Pi recorded, with its line numbers and the lines it added and removed", () => {
    assert.deepEqual(fixtureView("edit.jsonl", "edit"), {
      kind: "edit",
      path: "/work/notes.txt",
      change: "update",
      hunks: [
        {
          oldStart: 1,
          newStart: 1,
          lines: [
            context("# Notes"),
            removed("count = [3]"),
            added("count = [4]"),
            context('name = "alpha"'),
            context("done = false"),
          ],
        },
      ],
      added: 1,
      removed: 1,
      omitted: 0,
    } satisfies ToolView);
  });

  it("splits Pi's diff where it leaves lines out, and numbers the second hunk in the file after the first change", () => {
    assert.deepEqual(
      viewOf(
        { name: "edit", input: { path: "/a.ts", edits: [] } },
        { details: { diff: TWO_HUNKS, firstChangedLine: 2 } },
      ),
      {
        kind: "edit",
        path: "/a.ts",
        change: "update",
        hunks: [
          {
            oldStart: 1,
            newStart: 1,
            lines: [
              context("L1"),
              removed("L2"),
              added("X2a"),
              added("X2b"),
              context("L3"),
              context("L4"),
              context("L5"),
              context("L6"),
            ],
          },
          {
            oldStart: 14,
            newStart: 15,
            lines: [
              context("L14"),
              context("L15"),
              context("L16"),
              context("L17"),
              removed("L18"),
              added("Y18"),
              context("L19"),
              context("L20"),
            ],
          },
        ],
        added: 3,
        removed: 2,
        omitted: 0,
      } satisfies ToolView,
    );
  });

  it("numbers a hunk that starts with an added line by the new file, and gives its old number beside it", () => {
    const view = viewOf(
      { name: "edit", input },
      { details: { diff: "+1 first\n 1 a\n    ...\n 9 z\n+10 last\n 10 end" } },
    );
    assert.equal(view?.kind === "edit" ? view.hunks[0]?.oldStart : undefined, 1);
    assert.equal(view?.kind === "edit" ? view.hunks[0]?.newStart : undefined, 1);
    assert.equal(view?.kind === "edit" ? view.hunks[1]?.oldStart : undefined, 9);
    assert.equal(view?.kind === "edit" ? view.hunks[1]?.newStart : undefined, 10);
  });

  it("while it runs is its old and new text, removed then added, with no line numbers", () => {
    assert.deepEqual(viewOf({ name: "edit", input }), fromInput);
  });

  it("is each replacement of a call that makes several as a hunk of its own", () => {
    const view = viewOf({
      name: "edit",
      input: {
        path: "/a",
        edits: [
          { oldText: "a", newText: "b" },
          { oldText: "c", newText: "d\ne" },
        ],
      },
    });
    assert.deepEqual(view, {
      kind: "edit",
      path: "/a",
      change: "update",
      hunks: [
        { oldStart: null, newStart: null, lines: [removed("a"), added("b")] },
        { oldStart: null, newStart: null, lines: [removed("c"), added("d"), added("e")] },
      ],
      added: 3,
      removed: 2,
      omitted: 0,
    } satisfies ToolView);
  });

  it("reads the old and new text a call carries beside no list of edits", () => {
    assert.deepEqual(
      viewOf({
        name: "edit",
        input: { path: "/work/app.ts", oldText: "count = [3]\nname", newText: "count = [4]\nname" },
      }),
      fromInput,
    );
  });

  it("carries old and new text the helper left out as the parts they are", () => {
    const view = viewOf({
      name: "edit",
      input: { path: "/a", edits: [{ oldText: helperElided(70000), newText: "x" }] },
    });
    assert.deepEqual(view?.kind === "edit" ? view.hunks[0]?.lines : undefined, [
      { op: "remove", text: elided(70000) },
      added("x"),
    ]);
  });

  const unreadable: [string, unknown][] = [
    ["a diff that is not text", { diff: 5 }],
    ["a diff the helper left out", { diff: helperElided(70000) }],
    ["an empty diff", { diff: "" }],
    ["a diff line with no mark", { diff: "plain" }],
    ["a diff line with no line number", { diff: "+ text" }],
    ["a diff with one bad line after good ones", { diff: " 1 a\n-2 b\nbad" }],
    ["details that are not an object", "Error: not found"],
    ["details with no diff", { firstChangedLine: 2 }],
  ];
  for (const [shape, details] of unreadable) {
    it(`reads the change from the input when its result holds ${shape}`, () => {
      assert.deepEqual(viewOf({ name: "edit", input }, { details }), fromInput);
    });
  }

  it("is the diff alone when the input's edits are unreadable but the diff is whole", () => {
    const view = viewOf(
      { name: "edit", input: { path: "/a", edits: "not a list" } },
      { details: { diff: "-1 a\n+1 b" } },
    );
    assert.deepEqual(view?.kind === "edit" ? [view.added, view.removed] : undefined, [1, 1]);
  });

  const broken: [string, unknown][] = [
    ["no path", { edits: [{ oldText: "a", newText: "b" }] }],
    ["an empty path", { path: "", edits: [{ oldText: "a", newText: "b" }] }],
    ["no edits", { path: "/a" }],
    ["edits that are not a list", { path: "/a", edits: "a to b" }],
    ["an edit with no new text", { path: "/a", edits: [{ oldText: "a" }] }],
    ["an edit that is not an object", { path: "/a", edits: [7] }],
    [
      "one good edit and one bad",
      {
        path: "/a",
        edits: [
          { oldText: "a", newText: "b" },
          { oldText: 1, newText: 2 },
        ],
      },
    ],
  ];
  for (const [shape, bad] of broken) {
    it(`is other when its input has ${shape}, and no diff came`, () => {
      assert.deepEqual(viewOf({ name: "edit", input: bad }), OTHER);
    });
  }
});

describe("a search call", () => {
  it("is the pattern it searched for; Pi reports no count", () => {
    assert.deepEqual(
      viewOf({ name: "grep", input: { pattern: "TODO", path: "src" } }, { content: body("src/a.ts:3: TODO") }),
      { kind: "search", pattern: "TODO", detail: null } satisfies ToolView,
    );
  });
});

describe("a tool the adapter has no view for, and a call that lacks what its view needs", () => {
  for (const name of ["find", "ls", "subagent", "mcp__x__y"]) {
    it(`is other for ${name}, with or without a result`, () => {
      assert.deepEqual(viewOf({ name, input: { path: "/a" } }), OTHER);
      assert.deepEqual(viewOf({ name, input: { path: "/a" } }, { content: body("out") }), OTHER);
    });
  }

  const inputs: [string, unknown][] = [
    ["no input at all", undefined],
    ["an empty input", {}],
    ["an input that is a string", "echo hi"],
    ["an input that is a list", ["a"]],
    ["fields of the wrong type", { command: 7, path: 7, pattern: 7, content: 7, edits: 7 }],
    ["fields that are empty", { command: "", path: "", pattern: "" }],
  ];
  for (const tool of ["bash", "read", "edit", "write", "grep"]) {
    for (const [shape, input] of inputs) {
      it(`is other for ${tool} with ${shape}, never a throw`, () => {
        assert.deepEqual(viewOf({ name: tool, input }), OTHER);
        assert.deepEqual(
          viewOf({ name: tool, input }, { content: body("x"), isError: true, details: { diff: "+1 a" } }),
          OTHER,
        );
      });
    }
  }
});
