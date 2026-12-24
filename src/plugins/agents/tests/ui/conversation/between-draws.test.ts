// What the chat answers between two draws, from the frame drawn last and from what the field and the session hold now: the
// terminal a press acts on, what the shared composer is told is shown, what takes the keyboard, and which of the asks for
// it a draw sends.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { PendingMessage, Shown } from "#chat-view/pending.ts";
import { KeyboardWatch } from "#chat-view/scroll.ts";
import type { SessionState } from "#chat-view/session.ts";
import type { StatusLists } from "#chat-view/state.ts";
import type { Card } from "#ui/composer/store.ts";
import { betweenDraws } from "#ui/conversation/between-draws.ts";
import type { SettleField } from "#ui/composer/field.ts";
import { DrawnFrame } from "#ui/conversation/drawn-frame.ts";
import type { KeyboardHolder } from "#ui/conversation/keyboard.ts";
import { initialModel, type Model, type Msg } from "#ui/conversation/model.ts";

const CONVERSATION = {
  kind: "conversation",
  source: { target: { machine: null }, transcript: "/t.jsonl" },
  turns: [],
} as unknown as Extract<SessionState, { kind: "conversation" }>;

const SHOWN: Shown = { session: '[null,"/t.jsonl"]', turns: [] };

/** A chat of t1, which the app lists. */
const chat = (over: Partial<Model> = {}): Model => ({
  ...initialModel,
  session: CONVERSATION,
  terminal: "t1",
  app: { ...initialModel.app, row: { address: "t1", status: "idle", program: undefined } },
  ...over,
});

const inPane = (shown: string | undefined, pinned?: string): Partial<Model> => ({
  app: { ...chat().app, options: { subagents_view: "pane" } },
  subAgent: { ...initialModel.subAgent, shown, pinned },
});

const REQUESTED: Partial<Model> = {
  request: { ...initialModel.request, shown: { terminal: "t1", request: {}, choice: {} } as never },
};

/** The answers over a frame, with what the field holds and the session's state as the test moves them. */
function made(held?: string) {
  const frame = new DrawnFrame();
  const asks = new KeyboardWatch();
  const now: { held: string | undefined; state: SessionState; settle: SettleField | undefined } = {
    held,
    state: CONVERSATION,
    settle: undefined,
  };
  const sent: Msg[] = [];
  const focused: KeyboardHolder[] = [];
  const asked: unknown[][] = [];
  const taking = (holder: KeyboardHolder) => ({ focus: () => void focused.push(holder) });
  const lists: StatusLists = {
    agents: [{ address: "t1", status: "working", program: { name: "Claude Code" } }],
    panes: [],
    terminals: [],
  } as unknown as StatusLists;
  const between = betweenDraws({
    frame,
    asks,
    session: { state: () => now.state },
    field: { holds: () => now.held, unanswered: () => now.settle },
    fieldNow: () => ({ held: now.held, text: "/he", caret: 3, shell: false, now: 9 }),
    keyboard: {
      request: taking("request"),
      pane: taking("pane"),
      field: taking("field"),
      ownField: taking("ownField"),
    },
    composer: {
      card: (terminal, status) => {
        asked.push(["card", terminal, status]);
        return { button: status === "working" ? "stop" : "send" } as Card;
      },
      pendingRows: (terminal, shown) => {
        asked.push(["pending", terminal, shown]);
        return [{ id: 1 } as unknown as PendingMessage];
      },
    },
    statusLists: () => {
      asked.push(["lists"]);
      return lists;
    },
  });
  const draw = (model: Model): void => frame.begin(model, (msg) => void sent.push(msg), false);
  return { frame, asks, now, sent, focused, asked, between, draw };
}

describe("the terminal a press acts on", () => {
  it("is the one the frame shows until the field holds a draft, whose terminal then wins", () => {
    const { between, draw, now } = made();
    assert.equal(between.terminal(), undefined);
    draw(chat());
    assert.equal(between.terminal(), "t1");
    now.held = "t0";
    assert.equal(between.terminal(), "t0");
  });

  it("comes with the status the lists say at the press and the button the card then shows", () => {
    const { between, draw } = made();
    draw(chat());
    assert.deepEqual(between.target(), { terminal: "t1", status: "working" });
    assert.equal(between.button(), "stop");
  });

  it("reads no list and asks for no card while there is none", () => {
    const { between, asked } = made();
    assert.deepEqual(between.target(), { terminal: undefined, status: undefined });
    assert.equal(between.button(), "send");
    assert.deepEqual(asked, []);
  });
});

describe("what is shown now", () => {
  it("is the session's conversation as it is now, once the chat was laid out", () => {
    const { between, frame, draw, now } = made();
    draw(chat());
    assert.equal(between.shown(), undefined);
    frame.laidOut = true;
    assert.deepEqual(between.shown(), SHOWN);
    now.state = { kind: "finding" };
    assert.deepEqual([between.shown(), between.turns()], [undefined, undefined]);
  });

  it("is what the messages not yet shown are judged by, and none are read with no conversation or no terminal", () => {
    const { between, draw, now, asked } = made();
    assert.deepEqual(between.pending(), []);
    draw(chat());
    assert.equal(between.pending().length, 1);
    now.state = { kind: "finding" };
    assert.deepEqual(between.pending(), []);
    assert.deepEqual(asked, [["pending", "t1", SHOWN]]);
  });

  it("is followed by the menu only while the field holds the draft of the terminal the frame shows", () => {
    const { between, draw, now } = made("t1");
    draw(chat());
    assert.deepEqual(between.menuSeen(), { terminal: "t1", draft: "/he", caret: 3, now: 9 });
    now.held = "t0";
    assert.equal(between.menuSeen().terminal, undefined);
  });
});

describe("what takes the keyboard", () => {
  const CASES: readonly { when: string; model: Model; holder: KeyboardHolder }[] = [
    { when: "nothing else is shown", model: chat(), holder: "field" },
    { when: "a sub-agent is shown in place of the pane", model: chat(inPane("a")), holder: "pane" },
    { when: "the pane was opened for the sub-agent", model: chat(inPane("a", "a")), holder: "field" },
    { when: "a request is shown", model: chat({ ...inPane("a"), ...REQUESTED }), holder: "request" },
  ];
  for (const { when, model, holder } of CASES)
    it(`is the ${holder} when ${when}`, () => {
      const { between, draw, focused } = made();
      draw(model);
      between.focusHolder();
      assert.deepEqual(focused, [holder]);
    });

  it("is nothing before the first draw", () => {
    const { between, focused } = made();
    between.focusHolder();
    assert.deepEqual(focused, []);
  });
});

describe("a sub-agent chosen", () => {
  it("is told to the program and takes the keyboard at the press, before any draw shows it", () => {
    const { between, draw, sent, focused, frame } = made();
    draw(chat(inPane(undefined)));
    between.choose("a");
    assert.deepEqual(sent, [{ type: "subAgent", msg: { type: "choose", callId: "a" } }]);
    assert.deepEqual([frame.subAgent.shown, focused], ["a", ["pane"]]);
    between.choose(undefined);
    assert.deepEqual([frame.subAgent.shown, focused], [undefined, ["pane", "field"]]);
  });

  it("moves no keyboard when it is the one shown, or in a pane opened for one", () => {
    for (const model of [chat(inPane("a")), chat(inPane("a", "a"))]) {
      const { between, draw, sent, focused } = made();
      draw(model);
      between.choose(model.subAgent.pinned === undefined ? "a" : undefined);
      assert.deepEqual([sent.length, focused], [1, []]);
    }
  });

  it("is forgotten by the next draw, which shows what the program made of it", () => {
    const { between, draw, frame } = made();
    draw(chat(inPane(undefined)));
    between.choose("a");
    draw(chat(inPane(undefined)));
    assert.equal(frame.subAgent.shown, undefined);
  });
});

describe("the ask for the keyboard a draw sends", () => {
  const waiting = (picked: boolean): Model => chat({ keyboard: { ...initialModel.keyboard, due: 4, picked } });

  it("goes when what takes the keyboard was attached to a chat laid out, until it is over", () => {
    const { between, frame, draw, asks } = made();
    draw(waiting(false));
    frame.attach("field");
    assert.equal(between.askDrawn(), undefined);
    frame.laidOut = true;
    assert.equal(between.askDrawn(), 4);
    asks.made(4);
    assert.equal(between.askDrawn(), undefined);
  });

  it("waits while what takes the keyboard is not drawn, but not when a click made it and a conversation is shown", () => {
    const { between, frame, draw, now } = made();
    frame.laidOut = true;
    draw(waiting(false));
    assert.equal(between.askDrawn(), undefined);
    draw(waiting(true));
    now.state = { kind: "finding" };
    assert.equal(between.askDrawn(), undefined);
    now.state = CONVERSATION;
    assert.equal(between.askDrawn(), 4);
  });
});

describe("a field given the keyboard before it was drawn", () => {
  it("is settled from the draw that attaches it", () => {
    const { between, frame, draw, now } = made();
    const settled: boolean[] = [];
    now.settle = (here) => void settled.push(here);
    draw(chat());
    assert.equal(between.fieldUnsettled(), undefined);
    frame.attach("field");
    between.fieldUnsettled()?.(true);
    assert.deepEqual(settled, [true]);
    now.settle = undefined;
    assert.equal(between.fieldUnsettled(), undefined);
  });

  it("is not settled once a press or a draw has something else hold the keyboard", () => {
    const { between, frame, draw, now } = made();
    now.settle = () => assert.fail("the field was settled");
    draw(chat(inPane(undefined)));
    frame.attach("field");
    const beforePress = between.fieldUnsettled();
    assert.ok(beforePress !== undefined);
    between.choose("a");
    beforePress(true);
    draw(chat());
    frame.attach("field");
    const beforeDraw = between.fieldUnsettled();
    assert.ok(beforeDraw !== undefined);
    draw(chat());
    beforeDraw(true);
  });
});

describe("the frame", () => {
  it("says what the last draw attached and forgets it as the next begins, but not that it was laid out", () => {
    const { frame, draw } = made();
    draw(chat());
    frame.attach("pane");
    frame.mainArea = true;
    frame.laidOut = true;
    assert.equal(frame.holds("pane"), true);
    draw(chat());
    assert.deepEqual([frame.holds("pane"), frame.mainArea, frame.laidOut], [false, false, true]);
  });

  it("sends nothing before the first draw, and to the program the last draw was lent after it", () => {
    const { frame, draw, sent } = made();
    const msg: Msg = { type: "keyboard", msg: { type: "asked" } };
    frame.send(msg);
    draw(chat());
    frame.send(msg);
    assert.deepEqual(sent, [msg]);
  });
});
