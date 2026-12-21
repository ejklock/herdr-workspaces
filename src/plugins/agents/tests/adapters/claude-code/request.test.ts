import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { claudeCodeRequestKeys, readClaudeCodeRequest } from "../../../src/adapters/claude-code/request.ts";
import type { Turn } from "../../../src/port/conversation.ts";
import type { AgentRequest, KeyStep, RequestAnswer } from "../../../src/port/request.ts";

// What Claude Code waits for, read off its screen, and the keys that answer it. Every `request-*.txt` screen is the text
// `hc read` printed for Claude Code 2.1.351 in the `requests` mode of the Docker harness (`sh test/agents/run.sh
// requests`): two questions (the first takes several options), one question answered in its own words, a Bash
// permission and the plan-mode exit, each before and after the keys the harness pressed.

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const screen = (name: string): string => readFileSync(join(FIXTURES, name), "utf8");
const read = (name: string, turns: readonly Turn[] = []): AgentRequest | undefined =>
  readClaudeCodeRequest(screen(name), turns);
const must = (name: string, turns: readonly Turn[] = []): AgentRequest => {
  const request = read(name, turns);
  assert.ok(request !== undefined, `${name} reads as a request`);
  return request;
};

/** One turn whose last item is a call of the tool with these arguments and no result yet. */
const openCall = (name: string, input: Record<string, unknown>): Turn[] => [
  {
    id: "turn-1",
    items: [
      { kind: "person", id: "person-1", body: [{ kind: "text", text: "Plan the rename of the parser." }], images: [] },
      { kind: "tool-call", id: "call-item-1", callId: "toolu_1", name, input, result: null, view: { kind: "other" } },
    ],
    startedAt: 1,
    endedAt: 2,
    finished: false,
  },
];

const option = (
  label: string,
  description: string | undefined,
  ticked: boolean | undefined = undefined,
  chosen = false,
) => ({ label, description, ticked, chosen });

describe("readClaudeCodeRequest: questions", () => {
  it("reads the first of two questions, which takes several options, with each option's description", () => {
    const request = must("request-questions-0-open.txt");
    assert.equal(request.kind, "question");
    if (request.kind !== "question") return;
    assert.deepEqual(request.tabs, [
      { label: "Tests", answered: false },
      { label: "Branch", answered: false },
    ]);
    assert.equal(request.tab, 0);
    assert.equal(request.text, "Which suites should run?");
    assert.equal(request.multiple, true);
    assert.deepEqual(request.options, [
      option("Unit", "About 20 seconds", false),
      option("Integration", "About 2 minutes", false),
      option("End-to-end", "About 9 minutes", false),
    ]);
    assert.equal(request.ownAnswer, false, "own words only on a question that takes one option");
    assert.equal(request.cursor, 0);
  });

  it("reads the ticks, and the same request, after two options were ticked", () => {
    const before = must("request-questions-0-open.txt");
    const after = must("request-questions-2-digit-3.txt");
    assert.equal(after.kind, "question");
    if (after.kind !== "question") return;
    assert.deepEqual(
      after.options.map((row) => row.ticked),
      [true, false, true],
    );
    assert.deepEqual(after.tabs[0], { label: "Tests", answered: true });
    assert.equal(after.same, before.same);
  });

  it("tells the shown question by the open call's questions, since a tick marks its tab answered", () => {
    const questions = [{ question: "Which suites should run?" }, { question: "Where should I commit?" }];
    const ticked = must("request-questions-2-digit-3.txt", openCall("AskUserQuestion", { questions }));
    assert.equal(ticked.kind === "question" ? ticked.tab : -1, 0);
    const back = must("request-questions-5-left.txt", openCall("AskUserQuestion", { questions }));
    assert.equal(back.kind === "question" ? back.tab : -1, 1);
  });

  it("reads the second question, which takes one option, and tells it apart from the first", () => {
    const request = must("request-questions-3-right.txt");
    assert.equal(request.kind, "question");
    if (request.kind !== "question") return;
    assert.equal(request.tab, 1);
    assert.equal(request.text, "Where should I commit?");
    assert.equal(request.multiple, false);
    assert.deepEqual(request.options, [
      option("A new branch", "And open a pull request"),
      option("Stay on main", "No pull request"),
    ]);
    assert.equal(request.ownAnswer, true);
    assert.notEqual(request.same, must("request-questions-0-open.txt").same);
  });

  it("reads the option chosen before on a question the person came back to, as the same request", () => {
    const request = must("request-questions-5-left.txt");
    assert.equal(request.kind, "question");
    if (request.kind !== "question") return;
    assert.deepEqual(
      request.options.map((row) => row.chosen),
      [false, true],
    );
    assert.equal(request.options[1]?.label, "Stay on main");
    assert.equal(request.cursor, 1);
    assert.equal(request.same, must("request-questions-3-right.txt").same);
  });

  it("reads the review of the answers with its Submit and Cancel", () => {
    const request = must("request-questions-4-digit-2.txt");
    assert.equal(request.kind, "review");
    if (request.kind !== "review") return;
    assert.deepEqual(request.answers, [
      { label: "Tests", answer: "Unit, End-to-end" },
      { label: "Branch", answer: "Stay on main" },
    ]);
    assert.deepEqual(
      request.options.map((row) => row.label),
      ["Submit answers", "Cancel"],
    );
    assert.deepEqual(
      request.tabs.map((tab) => tab.answered),
      [true, true],
    );
  });

  it("reads a single question, whose tab line names it after a dot", () => {
    const request = must("request-single-0-open.txt");
    assert.equal(request.kind, "question");
    if (request.kind !== "question") return;
    assert.deepEqual(request.tabs, [{ label: "Color", answered: false }]);
    assert.equal(request.text, "Which color should the badge be?");
    assert.deepEqual(
      request.options.map((row) => row.label),
      ["Red", "Green", "Blue"],
    );
    assert.equal(request.ownAnswer, true);
  });

  it("keeps the same request while the person's own words are typed in place of the last option", () => {
    const typed = must("request-own-2-typed.txt");
    assert.equal(typed.same, must("request-single-0-open.txt").same);
    assert.equal(typed.same, must("request-own-1-digit-4.txt").same);
    assert.equal(typed.kind === "question" ? typed.options.length : -1, 3);
  });
});

describe("readClaudeCodeRequest: permissions and plans", () => {
  it("reads a Bash permission: what it is for, the command, the question and the four options", () => {
    const request = must("request-permission-0-open.txt");
    assert.equal(request.kind, "permission");
    if (request.kind !== "permission") return;
    assert.equal(request.title, "Bash command");
    assert.equal(request.detail, "Create the probe file");
    assert.deepEqual(request.subject, ["touch /work/probe-permission.txt"]);
    assert.equal(request.question, "Do you want to proceed?");
    assert.deepEqual(
      request.options.map((row) => row.label),
      [
        "Yes",
        "Yes, and don’t ask again for: touch *",
        "Yes, and switch to auto mode · auto mode handles these prompts for you",
        "No",
      ],
    );
    assert.equal(request.cursor, 0);
  });

  it("tells two permissions apart by their command", () => {
    assert.notEqual(must("request-permission-0-open.txt").same, must("request-denied-0-open.txt").same);
  });

  it("reads the plan-mode exit as a plan, with the plan the open call holds", () => {
    const plan = "## Rename the parser\n\n1. Rename `parse` to `parseRange`.";
    const request = must("request-plan-0-open.txt", openCall("ExitPlanMode", { plan }));
    assert.equal(request.kind, "plan");
    if (request.kind !== "plan") return;
    assert.equal(request.title, "Exit plan mode?");
    assert.equal(request.plan, plan);
    assert.deepEqual(
      request.options.map((row) => row.label),
      ["Yes, and switch to default (ask each time) for this session", "No"],
    );
  });

  it("reads the plan-mode exit as a plan with no plan when no open call holds one", () => {
    const request = must("request-plan-0-open.txt");
    assert.equal(request.kind, "plan");
    assert.equal(request.kind === "plan" ? request.plan : "", undefined);
  });

  it("reads no request off a prompt, a finished answer, a draft or an empty screen", () => {
    for (const name of ["empty.txt", "request-questions-8-after.txt", "draft-two-lines.txt", "welcome.txt"])
      assert.equal(read(name), undefined, name);
    assert.equal(readClaudeCodeRequest("", []), undefined);
  });
});

/** The keys of an answer that goes out in one step; undefined when the adapter refuses it. */
const oneStep = (steps: readonly KeyStep[] | undefined): readonly string[] | undefined => {
  if (steps === undefined) return undefined;
  assert.equal(steps.length, 1, "one step");
  assert.equal(steps[0]?.when, undefined, "with nothing to wait for");
  return steps[0]?.keys;
};

describe("claudeCodeRequestKeys", () => {
  const keys = (name: string, answer: RequestAnswer): readonly string[] | undefined =>
    oneStep(claudeCodeRequestKeys(must(name), answer));

  it("chooses an option of a question that takes one by its number", () => {
    assert.deepEqual(keys("request-questions-3-right.txt", { kind: "choose", option: 1 }), ["2"]);
  });

  it("ticks only the options whose tick must change, then moves on", () => {
    assert.deepEqual(keys("request-questions-0-open.txt", { kind: "tick", options: [0, 2] }), ["1", "3", "right"]);
    assert.deepEqual(keys("request-questions-2-digit-3.txt", { kind: "tick", options: [0] }), ["3", "right"]);
    assert.deepEqual(keys("request-questions-2-digit-3.txt", { kind: "tick", options: [0, 2] }), ["right"]);
    assert.deepEqual(keys("request-questions-0-open.txt", { kind: "tick", options: [] }), ["right"]);
  });

  it("opens the own-words field with its number, and types the words only once the screen shows it open", () => {
    const steps = claudeCodeRequestKeys(must("request-single-0-open.txt"), { kind: "own", text: "3 days" });
    assert.ok(steps !== undefined);
    assert.deepEqual(
      steps.map((step) => step.keys),
      [["4"], ["ctrl+e", "ctrl+u", "3", "space", "d", "a", "y", "s", "enter"]],
    );
    assert.equal(steps[0]?.when, undefined, "the number goes at once");
    const open = steps[1]?.when;
    assert.ok(open !== undefined, "the words wait for the field");
    assert.equal(
      open(must("request-own-1-digit-4.txt")),
      true,
      "the field is open once the own-words row holds the highlight",
    );
    assert.equal(open(must("request-single-0-open.txt")), false, "not while the first option holds it");
    assert.equal(open(must("request-questions-3-right.txt")), false, "not on another question");
  });

  it("clears the own-words field before the words, so words it kept from an earlier answer are replaced", () => {
    const steps = claudeCodeRequestKeys(must("request-single-0-open.txt"), { kind: "own", text: "blue" });
    assert.ok(steps !== undefined);
    assert.deepEqual(steps[1]?.keys.slice(0, 2), ["ctrl+e", "ctrl+u"], "to the line's end, then to its start");
    assert.deepEqual(steps[1]?.keys.slice(2), ["b", "l", "u", "e", "enter"]);
    assert.equal(steps[0]?.keys.includes("ctrl+u"), false, "nothing is cleared before the field is open");
  });

  it("reads whether the own-words field is open", () => {
    const open = must("request-own-1-digit-4.txt");
    const closed = must("request-single-0-open.txt");
    assert.deepEqual(
      [open.kind === "question" && open.ownOpen, closed.kind === "question" && closed.ownOpen],
      [true, false],
    );
  });

  it("refuses answers that do not fit the request", () => {
    assert.equal(
      keys("request-questions-0-open.txt", { kind: "choose", option: 0 }),
      undefined,
      "choose on a question of several",
    );
    assert.equal(
      keys("request-questions-3-right.txt", { kind: "tick", options: [0] }),
      undefined,
      "tick on a question of one",
    );
    assert.equal(
      keys("request-questions-0-open.txt", { kind: "own", text: "teal" }),
      undefined,
      "own words on a question of several",
    );
    assert.equal(keys("request-single-0-open.txt", { kind: "own", text: "" }), undefined, "no words");
    assert.equal(keys("request-single-0-open.txt", { kind: "own", text: "two\nlines" }), undefined, "a line break");
    assert.equal(keys("request-single-0-open.txt", { kind: "choose", option: 3 }), undefined, "past the last option");
    assert.equal(keys("request-single-0-open.txt", { kind: "choose", option: -1 }), undefined, "before the first");
    assert.equal(
      keys("request-questions-0-open.txt", { kind: "tick", options: [5] }),
      undefined,
      "a tick past the last option",
    );
    const several = must("request-questions-0-open.txt");
    if (several.kind === "question") {
      const ten = {
        ...several,
        options: Array.from({ length: 10 }, (_, index) => ({
          ...option(`Option ${index + 1}`, undefined),
          ticked: index === 9,
        })),
      };
      assert.equal(
        oneStep(claudeCodeRequestKeys(ten, { kind: "tick", options: [] })),
        undefined,
        "a tick to clear past the ninth option",
      );
    }
    assert.equal(keys("request-permission-0-open.txt", { kind: "back" }), undefined, "back on a permission");
    assert.equal(keys("request-permission-0-open.txt", { kind: "skip" }), undefined, "skip on a permission");
  });

  it("allows and denies a permission by its options' numbers, and dismisses with Esc", () => {
    assert.deepEqual(keys("request-permission-0-open.txt", { kind: "choose", option: 0 }), ["1"]);
    assert.deepEqual(keys("request-permission-0-open.txt", { kind: "choose", option: 3 }), ["4"]);
    assert.deepEqual(keys("request-permission-0-open.txt", { kind: "dismiss" }), ["escape"]);
  });

  it("approves or rejects a plan, and submits or cancels the review, by number", () => {
    assert.deepEqual(keys("request-plan-0-open.txt", { kind: "choose", option: 0 }), ["1"]);
    assert.deepEqual(keys("request-plan-0-open.txt", { kind: "choose", option: 1 }), ["2"]);
    assert.deepEqual(keys("request-questions-4-digit-2.txt", { kind: "choose", option: 0 }), ["1"]);
  });

  it("goes back and moves on between questions", () => {
    assert.deepEqual(keys("request-questions-3-right.txt", { kind: "back" }), ["left"]);
    assert.deepEqual(keys("request-questions-0-open.txt", { kind: "skip" }), ["right"]);
    assert.deepEqual(keys("request-questions-4-digit-2.txt", { kind: "back" }), ["left"]);
  });

  it("reaches an option past the ninth with the arrows from the highlighted one, then Enter", () => {
    const base = must("request-permission-0-open.txt");
    assert.equal(base.kind, "permission");
    if (base.kind !== "permission") return;
    const many = {
      ...base,
      options: Array.from({ length: 12 }, (_, index) => option(`Option ${index + 1}`, undefined)),
      cursor: 2,
    };
    assert.deepEqual(oneStep(claudeCodeRequestKeys(many, { kind: "choose", option: 10 })), [
      ...Array(8).fill("down"),
      "enter",
    ]);
    assert.deepEqual(oneStep(claudeCodeRequestKeys({ ...many, cursor: 11 }, { kind: "choose", option: 9 })), [
      "up",
      "up",
      "enter",
    ]);
    assert.equal(
      claudeCodeRequestKeys({ ...many, cursor: undefined }, { kind: "choose", option: 10 }),
      undefined,
      "no highlight to count from",
    );
  });
});

describe("readClaudeCodeRequest: a dialog that names a key per choice", () => {
  const request = (): AgentRequest => must("request-auto-check-0-open.txt");

  it("reads the auto mode check as a permission whose options are its key hints, without Esc", () => {
    const shown = request();
    assert.equal(shown.kind, "permission");
    assert.equal(
      shown.kind === "permission" ? shown.title : undefined,
      "Auto mode can't check actions in this session",
    );
    assert.deepEqual(
      shown.options.map((row) => row.label),
      ["stay in auto mode", "leave for accept edits mode and stop"],
    );
  });

  it("answers each option with the key its hint names", () => {
    assert.deepEqual(claudeCodeRequestKeys(request(), { kind: "choose", option: 0 }), [{ keys: ["enter"] }]);
    assert.deepEqual(claudeCodeRequestKeys(request(), { kind: "choose", option: 1 }), [{ keys: ["shift+tab"] }]);
    assert.equal(claudeCodeRequestKeys(request(), { kind: "choose", option: 2 }), undefined);
  });
});

describe("readClaudeCodeRequest: a long question", () => {
  it("reads the question without the bar drawn before it, and finds its tab by the open call", () => {
    const text =
      "Question number 1: which option fits the release plan for the long-running migration of the workspace store?";
    const shown = must(
      "request-questions-long-0-open.txt",
      openCall("AskUserQuestion", { questions: [{ question: "other" }, { question: text }] }),
    );
    assert.equal(shown.kind, "question");
    assert.equal(shown.kind === "question" ? shown.text : undefined, text);
    assert.equal(shown.kind === "question" ? shown.tab : undefined, 1);
  });
});

describe("readClaudeCodeRequest: a dialog with no numbered options that is no keyed choice", () => {
  it("reads no request over a picker whose options carry the arrow but no numbers, though its hint names a key", () => {
    assert.equal(read("theme-overlay.txt"), undefined);
    assert.equal(read("trust-dialog.txt"), undefined);
  });

  it("reads no request when the hint line names only Esc", () => {
    const rule = "─".repeat(40);
    assert.equal(
      readClaudeCodeRequest(
        ["", rule, "  Something happened", "  It has no choices", "", "  esc to cancel"].join("\n"),
        [],
      ),
      undefined,
    );
  });
});
