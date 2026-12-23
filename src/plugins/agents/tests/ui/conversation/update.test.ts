// The root program's `update` as a table of messages: it imports no kit and no Herdr, so it runs on its own.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { AgentRequest, Turn } from "@herdr-ade/agent-port";
import type { ImageSource } from "#chat-view/images.ts";
import type { SessionState, ShownTerminal } from "#chat-view/session.ts";
import { initialModel, type Command, type Model, type Msg, type Seen } from "#ui/conversation/model.ts";
import { update } from "#ui/conversation/update.ts";

type Conversation = Extract<SessionState, { kind: "conversation" }>;

const source: ImageSource = { target: { terminal: "t1", machine: null, local: true }, transcript: "/work/one.jsonl" };
const turns: readonly Turn[] = [{ id: "turn-1", items: [], startedAt: 1, endedAt: 2, finished: true }];

/** A conversation as a session reports it; a test overrides what it varies. */
const conversation = (over: Partial<Conversation> = {}): Conversation => ({
  kind: "conversation",
  source,
  turns,
  epoch: 1,
  earlier: "none",
  notice: undefined,
  permissionLabel: undefined,
  shellPrefix: "!",
  ...over,
});

const shown = (over: Partial<ShownTerminal> = {}): ShownTerminal => ({
  terminal: "t1",
  machine: null,
  local: true,
  programKey: "claude",
  turn: 3,
  ...over,
});

const seen = (over: Partial<Seen> = {}): Seen => ({ shown: shown(), open: ["t1"], recheck: undefined, ...over });

/** Runs messages through `update` one by one; every command asked for is kept, in the order asked. */
function run(msgs: readonly Msg[], from: Model = initialModel) {
  let model = from;
  const models: Model[] = [];
  const commands: Command[][] = [];
  for (const msg of msgs) {
    const [next, asked] = update(model, msg);
    model = next;
    models.push(next);
    commands.push([...asked]);
  }
  return { model, models, commands };
}

const observe = (over: Partial<Extract<Command, { type: "observe" }>> = {}): Command => ({
  type: "observe",
  shown: shown(),
  open: ["t1"],
  ...over,
});

describe("what the session reports to the root program", () => {
  it("shows a conversation that arrives from the session", () => {
    const a = conversation();
    const { model, commands } = run([{ type: "sessionChanged", state: a }]);
    assert.notEqual(model, initialModel);
    assert.equal(model.session, a);
    // The message drawn before it held the keyboard, if the chat had it.
    assert.deepEqual(commands, [[{ type: "keyboard.viewLeft" }]]);
  });

  it("gives a new model for a change equal to the one shown, so the change is drawn once", () => {
    const first = run([{ type: "sessionChanged", state: conversation() }]).model;
    const { model } = run([{ type: "sessionChanged", state: conversation() }], first);
    assert.notEqual(model, first);
  });

  it("keeps the model for an observe answer equal to the state shown", () => {
    const first = run([{ type: "sessionChanged", state: conversation() }]).model;
    const { model, commands } = run([{ type: "sessionRead", state: conversation() }], first);
    assert.equal(model, first);
    assert.deepEqual(commands, [[]]);
  });

  it("shows the finding an observe answer brings", () => {
    const { model, commands } = run([{ type: "sessionRead", state: { kind: "finding" } }]);
    assert.deepEqual(model.session, { kind: "finding" });
    assert.deepEqual(commands, [[]]);
  });

  it("shows the conversation of an observe answer that holds other turns", () => {
    const first = run([{ type: "sessionChanged", state: conversation() }]).model;
    const other: readonly Turn[] = [...turns];
    const { model } = run([{ type: "sessionRead", state: conversation({ turns: other }) }], first);
    assert.notEqual(model, first);
    assert.equal((model.session as Conversation).turns, other);
  });
});

describe("what an observe answer changes in the session shown", () => {
  const first = run([{ type: "sessionChanged", state: conversation() }]).model;
  const rows: readonly [string, Partial<Conversation>][] = [
    ["another epoch", { epoch: 2 }],
    ["another state of the earlier turns", { earlier: "loading" }],
    ["a notice", { notice: "the follower stopped" }],
    ["a permission label", { permissionLabel: "plan" }],
    ["another shell prefix", { shellPrefix: "$" }],
    ["another source", { source: { ...source } }],
  ];
  for (const [title, over] of rows) {
    it(`is a new model for ${title}`, () => {
      assert.notEqual(run([{ type: "sessionRead", state: conversation(over) }], first).model, first);
    });
  }

  it("is a new model when the state changes kind", () => {
    assert.notEqual(run([{ type: "sessionRead", state: { kind: "finding" } }], first).model, first);
  });

  it("keeps the model for a message state read again with the same words", () => {
    const stopped: SessionState = { kind: "stopped", text: "Stopped", hint: "Open the chat again" };
    const shownStopped = run([{ type: "sessionRead", state: stopped }]).model;
    const again = run([{ type: "sessionRead", state: { ...stopped } }], shownStopped);
    assert.equal(again.model, shownStopped);
  });

  it("is a new model for a message state with other words", () => {
    const stopped: SessionState = { kind: "stopped", text: "Stopped", hint: "Open the chat again" };
    const shownStopped = run([{ type: "sessionRead", state: stopped }]).model;
    const other = run([{ type: "sessionRead", state: { ...stopped, hint: "Try later" } }], shownStopped);
    assert.notEqual(other.model, shownStopped);
  });
});

describe("what the terminal's reading asks the session to look at", () => {
  it("asks the session to observe the first reading", () => {
    const { model, commands } = run([{ type: "seen", seen: seen() }]);
    assert.deepEqual(model.seen, seen());
    assert.deepEqual(commands, [[observe()]]);
  });

  it("asks for nothing when the reading is the same again", () => {
    const first = run([{ type: "seen", seen: seen() }]).model;
    const { model, commands } = run([{ type: "seen", seen: seen() }], first);
    assert.equal(model, first);
    assert.deepEqual(commands, [[]]);
  });

  it("asks once when the terminal finishes another turn", () => {
    const first = run([{ type: "seen", seen: seen() }]).model;
    const { commands } = run([{ type: "seen", seen: seen({ shown: shown({ turn: 4 }) }) }], first);
    assert.deepEqual(commands, [[observe({ shown: shown({ turn: 4 }) })]]);
  });

  it("asks once when a terminal closes", () => {
    const first = run([{ type: "seen", seen: seen({ open: ["t1", "t2"] }) }]).model;
    const { commands } = run([{ type: "seen", seen: seen({ open: ["t1"] }) }], first);
    assert.deepEqual(commands, [[observe({ open: ["t1"] })]]);
  });

  it("asks with no terminal when the chat stops showing one", () => {
    const first = run([{ type: "seen", seen: seen() }]).model;
    const { commands } = run([{ type: "seen", seen: seen({ shown: undefined }) }], first);
    assert.deepEqual(commands, [[observe({ shown: undefined })]]);
  });

  const moved: readonly [string, Partial<ShownTerminal>][] = [
    ["its program", { programKey: "pi" }],
    ["its machine", { machine: "far", local: false }],
    ["where it runs", { local: false }],
  ];
  for (const [title, over] of moved) {
    it(`asks once when ${title} changes at the same address`, () => {
      const first = run([{ type: "seen", seen: seen() }]).model;
      const { commands } = run([{ type: "seen", seen: seen({ shown: shown(over) }) }], first);
      assert.deepEqual(commands, [[observe({ shown: shown(over) })]]);
    });
  }

  it("asks again when the session is due to be looked at, and not when it stops being due", () => {
    const first = run([{ type: "seen", seen: seen() }]).model;
    const due = run([{ type: "seen", seen: seen({ recheck: 1000 }) }], first);
    assert.deepEqual(due.commands, [[observe()]]);
    const settled = run([{ type: "seen", seen: seen({ recheck: undefined }) }], due.model);
    assert.notEqual(settled.model, due.model);
    assert.deepEqual(settled.commands, [[]]);
  });

  it("asks nothing for a reading that stays due", () => {
    const due = run([
      { type: "seen", seen: seen() },
      { type: "seen", seen: seen({ recheck: 1000 }) },
    ]);
    const again = run([{ type: "seen", seen: seen({ recheck: 1000 }) }], due.model);
    assert.equal(again.model, due.model);
    assert.deepEqual(again.commands, [[]]);
  });

  it("asks again for another due period, with no reading in between that found none", () => {
    const due = run([
      { type: "seen", seen: seen() },
      { type: "seen", seen: seen({ recheck: 1000 }) },
    ]);
    const next = run([{ type: "seen", seen: seen({ recheck: 31_000 }) }], due.model);
    assert.deepEqual(next.commands, [[observe()]]);
  });

  it("asks for a due period whose key is 0", () => {
    const first = run([{ type: "seen", seen: seen() }]).model;
    const { commands } = run([{ type: "seen", seen: seen({ recheck: 0 }) }], first);
    assert.deepEqual(commands, [[observe()]]);
  });
});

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

const read: Msg = { type: "request", msg: { type: "looked", terminal: "t1", request, current: "t1" } };

describe("a message of the request card", () => {
  it("is taken by the card's part of the program, which asks its commands", () => {
    const { model, commands } = run([read]);
    assert.deepEqual(model.request.shown?.request, request);
    assert.strictEqual(model.composer, initialModel.composer);
    assert.deepEqual(commands, [[{ type: "request.clearOwn" }]]);
    assert.deepEqual(model.keyboard, { asks: 2, due: 2, picked: false, endsAtAnotherPane: false });
  });

  it("asks for a read of the screen at each tick of a waiting agent, and keeps the model", () => {
    const watch: Msg = { type: "request", msg: { type: "watch", waiting: { terminal: "t1", turns } } };
    const asked = [{ type: "request.look", terminal: "t1", turns }];
    const ticks = run([watch, watch]);
    assert.strictEqual(ticks.model, initialModel);
    assert.deepEqual(ticks.commands, [asked, asked]);
  });

  it("takes the card's Esc for the whole chat in the same step, so the chat's own Esc does nothing for that press", () => {
    const card = run([{ type: "sessionChanged", state: conversation() }, read]).model;
    const escaped = run([{ type: "request", msg: { type: "key", key: "escape", turns, at: 5000 } }], card);
    assert.deepEqual(
      escaped.commands[0]?.map((command) => command.type),
      ["request.answer"],
    );
    const interrupting: Msg = {
      type: "composer",
      msg: {
        type: "escape",
        at: 5100,
        terminal: "t1",
        status: "working",
        menuOpen: false,
        fieldDrawn: true,
        entries: [],
        subAgentShown: false,
        pinned: false,
        stopping: false,
      },
    };
    assert.deepEqual(run([interrupting], escaped.model).commands, [[]]);
    assert.deepEqual(
      run([interrupting], card).commands[0]?.map((command) => command.type),
      ["composer.interrupt"],
    );
  });
});

describe("a message of the sub-agent's part", () => {
  const choose: Msg = { type: "subAgent", msg: { type: "choose", callId: "a" } };

  it("is taken by that part of the program, which asks its commands", () => {
    const { model, commands } = run([choose]);
    assert.equal(model.subAgent.shown, "a");
    assert.strictEqual(model.composer, initialModel.composer);
    assert.deepEqual(commands, [[{ type: "subAgent.open", callId: "a" }]]);
  });

  it("keeps the model when it changes nothing: the same choice, an answer, and a watch that read nothing", () => {
    const chosen = run([choose]).model;
    const after = run(
      [
        choose,
        { type: "subAgent", msg: { type: "answered", command: "subAgent.open", outcome: "done" } },
        { type: "subAgent", msg: undefined },
      ],
      chosen,
    );
    assert.strictEqual(after.model, chosen);
    assert.deepEqual(after.commands, [[], [], []]);
  });

  it("asks for an earlier page at a tick of a pinned pane that has not found its sub-agent, and keeps the model", () => {
    const pinned = run([{ type: "subAgent", msg: { type: "pin", callId: "a" } }]).model;
    const tick: Msg = { type: "subAgent", msg: { type: "watch", found: false, earlier: "available" } };
    const ticks = run([tick], pinned);
    assert.strictEqual(ticks.model, pinned);
    assert.deepEqual(ticks.commands, [[{ type: "subAgent.loadEarlier" }]]);
  });
});

describe("a command that failed", () => {
  it("changes nothing and asks for nothing", () => {
    const first = run([
      { type: "sessionChanged", state: conversation() },
      { type: "seen", seen: seen() },
    ]).model;
    const { model, commands } = run([{ type: "commandFailed", command: "observe", why: "the host refused" }], first);
    assert.equal(model, first);
    assert.deepEqual(commands, [[]]);
  });
});
