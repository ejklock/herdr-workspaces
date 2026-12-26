// What a draw reads before it, from the model it is about to show and from what the host lends: the terminals the session
// is told of, what the input card's field is asked to say, and the rows of the messages not yet shown.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Turn } from "@herdr-ade/agent-port";
import type { PendingMessage, Shown } from "#chat-view/pending.ts";
import type { SessionState } from "#chat-view/session.ts";
import type { TerminalRow } from "#chat-view/state.ts";
import type { Card } from "#ui/composer/store.ts";
import { initialModel, type Model } from "#ui/conversation/model.ts";
import { drawReadings, type ReadingParts } from "#ui/conversation/readings.ts";

const SPAWN = {
  role: "agent",
  id: "turn-1",
  items: [{ kind: "tool-call", callId: "call-1", view: { kind: "agent", agentType: "explorer" } }],
} as unknown as Turn;

const CONVERSATION = {
  kind: "conversation",
  source: { target: { machine: null }, transcript: "/t.jsonl" },
  turns: [],
  epoch: 0,
  earlier: "beginning",
} as unknown as Extract<SessionState, { kind: "conversation" }>;

const FINDING: SessionState = { kind: "finding" };

/** A laid-out chat of a working agent in t1, which shows its conversation. */
const chat = (over: Partial<Model> = {}): Model => ({
  ...initialModel,
  terminal: "t1",
  laidOut: true,
  session: CONVERSATION,
  app: {
    ...initialModel.app,
    status: "working",
    row: {
      address: "t1",
      status: "working",
      program: { name: "Claude Code", key: "claude", agent: true, icon: undefined },
    },
  },
  ...over,
});

type Asked = { cards: unknown[][]; pending: [string, Shown][] };

/** The readings over a field that holds what is given and a store that writes down what it is asked. */
function readingsOf(held: string | undefined, over: Partial<ReadingParts> = {}) {
  const asked: Asked = { cards: [], pending: [] };
  const readings = drawReadings({
    field: { holds: () => held, value: () => "typed", placeholder: () => "as made" },
    composer: {
      card: (terminal, status) => {
        asked.cards.push([terminal, status]);
        return { queueable: status === "working", mode: "steer" } as Card;
      },
      pendingRows: (terminal, shown) => {
        asked.pending.push([terminal, shown]);
        return [{ id: 1, text: terminal } as unknown as PendingMessage];
      },
    },
    rows: () => [],
    local: () => undefined,
    recheckDue: () => 7,
    ...over,
  });
  return { ...readings, asked };
}

describe("what the field is asked to say", () => {
  const placeholder = (model: Model, held?: string): string | undefined =>
    readingsOf(held).fieldSeen(model).placeholder;

  it("names the agent and the key of the model given, before any draw of it", () => {
    assert.equal(placeholder(chat()), "Message Claude Code — Enter to steer, Ctrl+Enter to queue");
    assert.equal(placeholder(chat({ macOS: true })), "Message Claude Code — Enter to steer, ⌘Enter to queue");
  });

  it("names no program for a terminal that names none", () => {
    const row = { address: "t1", status: "working", program: undefined };
    const unnamed = chat({ app: { ...chat().app, row } });
    assert.equal(placeholder(unnamed), "Message the agent — Enter to steer, Ctrl+Enter to queue");
  });

  it("is a sub-agent's viewing line while the conversation names the one shown, and the card's once it does not", () => {
    const subAgent = { ...initialModel.subAgent, shown: "call-1" };
    const named = chat({ subAgent, session: { ...CONVERSATION, turns: [SPAWN] } });
    assert.match(placeholder(named) ?? "", /^Viewing explorer /);
    assert.match(placeholder(chat({ subAgent })) ?? "", /^Message Claude Code /);
  });

  it("asks the card of the terminal the field holds, with the status the app reading found", () => {
    const { fieldSeen, asked } = readingsOf("t0");
    fieldSeen(chat());
    assert.deepEqual(asked.cards, [["t0", "working"]]);
  });

  it("is nothing before the layout, with no conversation or with no terminal, and no card is then asked for", () => {
    for (const model of [chat({ laidOut: false }), chat({ session: FINDING }), chat({ app: initialModel.app })]) {
      const { fieldSeen, asked } = readingsOf(undefined);
      assert.equal(fieldSeen(model).placeholder, undefined);
      assert.deepEqual(asked.cards, []);
    }
  });

  it("is nothing for a terminal that left the app's list, though the field still holds its draft and it has a status", () => {
    const gone = chat({ app: { ...chat().app, row: undefined } });
    assert.equal(placeholder(gone, "t1"), undefined);
  });
});

describe("what is read of the field with it", () => {
  it("is the terminal shown once the chat is laid out, whether a conversation is drawn, and the field as it is", () => {
    const field = { terminal: "t0", text: "typed", placeholder: "as made" };
    const { fieldSeen } = readingsOf("t0");
    const seen = fieldSeen(chat());
    assert.deepEqual([seen.shown, seen.conversation, seen.field], ["t1", true, field]);
    assert.equal(fieldSeen(chat({ laidOut: false })).shown, undefined);
    assert.equal(fieldSeen(chat({ session: FINDING })).conversation, false);
  });
});

describe("the messages not yet shown", () => {
  it("are those of the terminal the card acts for, judged against the conversation given", () => {
    const { pending, asked } = readingsOf("t0");
    assert.equal(pending(chat()).length, 1);
    assert.deepEqual(asked.pending, [["t0", { session: '[null,"/t.jsonl"]', turns: [] }]]);
    const first = readingsOf(undefined);
    first.pending(chat({ session: { ...CONVERSATION, askedAt: 5 } }));
    assert.deepEqual(first.asked.pending, [["t1", { session: '[null,"/t.jsonl"]', turns: [], askedAt: 5 }]]);
  });

  it("are none with no conversation or no terminal", () => {
    for (const model of [chat({ session: FINDING }), chat({ app: initialModel.app })]) {
      const { pending, asked } = readingsOf(undefined);
      assert.deepEqual([pending(model), asked.pending], [[], []]);
    }
  });
});

describe("what the session is told the chat sees", () => {
  const rows = (): TerminalRow[] => ["t1", "t2"].map((address) => ({ address, turn: 3, status: "idle", program: {} }));

  it("is every terminal, the due period and, once laid out, the one shown with the turn the app lists now", () => {
    const { seen } = readingsOf(undefined, { rows });
    const { shown, open, recheck } = seen(chat());
    assert.deepEqual([shown?.terminal, shown?.turn, open, recheck], ["t1", 3, ["t1", "t2"], 7]);
    assert.equal(seen(chat({ laidOut: false })).shown, undefined);
  });

  it("names a terminal of another core once the machines were listed", () => {
    const remote = (): TerminalRow[] => [{ address: "core/t1", turn: 0, status: "idle", program: {} }];
    const model = chat({ terminal: "core/t1" });
    assert.equal(readingsOf(undefined, { rows: remote }).seen(model).shown, undefined);
    const listed = readingsOf(undefined, { rows: remote, local: () => new Set(["core"]) });
    assert.equal(listed.seen(model).shown?.terminal, "core/t1");
  });
});
