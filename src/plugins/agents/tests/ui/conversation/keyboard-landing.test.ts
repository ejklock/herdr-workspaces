// The keyboard on its way to the field: given to it, and not said by the field to be there, which Herdr may tell a frame
// later. When the root program starts and stops waiting for that, as tables over its `update` on frozen models, then
// where the keyboard ends when the field's placeholder changes meanwhile, through the mounted chat view, with each focus
// event on time and a draw late.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { AgentRequest } from "@herdr-ade/agent-port";
import { findNode } from "@herdr-ade/view-program/testing";
import type { SessionState } from "#chat-view/session.ts";
import { initialModel, type Model, type Msg } from "#ui/conversation/model.ts";
import { update } from "#ui/conversation/update.ts";
import type { PaneLook } from "#ui/own-pane/model.ts";
import { initialSubAgent } from "#ui/sub-agent/model.ts";
import {
  drawn,
  drawnOnce,
  drawnUntil,
  fields,
  holderOf,
  keyboard,
  layOut,
  listedPanes,
  listTerminals,
  resetBench,
  start,
  transcript,
  waitUntil,
} from "./bench-mounted.ts";
import {
  click,
  fieldOf,
  handlerOf,
  freshTerminal,
  idOf,
  listKey,
  openChat,
  quiet,
  says,
  type,
  type Chat,
} from "./card-driver.ts";
import { restingAgent } from "./resting-field.ts";
import { keyboardOnView, withSubAgentOpen } from "./sub-agent-driver.ts";
import { transcriptWithSubAgent, turnNaming } from "./sub-agent-transcript.ts";

const { takeKeyboard, endDraw } = await import("./bench-events.ts");
const { focus: paneFocus } = await import("./bench-herdr.ts");

afterEach(resetBench);

const NOW = 1_800_000_000_000;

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

/** A conversation whose one turn names the sub-agents given. */
const conversationNaming = (...callIds: readonly string[]): SessionState => ({
  kind: "conversation",
  source: { target: { terminal: "t1", machine: null, local: true }, transcript: "/work/one.jsonl" },
  turns: [turnNaming(...callIds)],
  epoch: 2,
  earlier: "none",
  notice: undefined,
  permissionLabel: undefined,
  shellPrefix: "!",
});

const unnaming = conversationNaming();

const freeze = <T>(value: T): T => {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const held of Object.values(value)) freeze(held);
  return value;
};

/** The model after the messages; each model given is frozen, so an update that writes into one throws. */
const after = (model: Model, ...msgs: readonly Msg[]): Model =>
  msgs.reduce((held, msg) => update(freeze(held), msg)[0], model);

const applied = (seq: number): Msg => ({ type: "keyboard", msg: { type: "applied", seq } });
const choose = (callId: string | undefined): Msg => ({ type: "subAgent", msg: { type: "choose", callId } });
const focused = (has: boolean): Msg => ({ type: "composer", msg: { type: "fieldFocused", focused: has } });
const cardShows: Msg = { type: "request", msg: { type: "looked", terminal: "t1", request, current: "t1" } };
const lookAt = (now: number): Msg => ({
  type: "look",
  scroll: restingAgent.scroll.look(),
  clocksDue: false,
  pane: {
    token: "this-copy",
    focused: undefined,
    before: undefined,
    likelyAt: undefined,
    chatPanes: [],
    claims: {},
    named: undefined,
    namedForOthers: [],
    terminalInNoPane: undefined,
    onScreen: true,
    now,
  } satisfies PaneLook,
});

/** A chat that shows a conversation, whose field takes the keyboard. */
const talking: Model = { ...initialModel, session: conversationNaming("a") };

/** A chat whose layout shows a sub-agent in the place given. */
const placing = (place: "chat" | "pane"): Model => ({
  ...talking,
  app: { ...talking.app, options: { subagents_view: place } },
});

/** A model that shows the sub-agent "a". */
const viewing = (model: Model): Model => ({ ...model, subAgent: { ...initialSubAgent, shown: "a" } });

/** The model once the opening's ask was applied: none waits, and the keyboard is on its way to the field. */
const onItsWay = (model: Model = talking): Model => after(model, applied(1));

/** The model once the field said it has the keyboard and the opening's ask was applied: none on its way. */
const arrived = (model: Model = talking): Model => after(model, focused(true), applied(1), focused(false));

const WAITING = { expiresAt: undefined };

describe("the keyboard on its way to the field", () => {
  const starts: readonly { readonly when: string; readonly from: Model; readonly msg: Msg }[] = [
    { when: "an ask is applied with the field as the holder and not focused", from: talking, msg: applied(1) },
    {
      when: "a press goes back to main from a view in place of the pane",
      from: arrived(viewing(placing("pane"))),
      msg: choose(undefined),
    },
    { when: "a press shows a sub-agent in the chat's own place", from: arrived(placing("chat")), msg: choose("a") },
  ];
  for (const { when, from, msg } of starts) {
    it(`starts when ${when}`, () => {
      assert.equal(from.keyboardLanding, undefined, "the keyboard was on its way before the message");
      assert.deepEqual(after(from, msg).keyboardLanding, WAITING);
    });
  }

  const stays: readonly { readonly when: string; readonly from: Model; readonly msgs: readonly Msg[] }[] = [
    { when: "the field already said it has the keyboard", from: talking, msgs: [focused(true), applied(1)] },
    { when: "the request card is the holder", from: talking, msgs: [cardShows, applied(2)] },
    { when: "the sub-agent's view is the holder", from: viewing(placing("pane")), msgs: [applied(1)] },
    { when: "the number applied is not the one waiting", from: talking, msgs: [applied(7)] },
    { when: "a choice changes nothing", from: arrived(), msgs: [choose(undefined)] },
    {
      when: "a press in place of the pane chooses a sub-agent the conversation does not name, whose view it moved the keyboard to",
      from: { ...arrived(placing("pane")), session: unnaming },
      msgs: [choose("a")],
    },
    {
      when: "a conversation leaves a sub-agent it does not name by itself",
      from: arrived(viewing(placing("chat"))),
      msgs: [{ type: "sessionChanged", state: unnaming }],
    },
    {
      when: "a conversation read leaves a view in place of the pane by itself",
      from: arrived(viewing(placing("pane"))),
      msgs: [{ type: "sessionRead", state: unnaming }],
    },
  ];
  for (const { when, from, msgs } of stays) {
    it(`does not start when ${when}`, () => {
      assert.equal(after(from, ...msgs).keyboardLanding, undefined);
    });
  }

  const ends: readonly { readonly when: string; readonly from: Model; readonly msgs: readonly Msg[] }[] = [
    { when: "the field says it has the keyboard", from: talking, msgs: [focused(true)] },
    { when: "a later ask is applied whose holder is the card", from: talking, msgs: [cardShows, applied(2)] },
    { when: "a press shows a sub-agent in place of the pane", from: placing("pane"), msgs: [choose("a")] },
  ];
  for (const { when, from, msgs } of ends) {
    it(`ends when ${when}`, () => {
      const waiting = onItsWay(from);
      assert.deepEqual(waiting.keyboardLanding, WAITING);
      assert.equal(after(waiting, ...msgs).keyboardLanding, undefined);
    });
  }

  it("keeps the model when the field says it does not have the keyboard", () => {
    const waiting = onItsWay();
    assert.deepEqual(waiting.keyboardLanding, WAITING);
    assert.strictEqual(after(waiting, focused(false)), waiting);
  });

  it("is given up at the first look that reaches 500 ms after the first one, and kept unchanged before", () => {
    // Looked at once before, so that a later look finds nothing else to change.
    const first = after(onItsWay(after(talking, lookAt(NOW))), lookAt(NOW));
    assert.deepEqual(first.keyboardLanding, { expiresAt: NOW + 500 });
    assert.strictEqual(after(first, lookAt(NOW)), first, "the look at once changed the model");
    assert.strictEqual(after(first, lookAt(NOW + 499)), first, "the look at 499 ms changed the model");
    assert.equal(after(first, lookAt(NOW + 500)).keyboardLanding, undefined);
  });

  it("is given up at a look before the first one, since the clock went back and would keep it for as long", () => {
    const first = after(onItsWay(), lookAt(NOW));
    assert.equal(after(first, lookAt(NOW - 1)).keyboardLanding, undefined);
  });

  it("keeps the model at a look while none is on its way", () => {
    const looked = after(arrived(), lookAt(NOW));
    assert.equal(looked.keyboardLanding, undefined);
    assert.strictEqual(after(looked, lookAt(NOW + 500)), looked);
  });
});

/** Something else of the window that takes the keyboard from the chat. */
const elsewhere = {};

/** The field's placeholder while the agent works. */
const STEERING = "Message Claude Code — Enter to steer, Ctrl+Enter to queue";

/** How long a field may take to say its new placeholder once the keyboard it was given went elsewhere. */
const REMADE_WITHIN_MS = 1500;

/** The keyboard is on the field the chat draws, which says the placeholder for the agent's status now. */
function endsOnTheDrawnField(chat: Chat): void {
  assert.equal(fieldOf(chat).placeholder, STEERING);
  assert.equal(keyboard.holder, holderOf(fieldOf(chat)), "the keyboard is not on the field the chat draws");
}

/** The mouse going down somewhere in the chat, as the frame given hears it. */
function pressChat(chat: Chat, frame = drawn(chat.view, chat.cx)): void {
  handlerOf(
    findNode(frame, (node) => idOf(node) === "chat-root"),
    "on_mouse_down",
  )({}, chat.cx);
}

/** Waits for one more look of the chat at the focus, which no draw is needed for. */
const lookedAtTheFocus = async (): Promise<void> => {
  const { reads } = paneFocus;
  await waitUntil(() => paneFocus.reads > reads, 2000);
};

/** The focus stands on another pane and comes back to the chat's, which leaves an ask that waits for a frame. */
async function arriveAtThePane(chat: Chat): Promise<void> {
  paneFocus.pane = "p2";
  await lookedAtTheFocus();
  await lookedAtTheFocus();
  const { notifies } = chat.cx;
  paneFocus.pane = "p1";
  await waitUntil(() => chat.cx.notifies > notifies, 2000);
}

/**
 * Draws the frame of the ask that waits with the focus already gone to another pane, running at once what it sets to run
 * right after, so that the give it asks for is refused.
 */
function refuseTheGive(chat: Chat): void {
  const { timer } = chat.cx;
  const { after: wait } = timer;
  const held: (() => void)[] = [];
  timer.after = (ms, handler) => {
    if (ms > 0) return wait(ms, handler);
    held.push(() => handler(chat.cx));
    return { cancel: () => undefined, is_done: () => false };
  };
  paneFocus.pane = "p2";
  chat.view.render(chat.cx);
  endDraw();
  for (let task = held.shift(); task !== undefined; task = held.shift()) task();
  timer.after = wait;
}

for (const events of ["on time", "a draw late"] as const) {
  /** Sends the focus events a draw late from now on, in the run that does; a case calls it once its chat stands ready. */
  const delayEvents = (): void => {
    keyboard.focusIsLate = events === "a draw late";
  };

  /** A chat at rest with the keyboard elsewhere. */
  const openAway = async (): Promise<Chat> => {
    const chat = await openChat();
    await quiet(chat);
    takeKeyboard(elsewhere);
    await quiet(chat);
    delayEvents();
    return chat;
  };

  /** The same, for a chat that holds pane p1 with the focus on it. */
  const openOnItsPane = async (): Promise<Chat> => {
    listedPanes.push({ pane: "p1", terminal: null, tab: "tab", mod: "chat-view", branch: null });
    paneFocus.pane = "p1";
    return openAway();
  };

  /** Clicks a chat at rest and draws until its field was given the keyboard, which the field may not have said yet. */
  async function givenByAClick(chat: Chat): Promise<void> {
    const field = fieldOf(chat);
    const { focuses } = field;
    pressChat(chat);
    await drawnOnce(chat.view, chat.cx, () => field.focuses > focuses);
  }

  describe(`a field made again as the keyboard lands on it, with the focus event ${events}`, () => {
    it("has the keyboard when the focus arrives at the chat's pane as the agent starts working", async () => {
      const chat = await openOnItsPane();
      await arriveAtThePane(chat);
      listTerminals([chat.terminal], "working");
      await drawnOnce(chat.view, chat.cx);
      await quiet(chat);
      endsOnTheDrawnField(chat);
    });

    it("has the keyboard when a click comes as the agent starts working", async () => {
      const chat = await openAway();
      // The frame pressed is one drawn before the status changed, so no draw sees the new status before the ask.
      const frame = drawn(chat.view, chat.cx);
      listTerminals([chat.terminal], "working");
      pressChat(chat, frame);
      await quiet(chat);
      endsOnTheDrawnField(chat);
    });

    const BACK = [
      { by: "a click on Back to main", press: (chat: Chat) => click(chat, "Back to main") },
      { by: "Esc", press: (chat: Chat) => listKey(chat, "escape") },
    ] as const;
    for (const { by, press } of BACK) {
      it(`has the keyboard after ${by} from a sub-agent viewed in place of the pane`, async () => {
        const chat = await withSubAgentOpen("pane");
        await drawnUntil(chat.view, chat.cx, () => keyboardOnView(chat));
        await quiet(chat);
        assert.notEqual(fieldOf(chat).placeholder, STEERING, "the return would not change the placeholder");
        delayEvents();
        press(chat);
        await quiet(chat);
        endsOnTheDrawnField(chat);
      });
    }

    it("leaves the keyboard on the chat's live field at a click on a pane opened for one sub-agent", async () => {
      const terminal = freshTerminal();
      listTerminals([terminal], "working");
      transcript.lines = transcriptWithSubAgent(2, 1);
      const from = fields.length;
      const chat = { ...start({ terminal, subAgent: "toolu_agent_1" }), terminal, from };
      layOut(chat.view, chat.cx);
      await drawnUntil(chat.view, chat.cx, () => says(drawn(chat.view, chat.cx), "reviewer"));
      await quiet(chat);
      takeKeyboard(elsewhere);
      await quiet(chat);
      delayEvents();

      pressChat(chat);
      await quiet(chat);
      assert.equal(keyboard.holder, holderOf(fieldOf(chat)), "the keyboard is not on the chat's live field");
    });

    it("has the keyboard when the arrival after a refused give comes as the agent starts working", async () => {
      const chat = await openOnItsPane();
      await arriveAtThePane(chat);
      refuseTheGive(chat);
      assert.equal(keyboard.holder, elsewhere, "the give was not refused");
      paneFocus.pane = "p1";
      await lookedAtTheFocus();
      await lookedAtTheFocus();
      listTerminals([chat.terminal], "working");
      await drawnOnce(chat.view, chat.cx);
      await quiet(chat);
      endsOnTheDrawnField(chat);
    });

    it("never takes the keyboard back from elsewhere, and still says the new placeholder in time", async () => {
      const chat = await openAway();
      await givenByAClick(chat);
      takeKeyboard(elsewhere);
      listTerminals([chat.terminal], "working");
      const changed = performance.now();
      await drawnUntil(chat.view, chat.cx, () => fieldOf(chat).placeholder === STEERING);
      const took = performance.now() - changed;
      assert.ok(took <= REMADE_WITHIN_MS, `the placeholder took ${took} ms`);
      await quiet(chat);
      assert.equal(keyboard.holder, elsewhere, "the chat took the keyboard back");
    });

    it("keeps the text typed while the keyboard lands and the placeholder changes", async () => {
      const chat = await openAway();
      await givenByAClick(chat);
      type(chat, "keep this");
      listTerminals([chat.terminal], "working");
      await quiet(chat);
      assert.equal(fieldOf(chat).text, "keep this");
      assert.equal(keyboard.holder, holderOf(fieldOf(chat)), "the keyboard is not on the field with the text");
    });
  });
}
