// What becomes of the sub-agent shown when the session changes: a conversation that does not name it leaves it for the
// main one, and the keyboard goes to the chat only if the sub-agent's view held it. Tables over the root `update`, on
// frozen models, then the same through the mounted chat view, with each focus event on time and a draw late.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Turn } from "@herdr-ade/agent-port";
import { findNode } from "@herdr-ade/view-program/testing";
import type { ImageSource } from "#chat-view/images.ts";
import type { SessionState } from "#chat-view/session.ts";
import { initialModel, type Command, type Model, type Msg } from "#ui/conversation/model.ts";
import { update } from "#ui/conversation/update.ts";
import type { PaneLook } from "#ui/own-pane/model.ts";
import { initialSubAgent } from "#ui/sub-agent/model.ts";
import { SUB_AGENT_MISSING } from "#ui/sub-agent/pinned.ts";
import {
  drawn,
  drawnOnce,
  drawnUntil,
  fields,
  focus as paneFocus,
  holderOf,
  keyboard,
  layOut,
  listedPanes,
  listTerminals,
  resetBench,
  start,
  transcript,
} from "./bench-mounted.ts";
import { bound } from "./bench-registry.ts";
import { fieldOf, freshTerminal, handlerOf, idOf, quiet, says, type Chat } from "./card-driver.ts";
import { longTranscript } from "./long-transcript.ts";
import { restingAgent } from "./resting-field.ts";
import { hasCard, keyboardOnView, subAgentShown, withSubAgentOpen } from "./sub-agent-driver.ts";
import { transcriptWithSubAgent } from "./sub-agent-transcript.ts";

type Conversation = Extract<SessionState, { kind: "conversation" }>;

const source: ImageSource = { target: { terminal: "t1", machine: null, local: true }, transcript: "/work/one.jsonl" };

/** One turn in which the main agent started the sub-agent of each call id. */
const turnNaming = (...callIds: readonly string[]): Turn => ({
  id: "turn-1",
  items: callIds.map((callId) => ({
    kind: "tool-call",
    id: `item-${callId}`,
    callId,
    name: "Agent",
    input: {},
    result: null,
    view: {
      kind: "agent",
      agentType: "reviewer",
      task: "review the parser",
      background: false,
      agentId: null,
      state: "running",
      toolUses: null,
      durationMs: null,
      summary: null,
    },
  })),
  startedAt: 1,
  endedAt: 2,
  finished: true,
});

const conversation = (turns: readonly Turn[], epoch = 1): Conversation => ({
  kind: "conversation",
  source,
  turns,
  epoch,
  earlier: "none",
  notice: undefined,
  permissionLabel: undefined,
  shellPrefix: "!",
});

const naming = conversation([turnNaming("a")]);
const another = conversation([turnNaming("b")], 2);
const empty = conversation([], 2);
const finding: SessionState = { kind: "finding" };
const stopped: SessionState = { kind: "stopped", text: "Stopped", hint: "" };

/** A chat that shows the sub-agent "a" of its conversation, three of whose turns were drawn. */
const viewing: Model = {
  ...initialModel,
  session: naming,
  subAgent: { ...initialSubAgent, shown: "a", turnsDrawn: 3 },
};

/** A pane opened for the sub-agent "a". */
const pinned: Model = { ...viewing, subAgent: { ...viewing.subAgent, pinned: "a" } };

const freeze = <T>(value: T): T => {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const held of Object.values(value)) freeze(held);
  return value;
};

/** Runs the messages over frozen models; the model reached, and every command asked for, in order. */
function run(from: Model, msgs: readonly Msg[]): { readonly model: Model; readonly commands: readonly Command[] } {
  let model = from;
  const commands: Command[] = [];
  for (const msg of msgs) {
    const [next, asked] = update(freeze(model), msg);
    model = next;
    commands.push(...asked);
  }
  return { model, commands };
}

const LEFT: readonly Command[] = [{ type: "subAgent.open", callId: undefined }, { type: "keyboard.viewLeft" }];

type Case = {
  readonly name: string;
  readonly from: Model;
  readonly states: readonly SessionState[];
  readonly shown: string | undefined;
  readonly turnsDrawn: number | undefined;
  readonly commands: readonly Command[];
};

const forgotten = { shown: undefined, turnsDrawn: undefined, commands: LEFT };
const kept = { shown: "a", turnsDrawn: 3, commands: [] };
const none = { shown: undefined, turnsDrawn: undefined, commands: [] };

const CASES: readonly Case[] = [
  { name: "leaves it for a conversation that does not name it", from: viewing, states: [another], ...forgotten },
  { name: "leaves it for a conversation with no turns", from: viewing, states: [empty], ...forgotten },
  {
    name: "keeps it for a conversation that names it",
    from: viewing,
    states: [conversation([turnNaming("a")])],
    ...kept,
  },
  {
    name: "keeps it after a reset whose conversation still names it",
    from: viewing,
    states: [conversation([turnNaming("a")], 2)],
    ...kept,
  },
  { name: "keeps it while the conversation is being found", from: viewing, states: [finding], ...kept },
  { name: "keeps it while the following is stopped", from: viewing, states: [stopped], ...kept },
  {
    name: "keeps it when the same conversation comes back",
    from: viewing,
    states: [finding, stopped, naming],
    ...kept,
  },
  { name: "keeps a pinned pane's, whatever the conversation names", from: pinned, states: [another], ...kept },
  { name: "asks nothing while none is shown", from: initialModel, states: [another], ...none },
  { name: "asks nothing more at the change after it was left", from: viewing, states: [another, empty], ...forgotten },
];

const otherPaneFocused: PaneLook = {
  token: "copy-1",
  focused: "p2",
  before: "p1",
  likelyAt: undefined,
  chatPanes: ["p1", "p2"],
  claims: {},
  named: undefined,
  namedForOthers: [],
  terminalInNoPane: undefined,
  now: 1_800_000_000_000,
};

const viewHeld: Msg = { type: "keyboard", msg: { type: "viewHeld" } };

describe("the sub-agent shown when the session changes", () => {
  for (const type of ["sessionChanged", "sessionRead"] as const) {
    for (const { name, from, states, shown, turnsDrawn, commands } of CASES) {
      it(`${name}, told by ${type}`, () => {
        const reached = run(
          from,
          states.map((state) => ({ type, state })),
        );
        assert.equal(reached.model.subAgent.shown, shown);
        assert.equal(reached.model.subAgent.turnsDrawn, turnsDrawn);
        assert.equal(reached.model.subAgent.pinned, from.subAgent.pinned);
        assert.deepEqual(reached.commands, commands);
      });
    }
  }

  it("leaves one chosen that the conversation does not name, and asks whether its view has the keyboard", () => {
    for (const from of [viewing, { ...viewing, subAgent: initialSubAgent }]) {
      const chosen = run(from, [{ type: "subAgent", msg: { type: "choose", callId: "nested" } }]);
      assert.equal(chosen.model.subAgent.shown, undefined);
      assert.deepEqual(chosen.commands, [{ type: "subAgent.open", callId: "nested" }, ...LEFT]);
    }
  });

  it("keeps one chosen that the conversation names, or while no conversation is held", () => {
    for (const session of [naming, finding]) {
      const from: Model = { ...viewing, session, subAgent: initialSubAgent };
      const chosen = run(from, [{ type: "subAgent", msg: { type: "choose", callId: "a" } }]);
      assert.equal(chosen.model.subAgent.shown, "a");
      assert.deepEqual(chosen.commands, [{ type: "subAgent.open", callId: "a" }]);
    }
  });

  it("keeps the model when a read says the conversation already held", () => {
    const [next, commands] = update(freeze(viewing), { type: "sessionRead", state: { ...naming } });
    assert.strictEqual(next, viewing);
    assert.deepEqual(commands, []);
  });

  it("asks for the keyboard when the view left had it, which another pane's focus ends", () => {
    const settled = run(viewing, [{ type: "keyboard", msg: { type: "applied", seq: 1 } }]).model;
    const holding: Model = { ...settled, ownPane: { own: "p1", proof: undefined, arrived: undefined } };
    const asked = run(holding, [viewHeld]);
    assert.deepEqual(asked.model.keyboard, { asks: 2, due: 2, picked: false, endsAtAnotherPane: true });
    assert.deepEqual(asked.commands, []);

    const looked = run(asked.model, [
      { type: "look", scroll: restingAgent.scroll.look(), clocksDue: false, pane: otherPaneFocused },
    ]);
    assert.equal(looked.model.keyboard.due, undefined);
  });

  it("leaves a click's ask a click's when the view left had the keyboard", () => {
    const clicked = run(viewing, [{ type: "keyboard", msg: { type: "asked" } }]).model;
    const asked = run(clicked, [viewHeld]).model;
    assert.deepEqual(asked.keyboard, { asks: 3, due: 3, picked: true, endsAtAnotherPane: false });
  });
});

const { takeKeyboard } = await import("./bench-events.ts");

/** Something else of the window that takes the keyboard from the chat. */
const elsewhere = {};

/** The field's placeholder while the agent is idle. */
const IDLE = "Ask anything. @ files, / commands";

const fieldHasKeyboard = (chat: Chat): boolean => keyboard.holder === holderOf(fieldOf(chat));

/** The terminal's agent starts another conversation, idle, and the chat is drawn until it shows it at rest. */
async function anotherConversation(chat: Chat): Promise<void> {
  bound.sessionId = "bench-2";
  transcript.lines = longTranscript(2);
  listTerminals([chat.terminal], "idle", 9);
  await drawnUntil(chat.view, chat.cx, () => hasCard(chat) && !subAgentShown(chat));
  await quiet(chat);
}

/** Counts the times any handle or field of the chat is given the keyboard from now on. */
function countGiven(chat: Chat): () => number {
  let handles = 0;
  for (const made of chat.cx.focusHandles) {
    const handle = made as unknown as { focus: () => void };
    const { focus } = handle;
    handle.focus = () => {
      handles += 1;
      focus();
    };
  }
  const fieldFocuses = (): number => fields.slice(chat.from).reduce((total, field) => total + field.focuses, 0);
  const before = fieldFocuses();
  return () => handles + fieldFocuses() - before;
}

/** A chat that views the sub-agent in place of the pane, at rest, with the keyboard on that view. */
async function viewingInPane(): Promise<Chat> {
  const chat = await withSubAgentOpen("pane");
  await drawnUntil(chat.view, chat.cx, () => keyboardOnView(chat));
  await quiet(chat);
  return chat;
}

for (const events of ["on time", "a draw late"] as const) {
  /** Sends the focus events a draw late from now on, in the run that does; a case calls it once its chat stands ready. */
  const delayEvents = (): void => {
    keyboard.focusIsLate = events === "a draw late";
  };

  describe(`another conversation while a sub-agent is viewed, with the focus event ${events}`, () => {
    afterEach(() => {
      resetBench();
      bound.sessionId = "bench";
    });

    it("gives the field the keyboard the sub-agent's view had, with the placeholder for the status now", async () => {
      const chat = await viewingInPane();
      delayEvents();
      await anotherConversation(chat);
      assert.ok(fieldHasKeyboard(chat), "the field the chat draws does not have the keyboard");
      assert.equal(fieldOf(chat).placeholder, IDLE);
    });

    it("leaves the keyboard elsewhere until a click in the chat", async () => {
      const chat = await viewingInPane();
      takeKeyboard(elsewhere);
      await quiet(chat);
      delayEvents();
      const given = countGiven(chat);
      await anotherConversation(chat);
      assert.equal(keyboard.holder, elsewhere);
      assert.equal(given(), 0, "the chat was given the keyboard");

      const root = findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "chat-root");
      handlerOf(root, "on_mouse_down")({}, chat.cx);
      await quiet(chat);
      assert.ok(fieldHasKeyboard(chat), "the click did not give the drawn field the keyboard");
    });

    it("leaves the keyboard elsewhere when the focus goes to another pane after the view left was read", async () => {
      listedPanes.push({ pane: "p1", terminal: null, tab: "tab", mod: "chat-view", branch: null });
      paneFocus.pane = "p1";
      const chat = await viewingInPane();
      delayEvents();

      // The person leaves for another pane just after the view says it holds the keyboard, and the frame that draws the
      // field follows at once, before the chat looks at the focus again.
      const view = keyboard.holder as unknown as { is_focused: () => boolean };
      const { is_focused } = view;
      const { notify } = chat.cx;
      view.is_focused = () => {
        const held = is_focused();
        view.is_focused = is_focused;
        paneFocus.pane = "p2";
        takeKeyboard(elsewhere);
        chat.cx.notify = () => {
          chat.cx.notify = notify;
          notify();
          queueMicrotask(() => void drawnOnce(chat.view, chat.cx));
        };
        return held;
      };
      await anotherConversation(chat);

      assert.equal(paneFocus.pane, "p2", "the view that was left was never read");
      assert.equal(keyboard.holder, elsewhere, "the chat the person left took the keyboard");
    });

    it("keeps the keyboard on the field when the sub-agent was viewed in the chat", async () => {
      const chat = await withSubAgentOpen("chat");
      await quiet(chat);
      assert.ok(fieldHasKeyboard(chat));
      delayEvents();
      await anotherConversation(chat);
      assert.ok(fieldHasKeyboard(chat), "the field lost the keyboard");
      assert.equal(fieldOf(chat).placeholder, IDLE);
    });

    it("keeps a pinned pane on its sub-agent, which it says is not in the conversation", async () => {
      const terminal = freshTerminal();
      listTerminals([terminal], "working");
      transcript.lines = transcriptWithSubAgent(2, 1);
      const from = fields.length;
      const chat = { ...start({ terminal, subAgent: "toolu_agent_1" }), terminal, from };
      layOut(chat.view, chat.cx);
      await drawnUntil(chat.view, chat.cx, () => says(drawn(chat.view, chat.cx), "reviewer"));
      await quiet(chat);
      delayEvents();

      bound.sessionId = "bench-2";
      transcript.lines = longTranscript(2);
      listTerminals([terminal], "idle", 9);
      await drawnUntil(chat.view, chat.cx, () => says(drawn(chat.view, chat.cx), SUB_AGENT_MISSING.headline));
      await quiet(chat);
      assert.equal(says(drawn(chat.view, chat.cx), SUB_AGENT_MISSING.headline), true);
      assert.equal(hasCard(chat), false);
    });
  });
}
