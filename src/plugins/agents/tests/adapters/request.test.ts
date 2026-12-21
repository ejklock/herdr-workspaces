// The request card's adapters over a desk and a screen that are fakes: each read and each answer ends in a message,
// whatever the desk does, and the other commands call the screen.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { AgentRequest, Turn } from "@herdr-ade/agent-port";
import type { AnswerOutcome, RequestDesk } from "#chat-view/requests.ts";
import { requestAdapters } from "#adapters/request.ts";

const NOW = 1_000_000;
const TURNS: readonly Turn[] = [];

const request: AgentRequest = {
  kind: "question",
  tabs: [{ label: "Parser", answered: false }],
  tab: 0,
  text: "Which parser?",
  multiple: false,
  options: [{ label: "Alpha", description: undefined, ticked: undefined, chosen: false }],
  ownAnswer: false,
  ownOpen: false,
  cursor: undefined,
  same: "parser",
};

type Desk = Pick<RequestDesk, "look" | "answer">;

const broken = async (): Promise<never> => {
  throw new Error("the adapter broke");
};

/** The adapters over a desk whose methods the test gives, with what the screen was told and the lines written to the log. */
function mounted(desk: Partial<Desk> = {}) {
  const told: string[] = [];
  const lines: string[] = [];
  const adapters = requestAdapters({
    desk: { look: async () => undefined, answer: async () => ({ kind: "sent" }), ...desk },
    screen: {
      terminal: () => "t2",
      takeKeyboard: (asked) => void told.push(`takeKeyboard for ${asked?.same}`),
      focusOwn: () => void told.push("focusOwn"),
      clearOwn: () => void told.push("clearOwn"),
      redraw: () => void told.push("redraw"),
    },
    now: () => NOW,
    report: (line) => void lines.push(line),
  });
  return { adapters, told, lines };
}

const look = { type: "request.look", terminal: "t1", turns: TURNS } as const;
const answer = {
  type: "request.answer",
  terminal: "t1",
  request,
  answer: { kind: "choose", option: 0 },
  turns: TURNS,
} as const;

describe("a read of the screen", () => {
  const reads = [
    { name: "the request it shows", found: request },
    { name: "no request", found: undefined },
  ];
  for (const row of reads)
    it(`answers ${row.name}, with the terminal the chat shows by then`, async () => {
      const asked: unknown[] = [];
      const { adapters } = mounted({
        look: async (terminal, turns) => {
          asked.push([terminal, turns]);
          return row.found;
        },
      });
      assert.deepEqual(await adapters["request.look"](look), {
        type: "request",
        msg: { type: "looked", terminal: "t1", request: row.found, current: "t2" },
      });
      assert.deepEqual(asked, [["t1", TURNS]]);
    });

  it("answers that it failed when the desk throws, and writes why", async () => {
    const { adapters, lines } = mounted({ look: broken });
    assert.deepEqual(await adapters["request.look"](look), { type: "request", msg: { type: "lookFailed" } });
    assert.deepEqual(lines, ['The command "request.look" failed: Error: the adapter broke']);
  });
});

describe("an answer on its way", () => {
  it("answers what the desk says it came to, at the time it did", async () => {
    const outcome: AnswerOutcome = { kind: "changed" };
    const asked: unknown[] = [];
    const { adapters } = mounted({
      answer: async (...args) => {
        asked.push(args);
        return outcome;
      },
    });
    assert.deepEqual(await adapters["request.answer"](answer), {
      type: "request",
      msg: { type: "answered", outcome, now: NOW },
    });
    assert.deepEqual(asked, [["t1", request, { kind: "choose", option: 0 }, TURNS]]);
  });

  const emptied: { outcome: AnswerOutcome; told: string[] }[] = [
    { outcome: { kind: "sent" }, told: ["clearOwn"] },
    { outcome: { kind: "changed" }, told: [] },
    { outcome: { kind: "refused" }, told: [] },
    { outcome: { kind: "failed", reason: "no such terminal" }, told: [] },
  ];
  for (const row of emptied)
    it(`empties the own field with the message only for words that went out: ${row.outcome.kind}`, async () => {
      const { adapters, told } = mounted({ answer: async () => row.outcome });
      await adapters["request.answer"](answer);
      assert.deepEqual(told, row.told);
    });

  it("answers a failure with the reason when the desk throws, and writes why", async () => {
    const { adapters, lines } = mounted({ answer: broken });
    assert.deepEqual(await adapters["request.answer"](answer), {
      type: "request",
      msg: { type: "answered", outcome: { kind: "failed", reason: "the adapter broke" }, now: NOW },
    });
    assert.deepEqual(lines, ['The command "request.answer" failed: Error: the adapter broke']);
  });
});

describe("what the card asks of the screen", () => {
  it("asks the screen for the keyboard with the request it is for, and answers nothing", () => {
    const { adapters, told } = mounted();
    assert.equal(adapters["request.takeKeyboard"]({ type: "request.takeKeyboard", request }), undefined);
    assert.deepEqual(told, ["takeKeyboard for parser"]);
  });

  const asks = [
    { command: "request.focusOwn", told: "focusOwn" },
    { command: "request.clearOwn", told: "clearOwn" },
    { command: "request.redraw", told: "redraw" },
  ] as const;
  for (const row of asks)
    it(`calls the screen's ${row.told} for ${row.command}, and answers nothing`, () => {
      const { adapters, told } = mounted();
      const run = adapters[row.command] as (command: { type: string }) => unknown;
      assert.equal(run({ type: row.command }), undefined);
      assert.deepEqual(told, [row.told]);
    });
});
