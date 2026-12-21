import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ClaudeCodeConversation } from "../../../src/adapters/claude-code/transcript.ts";
import { recordOf } from "../../../src/adapters/claude-code/tool-views.ts";
import type { FollowLine } from "../../../src/follow/follow.ts";
import type { DiffLine, ElidedPart, TextPart, ToolView } from "../../../src/port/conversation.ts";

// What each of Claude Code's tool calls looks like as a view, read through the adapter from transcript lines. The Edit
// and Write results follow fixtures/harness-edit.jsonl, which Claude Code 2.1.351 wrote; the Bash result follows
// fixtures/harness-turn.jsonl. The Read, Grep, Glob, MultiEdit and Write-over-a-file results are written by hand in the
// shape older transcripts hold, and every field of theirs that the adapter cannot read falls back to the input.

const at = "2026-12-18T10:00:00.000Z";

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

type Call = { name: string; input: Record<string, unknown> };
type Outcome = { content?: unknown; isError?: boolean; toolUseResult?: unknown };

/** The view the adapter gives one call, with its result line when `outcome` is given. */
function viewOf(call: Call, outcome?: Outcome): ToolView | undefined {
  const records: object[] = [
    {
      type: "user",
      uuid: "u1",
      parentUuid: null,
      isSidechain: false,
      timestamp: at,
      message: { role: "user", content: "go" },
    },
    {
      type: "assistant",
      uuid: "a1",
      parentUuid: "u1",
      isSidechain: false,
      timestamp: at,
      message: {
        id: "m1",
        role: "assistant",
        content: [{ type: "tool_use", id: "toolu_1", name: call.name, input: call.input }],
        stop_reason: "tool_use",
      },
    },
  ];
  if (outcome !== undefined) {
    const content = [
      {
        type: "tool_result",
        tool_use_id: "toolu_1",
        content: outcome.content ?? "ok",
        is_error: outcome.isError ?? false,
      },
    ];
    const detail = outcome.toolUseResult === undefined ? {} : { toolUseResult: outcome.toolUseResult };
    records.push({
      type: "user",
      uuid: "r1",
      parentUuid: "a1",
      isSidechain: false,
      timestamp: at,
      message: { role: "user", content },
      ...detail,
    });
  }
  const source = new ClaudeCodeConversation();
  source.reset(linesOf(records));
  for (const turn of source.turns()) for (const item of turn.items) if (item.kind === "tool-call") return item.view;
  return undefined;
}

const text = (value: string): TextPart => ({ kind: "text", text: value });
const context = (value: string): DiffLine => ({ op: "context", text: text(value) });
const added = (value: string): DiffLine => ({ op: "add", text: text(value) });
const removed = (value: string): DiffLine => ({ op: "remove", text: text(value) });
const elided = (bytes: number): ElidedPart => ({ kind: "elided", line: 10, start: 20, end: 20 + bytes, bytes });
const helperElided = (bytes: number) => ({ elided: { line: 10, start: 20, end: 20 + bytes, bytes } });

describe("an Edit", () => {
  const input = { file_path: "/work/app.ts", old_string: "count = [3]\nname", new_string: "count = [4]\nname" };

  it("is the patch Claude Code recorded, with its line numbers and the lines it added and removed", () => {
    const toolUseResult = {
      filePath: "/work/app.ts",
      oldString: input.old_string,
      newString: input.new_string,
      originalFile: "",
      structuredPatch: [
        { oldStart: 3, oldLines: 2, newStart: 3, newLines: 2, lines: [" a", "-count = [3]", "+count = [4]"] },
        {
          oldStart: 40,
          oldLines: 1,
          newStart: 40,
          newLines: 2,
          lines: ["-end", "+end", "+more", "\\ No newline at end of file"],
        },
      ],
      userModified: false,
      replaceAll: false,
    };
    assert.deepEqual(viewOf({ name: "Edit", input }, { toolUseResult }), {
      kind: "edit",
      path: "/work/app.ts",
      change: "update",
      hunks: [
        { oldStart: 3, newStart: 3, lines: [context("a"), removed("count = [3]"), added("count = [4]")] },
        { oldStart: 40, newStart: 40, lines: [removed("end"), added("end"), added("more")] },
      ],
      added: 3,
      removed: 2,
      omitted: 0,
    } satisfies ToolView);
  });

  it("while it runs is its old and new strings, removed then added, with no line numbers", () => {
    assert.deepEqual(viewOf({ name: "Edit", input }), {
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
    } satisfies ToolView);
  });

  const fallback = {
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
  const wrongShapes: [string, unknown][] = [
    ["a patch hunk with no lines", { structuredPatch: [{ oldStart: 1, newStart: 1 }] }],
    ["a patch line number written as a string", { structuredPatch: [{ oldStart: "1", newStart: 1, lines: [" a"] }] }],
    ["a patch line that is a number", { structuredPatch: [{ oldStart: 1, newStart: 1, lines: [7] }] }],
    ["a patch line with no diff mark", { structuredPatch: [{ oldStart: 1, newStart: 1, lines: ["plain"] }] }],
    ["a patch that is not a list", { structuredPatch: { oldStart: 1 } }],
    ["a result that is an error's text", "Error: File has not been read yet."],
  ];
  for (const [shape, toolUseResult] of wrongShapes) {
    it(`with ${shape} in its result falls back to its input, without throwing`, () => {
      assert.deepEqual(viewOf({ name: "Edit", input }, { toolUseResult }), fallback);
    });
  }

  it("keeps a string the helper left out as a part left out, on its own line", () => {
    const view = viewOf({
      name: "Edit",
      input: { file_path: "/work/app.ts", old_string: helperElided(70_000), new_string: "x" },
    });
    assert.deepEqual(view, {
      kind: "edit",
      path: "/work/app.ts",
      change: "update",
      hunks: [{ oldStart: null, newStart: null, lines: [{ op: "remove", text: elided(70_000) }, added("x")] }],
      added: 1,
      removed: 1,
      omitted: 0,
    } satisfies ToolView);
  });

  it("with no file path is another tool", () => {
    assert.deepEqual(viewOf({ name: "Edit", input: { old_string: "a", new_string: "b" } }), { kind: "other" });
  });
});

describe("a MultiEdit", () => {
  it("is one hunk per edit, from its input", () => {
    const input = {
      file_path: "/work/app.ts",
      edits: [
        { old_string: "one", new_string: "uno" },
        { old_string: "two", new_string: "dos" },
      ],
    };
    assert.deepEqual(viewOf({ name: "MultiEdit", input }, { toolUseResult: "Applied 2 edits" }), {
      kind: "edit",
      path: "/work/app.ts",
      change: "update",
      hunks: [
        { oldStart: null, newStart: null, lines: [removed("one"), added("uno")] },
        { oldStart: null, newStart: null, lines: [removed("two"), added("dos")] },
      ],
      added: 2,
      removed: 2,
      omitted: 0,
    } satisfies ToolView);
  });
});

describe("a Write", () => {
  it("of three lines that makes a file is an edit of three added lines from line 1", () => {
    const content = "one\ntwo\nthree\n";
    const toolUseResult = {
      type: "create",
      filePath: "/work/new.txt",
      content,
      structuredPatch: [],
      originalFile: null,
      userModified: false,
    };
    assert.deepEqual(viewOf({ name: "Write", input: { file_path: "/work/new.txt", content } }, { toolUseResult }), {
      kind: "edit",
      path: "/work/new.txt",
      change: "create",
      hunks: [{ oldStart: null, newStart: 1, lines: [added("one"), added("two"), added("three")] }],
      added: 3,
      removed: 0,
      omitted: 0,
    } satisfies ToolView);
  });

  it("of 500 lines shows its first ten and counts the 490 left", () => {
    const lines = Array.from({ length: 500 }, (_, index) => `line ${index + 1}`);
    const view = viewOf({ name: "Write", input: { file_path: "/work/big.txt", content: `${lines.join("\n")}\n` } });
    assert.deepEqual(view, {
      kind: "edit",
      path: "/work/big.txt",
      change: "create",
      hunks: [{ oldStart: null, newStart: 1, lines: lines.slice(0, 10).map(added) }],
      added: 500,
      removed: 0,
      omitted: 490,
    } satisfies ToolView);
  });

  it("over a file that existed is the patch Claude Code recorded", () => {
    const toolUseResult = {
      type: "update",
      filePath: "/work/old.txt",
      content: "a\nB\n",
      structuredPatch: [{ oldStart: 1, oldLines: 2, newStart: 1, newLines: 2, lines: [" a", "-b", "+B"] }],
      originalFile: "a\nb\n",
    };
    assert.deepEqual(
      viewOf({ name: "Write", input: { file_path: "/work/old.txt", content: "a\nB\n" } }, { toolUseResult }),
      {
        kind: "edit",
        path: "/work/old.txt",
        change: "update",
        hunks: [{ oldStart: 1, newStart: 1, lines: [context("a"), removed("b"), added("B")] }],
        added: 1,
        removed: 1,
        omitted: 0,
      } satisfies ToolView,
    );
  });

  it("over a file that existed, with an empty patch, is a change with no lines, never every line as added", () => {
    const toolUseResult = {
      type: "update",
      filePath: "/work/same.txt",
      content: "a\nb\n",
      structuredPatch: [],
      originalFile: "a\nb\n",
    };
    assert.deepEqual(
      viewOf({ name: "Write", input: { file_path: "/work/same.txt", content: "a\nb\n" } }, { toolUseResult }),
      {
        kind: "edit",
        path: "/work/same.txt",
        change: "update",
        hunks: [],
        added: 0,
        removed: 0,
        omitted: 0,
      } satisfies ToolView,
    );
  });

  it("whose content the helper left out is one added line that says so", () => {
    assert.deepEqual(viewOf({ name: "Write", input: { file_path: "/work/big.txt", content: helperElided(98_000) } }), {
      kind: "edit",
      path: "/work/big.txt",
      change: "create",
      hunks: [{ oldStart: null, newStart: 1, lines: [{ op: "add", text: elided(98_000) }] }],
      added: 1,
      removed: 0,
      omitted: 0,
    } satisfies ToolView);
  });
});

describe("a Bash call", () => {
  it("is its command with what it printed to stdout, then to stderr, one part per line", () => {
    const toolUseResult = {
      stdout: "built\n2 warnings",
      stderr: "warning: unused",
      interrupted: false,
      isImage: false,
      noOutputExpected: false,
    };
    assert.deepEqual(viewOf({ name: "Bash", input: { command: "make", description: "Build" } }, { toolUseResult }), {
      kind: "command",
      command: text("make"),
      output: [text("built"), text("2 warnings"), text("warning: unused")],
      exitCode: null,
    } satisfies ToolView);
  });

  it("carries the exit code Claude Code recorded", () => {
    const toolUseResult = { stdout: "", stderr: "boom", exitCode: 2 };
    assert.deepEqual(viewOf({ name: "Bash", input: { command: "false" } }, { toolUseResult, isError: true }), {
      kind: "command",
      command: text("false"),
      output: [text("boom")],
      exitCode: 2,
    } satisfies ToolView);
  });

  it("while it runs is its command with no output", () => {
    assert.deepEqual(viewOf({ name: "Bash", input: { command: "sleep 9" } }), {
      kind: "command",
      command: text("sleep 9"),
      output: [],
      exitCode: null,
    } satisfies ToolView);
  });

  it("whose recorded output has the wrong shape shows the result's text instead, without throwing", () => {
    const view = viewOf(
      { name: "Bash", input: { command: "ls" } },
      { content: "a.txt\nb.txt", toolUseResult: { stdout: 5, stderr: "" } },
    );
    assert.deepEqual(view, {
      kind: "command",
      command: text("ls"),
      output: [text("a.txt"), text("b.txt")],
      exitCode: null,
    } satisfies ToolView);
  });

  it("keeps a command the helper left out as a part left out", () => {
    assert.deepEqual(viewOf({ name: "Bash", input: { command: helperElided(80_000) } }), {
      kind: "command",
      command: elided(80_000),
      output: [],
      exitCode: null,
    } satisfies ToolView);
  });
});

describe("a read or a search", () => {
  it("a Read is one line: the file and how many lines it read", () => {
    const toolUseResult = {
      type: "text",
      file: { filePath: "/work/a.ts", content: "x", numLines: 12, startLine: 1, totalLines: 12 },
    };
    assert.deepEqual(viewOf({ name: "Read", input: { file_path: "/work/a.ts" } }, { toolUseResult }), {
      kind: "read",
      path: "/work/a.ts",
      detail: "12 lines",
    } satisfies ToolView);
  });

  it("a Read still running is the file with no detail", () => {
    assert.deepEqual(viewOf({ name: "Read", input: { file_path: "/work/a.ts" } }), {
      kind: "read",
      path: "/work/a.ts",
      detail: null,
    } satisfies ToolView);
  });

  it("a Grep is one line: the pattern and how many files matched", () => {
    const toolUseResult = { mode: "files_with_matches", filenames: ["a", "b", "c"], numFiles: 3 };
    assert.deepEqual(viewOf({ name: "Grep", input: { pattern: "TODO", path: "src" } }, { toolUseResult }), {
      kind: "search",
      pattern: "TODO",
      detail: "3 files",
    } satisfies ToolView);
  });

  it("a Grep that counted is one line: how many matches in how many files", () => {
    const toolUseResult = { mode: "count", numFiles: 2, numMatches: 5 };
    assert.deepEqual(viewOf({ name: "Grep", input: { pattern: "TODO" } }, { toolUseResult }), {
      kind: "search",
      pattern: "TODO",
      detail: "5 matches in 2 files",
    } satisfies ToolView);
  });

  it("a Glob is one line: the pattern and how many files it found", () => {
    const toolUseResult = { filenames: ["a.ts"], durationMs: 4, numFiles: 1, truncated: false };
    assert.deepEqual(viewOf({ name: "Glob", input: { pattern: "**/*.ts" } }, { toolUseResult }), {
      kind: "search",
      pattern: "**/*.ts",
      detail: "1 file",
    } satisfies ToolView);
  });

  it("a search whose count has the wrong shape has no detail", () => {
    assert.deepEqual(viewOf({ name: "Grep", input: { pattern: "x" } }, { toolUseResult: { numFiles: "3" } }), {
      kind: "search",
      pattern: "x",
      detail: null,
    } satisfies ToolView);
  });
});

describe("the record kept from a result line", () => {
  it("of a Read is its line count, without the file's content", () => {
    const content = "secret file content\n".repeat(100);
    const record = recordOf({
      type: "text",
      file: { filePath: "/work/a.ts", content, numLines: 100, startLine: 1, totalLines: 100 },
    });
    assert.deepEqual(record, { numLines: 100 });
    assert.equal(JSON.stringify(record).includes("secret"), false);
  });

  it("of an Edit is its parsed patch, without the original file or the strings", () => {
    const record = recordOf({
      filePath: "/work/a.ts",
      oldString: "secret old",
      newString: "secret new",
      originalFile: "secret whole file",
      structuredPatch: [{ oldStart: 4, oldLines: 1, newStart: 4, newLines: 1, lines: ["-x", "+y"] }],
    });
    assert.deepEqual(record, { hunks: [{ oldStart: 4, newStart: 4, lines: [removed("x"), added("y")] }] });
    assert.equal(JSON.stringify(record).includes("secret"), false);
  });

  it("of something that is not a record is none", () => {
    assert.equal(recordOf("Error: File has not been read yet."), undefined);
  });
});

describe("a result line that answers two calls", () => {
  it("leaves each call's view to its input, for its record cannot say which call it belongs to", () => {
    const call = (id: string, value: string) => ({
      type: "tool_use",
      id,
      name: "Edit",
      input: { file_path: "/work/a.ts", old_string: value, new_string: `${value}!` },
    });
    const answer = (id: string) => ({ type: "tool_result", tool_use_id: id, content: "ok", is_error: false });
    const records = [
      {
        type: "user",
        uuid: "u1",
        parentUuid: null,
        isSidechain: false,
        timestamp: at,
        message: { role: "user", content: "go" },
      },
      {
        type: "assistant",
        uuid: "a1",
        parentUuid: "u1",
        isSidechain: false,
        timestamp: at,
        message: {
          id: "m1",
          role: "assistant",
          content: [call("t1", "one"), call("t2", "two")],
          stop_reason: "tool_use",
        },
      },
      {
        type: "user",
        uuid: "r1",
        parentUuid: "a1",
        isSidechain: false,
        timestamp: at,
        message: { role: "user", content: [answer("t1"), answer("t2")] },
        toolUseResult: {
          structuredPatch: [{ oldStart: 9, oldLines: 1, newStart: 9, newLines: 1, lines: ["-zzz", "+ZZZ"] }],
        },
      },
    ];
    const source = new ClaudeCodeConversation();
    source.reset(linesOf(records));
    const views = source
      .turns()
      .flatMap((turn) => turn.items.flatMap((item) => (item.kind === "tool-call" ? [item.view] : [])));
    const fromInput = (value: string): ToolView => ({
      kind: "edit",
      path: "/work/a.ts",
      change: "update",
      hunks: [{ oldStart: null, newStart: null, lines: [removed(value), added(`${value}!`)] }],
      added: 1,
      removed: 1,
      omitted: 0,
    });
    assert.deepEqual(views, [fromInput("one"), fromInput("two")]);
  });
});

describe("any other tool", () => {
  it("is other", () => {
    assert.deepEqual(viewOf({ name: "WebSearch", input: { query: "gpui flex wrap" } }, { content: "results" }), {
      kind: "other",
    });
  });
});

// The results below are what Claude Code 2.1.351 wrote in the harness's requests mode (`sh test/agents/run.sh requests`):
// the answered questions with their `answers` record, an approved plan-mode exit, a Bash call allowed in the permission
// dialog and one refused with Esc. A question skipped and a plan or questions refused were not captured; they follow
// the refusal Claude Code wrote for the Bash call (an inference).
const REFUSED =
  "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). STOP what you are doing and wait for the user to tell you how to proceed.";

describe("an AskUserQuestion call", () => {
  const asked = [
    {
      question: "Which suites should run?",
      header: "Tests",
      multiSelect: true,
      options: [
        { label: "Unit", description: "About 20 seconds" },
        { label: "End-to-end", description: "About 9 minutes" },
      ],
    },
    {
      question: "Where should I commit?",
      header: "Branch",
      multiSelect: false,
      options: [{ label: "Stay on main", description: "No pull request" }],
    },
  ];
  const call = { name: "AskUserQuestion", input: { questions: asked } };
  const record = (answers: Record<string, string>) => ({ questions: asked, answers, annotations: {} });

  it("names its questions, unanswered, while it waits", () => {
    assert.deepEqual(viewOf(call), {
      kind: "questions",
      state: "waiting",
      questions: [
        { header: "Tests", question: "Which suites should run?", answer: null },
        { header: "Branch", question: "Where should I commit?", answer: null },
      ],
    });
  });

  it("holds each answer as Claude Code recorded it", () => {
    const content =
      'Your questions have been answered: "Which suites should run?"="Unit, End-to-end", "Where should I commit?"="Stay on main". You can now continue with these answers in mind.';
    const view = viewOf(call, {
      content,
      toolUseResult: record({
        "Which suites should run?": "Unit, End-to-end",
        "Where should I commit?": "Stay on main",
      }),
    });
    assert.deepEqual(view, {
      kind: "questions",
      state: "answered",
      questions: [
        { header: "Tests", question: "Which suites should run?", answer: "Unit, End-to-end" },
        { header: "Branch", question: "Where should I commit?", answer: "Stay on main" },
      ],
    });
  });

  it("holds the person's own words as the answer", () => {
    const one = {
      name: "AskUserQuestion",
      input: {
        questions: [{ question: "Which color should the badge be?", header: "Color", multiSelect: false, options: [] }],
      },
    };
    const view = viewOf(one, {
      content: 'The user answered: "Which color should the badge be?"="teal".',
      toolUseResult: { questions: [], answers: { "Which color should the badge be?": "teal" }, annotations: {} },
    });
    assert.deepEqual(view?.kind === "questions" ? view.questions.map((question) => question.answer) : undefined, [
      "teal",
    ]);
  });

  it("leaves a question the answers do not hold unanswered", () => {
    const view = viewOf(call, { content: "answered", toolUseResult: record({ "Which suites should run?": "Unit" }) });
    assert.deepEqual(
      view?.kind === "questions" ? [view.state, ...view.questions.map((question) => question.answer)] : undefined,
      ["answered", "Unit", null],
    );
  });

  it("is declined when the person refused it", () => {
    const view = viewOf(call, { content: REFUSED, isError: true, toolUseResult: "User rejected tool use" });
    assert.equal(view?.kind === "questions" ? view.state : undefined, "declined");
  });

  it("is another tool when its input holds no questions", () => {
    assert.deepEqual(viewOf({ name: "AskUserQuestion", input: { questions: "x" } }), { kind: "other" });
  });
});

describe("an ExitPlanMode call", () => {
  const call = {
    name: "ExitPlanMode",
    input: {
      plan: "## Rename the parser\n\n1. Rename `parse` to `parseRange` in `src/range.ts`.\n2. Run the unit tests.",
    },
  };

  it("is the plan's title, waiting for approval", () => {
    assert.deepEqual(viewOf(call), { kind: "plan", title: "Rename the parser", state: "waiting" });
  });

  it("is approved when Claude Code says the person approved it", () => {
    const toolUseResult = { plan: null, isAgent: false, filePath: "/root/.claude/plans/plan.md" };
    assert.deepEqual(
      viewOf(call, { content: "User has approved exiting plan mode. You can now proceed.", toolUseResult }),
      { kind: "plan", title: "Rename the parser", state: "approved" },
    );
  });

  it("is rejected when the person refused it", () => {
    assert.deepEqual(viewOf(call, { content: REFUSED, isError: true }), {
      kind: "plan",
      title: "Rename the parser",
      state: "rejected",
    });
  });

  it("is called Plan when it holds no plan text", () => {
    assert.deepEqual(viewOf({ name: "ExitPlanMode", input: {} }), { kind: "plan", title: "Plan", state: "waiting" });
  });
});

describe("a call the person refused", () => {
  it("is the tool and its command for a Bash call", () => {
    const view = viewOf(
      { name: "Bash", input: { command: "rm -rf /work/build-probe", description: "Remove the build folder" } },
      { content: REFUSED, isError: true, toolUseResult: "User rejected tool use" },
    );
    assert.deepEqual(view, { kind: "denied", tool: "Bash", subject: "rm -rf /work/build-probe" });
  });

  it("is the tool and its file for a change to a file", () => {
    const view = viewOf(
      { name: "Edit", input: { file_path: "/work/app.ts", old_string: "a", new_string: "b" } },
      { content: REFUSED, isError: true },
    );
    assert.deepEqual(view, { kind: "denied", tool: "Edit", subject: "/work/app.ts" });
  });

  it("is the tool and its address or query for a fetch or a web search", () => {
    assert.deepEqual(
      viewOf(
        { name: "WebFetch", input: { url: "https://example.com", prompt: "read" } },
        { content: REFUSED, isError: true },
      ),
      { kind: "denied", tool: "WebFetch", subject: "https://example.com" },
    );
    assert.deepEqual(
      viewOf({ name: "WebSearch", input: { query: "gpui focus" } }, { content: REFUSED, isError: true }),
      { kind: "denied", tool: "WebSearch", subject: "gpui focus" },
    );
  });

  it("stays a command when it was allowed, and when it failed of itself", () => {
    const allowed = viewOf(
      { name: "Bash", input: { command: "touch /work/probe-permission.txt" } },
      {
        content: "(Bash completed with no output)",
        toolUseResult: { stdout: "", stderr: "", interrupted: false, isImage: false, noOutputExpected: true },
      },
    );
    const failed = viewOf({ name: "Bash", input: { command: "false" } }, { content: "Exit code 1", isError: true });
    assert.deepEqual([allowed?.kind, failed?.kind], ["command", "command"]);
  });
});
