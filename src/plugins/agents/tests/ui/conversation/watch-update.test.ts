// The terminal the card acts for, and what the root program makes of a tick's look, which carries only what the host says
// now (what the field holds, the app's lists, the time), for the completion menu, for the request card and the running
// pill, and for a pane opened for a sub-agent. Then the one tick a copy wants, and what its look reads.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Turn } from "@herdr-ade/agent-port";
import type { TickSub } from "@herdr-ade/view-program";
import type { SessionState } from "#chat-view/session.ts";
import type { AgentRow, Status, StatusLists } from "#chat-view/state.ts";
import { initialModel, type FieldNow, type Model, type Msg, type SeenRow } from "#ui/conversation/model.ts";
import { OFF_SCREEN_LOOK_MS, ON_SCREEN_LOOK_MS, type ConversationHost } from "#ui/conversation/program.ts";
import { cardTerminalOf, menuSeenOf, shownTerminal } from "#ui/conversation/target.ts";
import { update } from "#ui/conversation/update.ts";
import { lookWith, programDrawnBy, restingAgent } from "./resting-field.ts";

const row = (address: string): SeenRow => ({ address, status: "idle", program: undefined });

const CONVERSATION: Extract<SessionState, { kind: "conversation" }> = {
  kind: "conversation",
  source: { target: { machine: null, local: true }, transcript: "/t.jsonl" },
  turns: [],
  epoch: 0,
  earlier: "available",
  notice: undefined,
  permissionLabel: undefined,
  shellPrefix: undefined,
} as unknown as Extract<SessionState, { kind: "conversation" }>;

/** A chat of the terminal, whose app lists it, that is laid out and shows a conversation. */
const chatOf = (terminal: string | undefined, over: Partial<Model> = {}): Model => ({
  ...initialModel,
  terminal,
  laidOut: true,
  session: CONVERSATION,
  app: { ...initialModel.app, row: terminal === undefined ? undefined : row(terminal) },
  ...over,
});

describe("the terminal the card acts for", () => {
  const CASES: readonly { when: string; model: Model; held: string | undefined; shown?: string; card?: string }[] = [
    { when: "the field was never filled", model: chatOf("t1"), held: undefined, shown: "t1", card: "t1" },
    {
      when: "the field holds the draft of the terminal shown",
      model: chatOf("t1"),
      held: "t1",
      shown: "t1",
      card: "t1",
    },
    {
      when: "the field still holds another terminal's draft",
      model: chatOf("t2"),
      held: "t1",
      shown: "t2",
      card: "t1",
    },
    { when: "the pane names no terminal", model: chatOf(undefined), held: undefined },
    {
      when: "the app lists no such terminal",
      model: chatOf("t1", { app: initialModel.app }),
      held: undefined,
    },
    { when: "the machines were never listed, for one of another core", model: chatOf("core/t1"), held: undefined },
    {
      when: "the machines are listed, for one of another core",
      model: chatOf("core/t1", { local: ["core"] }),
      held: undefined,
      shown: "core/t1",
      card: "core/t1",
    },
  ];
  for (const { when, model, held, shown, card } of CASES)
    it(`is ${card ?? "none"} when ${when}`, () => {
      assert.equal(shownTerminal(model)?.terminal, shown);
      assert.equal(cardTerminalOf(model, held), card);
    });
});

const field = (over: Partial<FieldNow> = {}): FieldNow => ({
  held: "t1",
  text: "/he",
  caret: 3,
  shell: false,
  now: 7,
  ...over,
});

describe("what the completion menu follows", () => {
  const at = { shown: "t1", conversation: true };

  it("is the field's text and caret, for the terminal shown", () => {
    assert.deepEqual(menuSeenOf(at, field()), { terminal: "t1", draft: "/he", caret: 3, now: 7 });
  });

  it("is no terminal while the field holds none, or another's draft, or no conversation is drawn", () => {
    assert.equal(menuSeenOf(at, field({ held: undefined })).terminal, undefined);
    assert.equal(menuSeenOf(at, field({ held: "t2" })).terminal, undefined);
    assert.equal(menuSeenOf({ ...at, conversation: false }, field()).terminal, undefined);
  });

  it("is no text while a shell command is typed, which a slash starts a path in", () => {
    assert.equal(menuSeenOf(at, field({ shell: true })).draft, "");
    assert.equal(menuSeenOf(at, field({ shell: true, held: "t2" })).draft, "/he");
  });

  it("reaches the menu at a tick with the terminal the model shows", () => {
    const tick: Msg = lookWith({ field: field() });
    const [followed] = update(chatOf("t1"), tick);
    assert.notStrictEqual(followed, chatOf("t1"));
    assert.deepEqual(
      update(chatOf("t1"), tick)[0].composer,
      update(chatOf("t1"), {
        type: "composer",
        msg: { type: "menuFollow", seen: { terminal: "t1", draft: "/he", caret: 3, now: 7 } },
      })[0].composer,
    );
    const elsewhere = chatOf("t2");
    assert.deepEqual(
      update(elsewhere, tick)[0].composer,
      update(elsewhere, {
        type: "composer",
        msg: { type: "menuFollow", seen: { terminal: undefined, draft: "/he", caret: 3, now: 7 } },
      })[0].composer,
    );
  });
});

const agent = (address: string, status: Status): AgentRow => ({
  address,
  tab: "tab-1",
  status,
  focused: false,
  program: { name: "Claude Code" },
});

const listing = (...agents: AgentRow[]): StatusLists => ({
  agents,
  panes: [],
  terminals: agents.map(({ address }) => ({ address })),
});

const agentTick = (lists: StatusLists, held?: string): Msg => lookWith({ agent: { held, lists, at: 1000 } });

describe("a look at the agent's status", () => {
  const TURNS = [{ id: "turn-1" }] as unknown as readonly Turn[];
  const talking = (terminal: string): Model => chatOf(terminal, { session: { ...CONVERSATION, turns: TURNS } });

  it("asks for a read of the screen of the agent that waits, with the conversation's turns", () => {
    const [next, commands] = update(talking("t1"), agentTick(listing(agent("t1", "blocked"))));
    assert.deepEqual(commands, [{ type: "request.look", terminal: "t1", turns: TURNS }]);
    assert.equal(next.pill.status, "blocked");
  });

  it("looks at the terminal whose draft the field holds, not at the one just shown", () => {
    const lists = listing(agent("t1", "blocked"), agent("t2", "working"));
    const [next, commands] = update(talking("t2"), agentTick(lists, "t1"));
    assert.deepEqual(commands, [{ type: "request.look", terminal: "t1", turns: TURNS }]);
    assert.equal(next.pill.status, "blocked");
  });

  it("asks for no read of an agent that does not wait, nor with no conversation or no terminal", () => {
    const waits = listing(agent("t1", "blocked"));
    const silent: readonly (readonly [Model, StatusLists])[] = [
      [talking("t1"), listing(agent("t1", "working"))],
      [chatOf("t1", { session: { kind: "no-conversation" } }), waits],
      [chatOf(undefined), waits],
    ];
    for (const [model, lists] of silent) assert.deepEqual(update(model, agentTick(lists))[1], []);
  });

  it("follows the status for the pill with no conversation too, whose mark is then hidden", () => {
    const model = chatOf("t1", { session: { kind: "no-conversation" } });
    const [next] = update(model, agentTick(listing(agent("t1", "working"))));
    assert.equal(next.pill.status, "working");
    assert.deepEqual(next.pill.mark, { kind: "hidden" });
  });

  it("takes the card away once the agent no longer waits", () => {
    const shown = { terminal: "t1", request: {}, choice: {} } as unknown as NonNullable<Model["request"]["shown"]>;
    const model = { ...talking("t1"), request: { ...initialModel.request, shown } };
    assert.equal(update(model, agentTick(listing(agent("t1", "working"))))[0].request.shown, undefined);
  });

  it("keeps the model when it finds what the last one found", () => {
    const tick = agentTick(listing(agent("t1", "working")));
    const [held] = update(talking("t1"), tick);
    assert.strictEqual(update(held, tick)[0], held);
  });
});

describe("a look in a pane opened for a sub-agent", () => {
  const tick: Msg = lookWith();
  const pinnedTo = (callId: string | undefined, over: Partial<typeof CONVERSATION> = {}): Model => ({
    ...chatOf("t1", { session: { ...CONVERSATION, ...over } }),
    subAgent: { ...initialModel.subAgent, shown: callId, pinned: callId },
  });

  it("asks for the earlier turns while the loaded ones do not name it and there are some", () => {
    assert.deepEqual(update(pinnedTo("call-1"), tick)[1], [{ type: "subAgent.loadEarlier" }]);
  });

  it("asks for nothing once the start was read, while a page is, or with no conversation", () => {
    assert.deepEqual(update(pinnedTo("call-1", { earlier: "beginning" }), tick)[1], []);
    assert.deepEqual(update(pinnedTo("call-1", { earlier: "loading" }), tick)[1], []);
    const none = { ...pinnedTo("call-1"), session: { kind: "no-conversation" } } as Model;
    assert.deepEqual(update(none, tick), [none, []]);
    assert.deepEqual(update(pinnedTo(undefined), tick)[1], []);
  });
});

describe("the tick a copy wants", () => {
  const source = { kind: "source" };
  const { subscriptions } = programDrawnBy({
    ...restingAgent,
    session: source,
    composer: source,
    field: source,
  } as unknown as ConversationHost);
  const ticks = (model: Model): TickSub<Msg>[] => subscriptions(model).filter((sub) => sub.kind === "tick");
  /** Each tick the model wants: how often it looks, and what its look read beside the scroll and the panes. */
  const ticksOf = (model: Model): (readonly [number, ...string[]])[] =>
    ticks(model).map(({ ms, toMsg }) => {
      const msg = toMsg();
      assert.ok(msg?.type === "look");
      return [ms, ...["field", "agent"].filter((read) => read in msg)];
    });
  const laidOut = { ...initialModel, laidOut: true };
  const pinned = { ...initialModel.subAgent, shown: "call-1", pinned: "call-1" };

  it("is one on screen, that reads the field and the agents, in a pane opened for a sub-agent too", () => {
    assert.deepEqual(ticksOf(laidOut), [[ON_SCREEN_LOOK_MS, "field", "agent"]]);
    assert.deepEqual(ticksOf({ ...laidOut, subAgent: pinned }), [[ON_SCREEN_LOOK_MS, "field", "agent"]]);
  });

  it("reads no list of the app before the copy is laid out", () => {
    assert.deepEqual(ticksOf(initialModel), [[ON_SCREEN_LOOK_MS, "field"]]);
    assert.deepEqual(ticksOf({ ...initialModel, onScreen: false }), [[OFF_SCREEN_LOOK_MS]]);
  });

  it("is one off screen, less often, that reads no field", () => {
    assert.deepEqual(ticksOf({ ...laidOut, onScreen: false }), [[OFF_SCREEN_LOOK_MS, "agent"]]);
    assert.deepEqual(ticksOf({ ...laidOut, onScreen: false, subAgent: pinned }), [[OFF_SCREEN_LOOK_MS, "agent"]]);
  });

  // A tick that runs keeps what it reads and how often while its key stays.
  it("has another name for each way to look, so that a change of way starts the new one", () => {
    const ways = [true, false].flatMap((onScreen) => [true, false].map((out) => ({ onScreen, laidOut: out })));
    assert.equal(
      new Set(ways.flatMap((way) => ticks({ ...initialModel, ...way }).map(({ key }) => key))).size,
      ways.length,
    );
  });
});
