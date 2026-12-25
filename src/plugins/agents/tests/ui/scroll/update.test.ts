// How the chat follows its main scroll area, as tables of looks and session states: it imports no kit and no Herdr, so it
// runs on its own.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { ToolCallItem, Turn } from "@herdr-ade/agent-port";
import type { ImageSource } from "#chat-view/images.ts";
import type { PendingMessage } from "#chat-view/pending.ts";
import { AreaWatch } from "#chat-view/scroll.ts";
import type { SessionState } from "#chat-view/session.ts";
import {
  initialScroll,
  sentRowKey,
  type AreaLook,
  type ScrollLook,
  type ScrollModel,
  type ScrollMsg,
} from "#ui/scroll/model.ts";
import { arrived, updateScroll, type ScrollAround } from "#ui/scroll/update.ts";

type Conversation = Extract<SessionState, { kind: "conversation" }>;

const source: ImageSource = { target: { terminal: "t1", machine: null, local: true }, transcript: "/work/one.jsonl" };

const turn = (id: string, items: Turn["items"] = []): Turn => ({
  id,
  items,
  startedAt: 1,
  endedAt: 2,
  finished: true,
});

const turnsNamed = (...ids: string[]): Turn[] => ids.map((id) => turn(id));

const conversation = (over: Partial<Conversation> = {}): Conversation => ({
  kind: "conversation",
  source,
  turns: turnsNamed("a", "b", "c"),
  epoch: 1,
  earlier: "none",
  notice: undefined,
  permissionLabel: undefined,
  shellPrefix: "!",
  ...over,
});

const around = (over: Partial<ScrollAround> = {}): ScrollAround => ({
  laidOut: true,
  session: conversation(),
  subAgent: { pinned: undefined, shown: undefined },
  ...over,
});

const VIEWPORT = 400;

/** A look at an area 1000 px tall that stands at its end and stood there at the look before. */
const area = (over: Partial<AreaLook> = {}): AreaLook => ({
  offset: 600,
  viewport: VIEWPORT,
  content: 1000,
  before: { offset: 600, viewport: VIEWPORT, content: 1000 },
  tracked: true,
  ...over,
});

/** A tick's look with no pending message and no recheck due, over the area above. */
const tick = (over: Partial<ScrollLook> = {}): ScrollMsg => ({
  type: "look",
  look: {
    area: area(),
    subAgentArea: area({ tracked: false }),
    pending: [],
    recheckDue: false,
    dueBefore: false,
    nearDue: false,
    ...over,
  },
});

const look = (over: Partial<AreaLook> = {}): ScrollMsg => tick({ area: area(over) });

const scrolled = (over: Partial<ScrollModel> = {}): ScrollModel => ({
  ...initialScroll,
  pinned: false,
  jump: true,
  ...over,
});

/** A conversation whose second turn started the sub-agent `agent-1`. */
function withSubAgent(): Conversation {
  const item: ToolCallItem = {
    kind: "tool-call",
    id: "item-1",
    callId: "agent-1",
    name: "Agent",
    input: {},
    result: null,
    view: {
      kind: "agent",
      agentType: "explorer",
      task: "look around",
      background: false,
      agentId: null,
      state: "running",
      toolUses: null,
      durationMs: null,
      summary: null,
    },
  };
  return conversation({ turns: [turn("a"), turn("b", [item])] });
}

/** A scroll handle's numbers for an area that stands like this. */
const standing = (offset: number, content: number, viewport = VIEWPORT) => ({
  offset: () => ({ y: offset }),
  viewport_size: () => ({ height: viewport }),
  content_size: () => ({ height: content }),
});

/** The offset at which a content of this height is at its end. */
const end = (content: number): number => content - VIEWPORT;

/** What one sample decided: whether the button shows, and what was asked. */
const decided = (jump: boolean, scrollToNewest: boolean, askEarlier: boolean) => ({
  jump,
  scrollToNewest,
  askEarlier,
});

const nothing = decided(false, false, false);

/** One conversation's area, looked at sample by sample through the memory of the look before. */
function followed() {
  const watch = new AreaWatch();
  let model = initialScroll;
  let epoch = 1;
  return {
    sample(offset: number, content: number, { viewport = VIEWPORT, earlier = false } = {}) {
      const seen = watch.look(`conversation ${epoch}`, standing(offset, content, viewport));
      const session = conversation({ epoch, earlier: earlier ? "available" : "none" });
      const [next, commands] = updateScroll(model, tick({ area: seen }), around({ session }));
      const followed = next.scrollTo !== model.scrollTo;
      model = next;
      return decided(
        model.jump,
        followed,
        commands.some((command) => command.type === "scroll.loadEarlier"),
      );
    },
    press(): void {
      model = updateScroll(model, { type: "latest" }, around())[0];
    },
    replace(): void {
      epoch += 1;
      model = arrived(model, conversation({ epoch }), true)[0];
    },
    notDrawn(): void {
      watch.look(`conversation ${epoch}`, undefined);
    },
    pinned: (): boolean => model.pinned,
  };
}

describe("a look at the area while it follows the newest row", () => {
  it("has the next draw take it to the newest row when the content grew under it, with no command", () => {
    const [model, commands] = updateScroll(initialScroll, look({ content: 1300 }), around());
    assert.deepEqual(model.scrollTo, { target: "newest", seq: 1 });
    assert.deepEqual([model.pinned, model.jump], [true, false]);
    assert.deepEqual(commands, []);
  });

  it("shows the button once the person scrolled up, and the same look again changes nothing", () => {
    const [model, commands] = updateScroll(initialScroll, look({ offset: 200 }), around());
    assert.deepEqual([model.pinned, model.jump], [false, true]);
    assert.notEqual(model, initialScroll);
    assert.deepEqual(commands, []);
    const again = updateScroll(
      model,
      look({ offset: 200, before: { offset: 200, viewport: VIEWPORT, content: 1000 } }),
      around(),
    );
    assert.equal(again[0], model);
    assert.deepEqual(again[1], []);
  });

  it("follows again, and hides the button, once a look finds the area back at its end", () => {
    const [model, commands] = updateScroll(
      scrolled(),
      look({ before: { offset: 200, viewport: VIEWPORT, content: 1000 } }),
      around(),
    );
    assert.deepEqual([model.pinned, model.jump], [true, false]);
    assert.deepEqual(commands, []);
  });

  it("stays pinned when the area grew taller, which moves the offset up without the person", () => {
    const [model, commands] = updateScroll(
      initialScroll,
      look({ offset: 577, viewport: VIEWPORT + 23, content: 1100 }),
      around(),
    );
    assert.deepEqual([model.pinned, model.jump], [true, false]);
    assert.deepEqual(model.scrollTo, { target: "newest", seq: 1 });
    assert.deepEqual(commands, []);
  });
});

describe("the newest row followed sample by sample", () => {
  it("is followed from the start, with no button", () => {
    const chat = followed();
    assert.deepEqual(chat.sample(end(1000), 1000), nothing);
    assert.equal(chat.pinned(), true);
  });

  it("is not scrolled to while the person is scrolled up and the content grows", () => {
    const chat = followed();
    chat.sample(end(1000), 1000);
    chat.sample(300, 1000);
    assert.deepEqual(chat.sample(300, 1500), decided(true, false, false));
  });

  it("counts a view within a pixel of the end as at the end", () => {
    const chat = followed();
    chat.sample(end(1000), 1000);
    chat.sample(300, 1000);
    assert.equal(chat.sample(end(1000) - 1, 1000).jump, false);
  });

  it("is left once the person scrolls up, also while the area is taller than it was", () => {
    const chat = followed();
    chat.sample(end(1000), 1000);
    chat.sample(end(1000) - 23, 1000, { viewport: VIEWPORT + 23 });
    assert.equal(chat.sample(100, 1000, { viewport: VIEWPORT + 23 }).jump, true);
    assert.equal(chat.pinned(), false);
  });

  it("is not left for a move of less than a pixel up", () => {
    const chat = followed();
    chat.sample(end(1000), 1000);
    assert.equal(chat.sample(end(1000) - 0.4, 1300).scrollToNewest, true);
    assert.equal(chat.pinned(), true);
  });

  it("is followed again from a press of the button, whose next sample keeps the button hidden", () => {
    const chat = followed();
    chat.sample(end(1000), 1000);
    chat.sample(300, 1000);
    chat.press();
    assert.equal(chat.pinned(), true);
    assert.equal(chat.sample(300, 1000).jump, false);
  });

  it("starts over for another conversation: followed, and its first sample asks for no earlier turns", () => {
    const chat = followed();
    chat.sample(end(1000), 1000, { earlier: true });
    chat.sample(0, 1000, { earlier: true });
    chat.replace();
    assert.equal(chat.pinned(), true);
    assert.equal(chat.sample(0, 1000, { earlier: true }).askEarlier, false);
  });

  it("decides nothing before the area has a size", () => {
    const chat = followed();
    assert.deepEqual(chat.sample(0, 0, { viewport: 0, earlier: true }), nothing);
  });

  it("is judged against the last drawn sample after the area was out of sight", () => {
    const chat = followed();
    chat.sample(end(1000), 1000);
    chat.notDrawn();
    assert.equal(chat.sample(300, 1000).jump, true);
  });
});

describe("a look at the top of the area", () => {
  it("asks for earlier turns with the number there are, and changes nothing", () => {
    const from = scrolled();
    const [model, commands] = updateScroll(
      from,
      look({ offset: 0, before: { offset: 0, viewport: VIEWPORT, content: 1000 } }),
      around({ session: conversation({ earlier: "available" }) }),
    );
    assert.equal(model, from);
    assert.deepEqual(commands, [{ type: "scroll.loadEarlier", anchor: 3 }]);
  });

  it("asks for none on the first look at a conversation, or while none can be asked for", () => {
    const from = scrolled();
    const first = updateScroll(
      from,
      look({ offset: 0, before: undefined }),
      around({ session: conversation({ earlier: "available" }) }),
    );
    assert.deepEqual(first, [from, []]);
    const loading = updateScroll(
      from,
      look({ offset: 0, before: { offset: 0, viewport: VIEWPORT, content: 1000 } }),
      around({ session: conversation({ earlier: "loading" }) }),
    );
    assert.deepEqual(loading, [from, []]);
  });

  it("asks also within a few pixels of the top, and not one pixel further", () => {
    const chat = followed();
    chat.sample(end(1000), 1000, { earlier: true });
    assert.equal(chat.sample(8, 1000, { earlier: true }).askEarlier, true);
    assert.equal(chat.sample(9, 1000, { earlier: true }).askEarlier, false);
  });

  it("asks when the content is shorter than the area, to fill it", () => {
    const chat = followed();
    chat.sample(0, 300, { earlier: true });
    assert.equal(chat.sample(0, 300, { earlier: true }).askEarlier, true);
  });
});

describe("a look that is not taken", () => {
  const up = { offset: 200 };
  const rows: { why: string; msg: ScrollMsg; around: ScrollAround }[] = [
    { why: "the chat is not laid out", msg: look(up), around: around({ laidOut: false }) },
    { why: "no conversation is shown", msg: look(up), around: around({ session: { kind: "finding" } }) },
    {
      why: "a sub-agent's view stands in the area",
      msg: look(up),
      around: around({ session: withSubAgent(), subAgent: { pinned: undefined, shown: "agent-1" } }),
    },
    {
      why: "the pane was opened for a sub-agent",
      msg: look(up),
      around: around({ subAgent: { pinned: "agent-1", shown: "agent-1" } }),
    },
    { why: "the area is not the one drawn", msg: look({ ...up, tracked: false }), around: around() },
  ];
  for (const row of rows)
    it(`changes nothing and asks nothing while ${row.why}`, () => {
      const [model, commands] = updateScroll(initialScroll, row.msg, row.around);
      assert.equal(model, initialScroll);
      assert.deepEqual(commands, []);
    });

  it("is taken while the sub-agent chosen is one the conversation no longer names, whose view is not drawn", () => {
    const [model] = updateScroll(initialScroll, look(up), around({ subAgent: { pinned: undefined, shown: "gone" } }));
    assert.equal(model.jump, true);
  });
});

describe("a press of the button back", () => {
  it("follows again, hides the button and has the next draw show the newest row, with no command", () => {
    const [model, commands] = updateScroll(scrolled(), { type: "latest" }, around());
    assert.deepEqual([model.pinned, model.jump], [true, false]);
    assert.deepEqual(model.scrollTo, { target: "newest", seq: 1 });
    assert.deepEqual(commands, []);
  });

  it("asks anew at each press", () => {
    const [first] = updateScroll(scrolled(), { type: "latest" }, around());
    const [second] = updateScroll(first, { type: "latest" }, around());
    assert.deepEqual(second.scrollTo, { target: "newest", seq: 2 });
  });
});

/** The state after a first arrival of the turns `a` and `b` in epoch 1. */
const opened = (): ScrollModel => arrived(initialScroll, conversation({ turns: turnsNamed("a", "b") }), true)[0];

/** The state after the conversation of that epoch says these turns, in a chat laid out. */
const after = (from: ScrollModel, ids: string[], epoch = 1) =>
  arrived(from, conversation({ turns: turnsNamed(...ids), epoch }), true);

const enters = (commands: readonly { type: string }[]): number =>
  commands.filter((command) => command.type === "scroll.enter").length;

const started = (from: ScrollModel): ScrollModel => updateScroll(from, { type: "entranceStarted" }, around())[0];

describe("turns that arrive", () => {
  it("are none for the turns a conversation opens with", () => {
    const [model, commands] = arrived(initialScroll, conversation(), true);
    assert.deepEqual([...model.entering], []);
    assert.equal(enters(commands), 0);
  });

  it("make one entrance, asked once while it waits, and stay until it has started", () => {
    const [first, asked] = after(opened(), ["a", "b", "c"]);
    assert.deepEqual([...first.entering], ["c"]);
    assert.equal(first.entranceWaiting, true);
    assert.equal(enters(asked), 1);
    const [again, none] = after(first, ["a", "b", "c"]);
    assert.deepEqual([...again.entering], ["c"]);
    assert.equal(enters(none), 0);
    const [second, more] = after(again, ["a", "b", "c", "d"]);
    assert.deepEqual([...second.entering], ["c", "d"]);
    assert.equal(enters(more), 0);
  });

  it("are each of several that arrive together", () => {
    const [model] = after(opened(), ["a", "b", "c", "d"]);
    assert.deepEqual([...model.entering].sort(), ["c", "d"]);
  });

  it("ask no entrance when no id is new, and keep the turns seen as they are", () => {
    const from = opened();
    const [model, commands] = after(from, ["a", "b"]);
    assert.equal(model.arrivals, from.arrivals);
    assert.deepEqual([...model.entering], []);
    assert.equal(enters(commands), 0);
  });

  it("are drawn in place once the entrance has started", () => {
    const [waiting] = after(opened(), ["a", "b", "c"]);
    const [model, commands] = updateScroll(waiting, { type: "entranceStarted" }, around());
    assert.deepEqual([...model.entering], []);
    assert.equal(model.entranceWaiting, false);
    assert.deepEqual(commands, []);
    assert.deepEqual([...after(model, ["a", "b", "c"])[0].entering], []);
  });

  it("do not enter a second time, when a later one arrives", () => {
    const entered = started(after(opened(), ["a", "b", "c"])[0]);
    assert.deepEqual([...after(entered, ["a", "b", "c", "d"])[0].entering], ["d"]);
  });

  it("are none for turns an earlier page puts in front, or another conversation puts in place", () => {
    const [paged, asked] = after(opened(), ["x", "a", "b"], 2);
    assert.deepEqual([...paged.entering], []);
    assert.equal(enters(asked), 0);
    const [replaced] = after(paged, ["y", "z"], 3);
    assert.deepEqual([...replaced.entering], []);
    assert.deepEqual([...after(replaced, ["y", "z", "w"], 3)[0].entering], ["w"]);
  });

  it("are dropped while they wait, when another conversation takes their place", () => {
    const [waiting] = after(opened(), ["a", "b", "c"]);
    const [model, commands] = after(waiting, ["x", "y"], 2);
    assert.deepEqual([...model.entering], []);
    assert.equal(enters(commands), 0);
  });
});

/** A person who scrolled up and whose ask for earlier turns was made while there were two. */
const anchored = (): ScrollModel => {
  const up = updateScroll(opened(), look({ offset: 0 }), around())[0];
  return updateScroll(up, { type: "earlierAsked", anchor: 2 }, around())[0];
};

const earlierPage = conversation({ turns: turnsNamed("x", "y", "z", "a", "b"), epoch: 2 });

describe("the place kept when the session says its state again", () => {
  it("is the newest row while the area follows it, asked anew each time, with no command", () => {
    const first = opened();
    assert.deepEqual(first.scrollTo, { target: "newest", seq: 1 });
    const [second, commands] = after(first, ["a", "b"]);
    assert.deepEqual(second.scrollTo, { target: "newest", seq: 2 });
    assert.deepEqual(commands, []);
  });

  it("is left alone while the person is scrolled up", () => {
    const up = updateScroll(opened(), look({ offset: 200 }), around())[0];
    const [model, commands] = after(up, ["a", "b"]);
    assert.equal(model.scrollTo, up.scrollTo);
    assert.deepEqual(commands, []);
  });

  it("is the turn the person was at when earlier turns came in", () => {
    const from = anchored();
    const [model, commands] = arrived(from, earlierPage, true);
    assert.deepEqual(model.scrollTo, { target: 3, seq: 2 });
    assert.deepEqual(commands, []);
    assert.equal(model.anchor, undefined);
    assert.equal(model.pinned, false);
  });

  it("is the newest row for another conversation, which follows again", () => {
    const up = updateScroll(opened(), look({ offset: 200 }), around())[0];
    const [model] = after(up, ["x"], 2);
    assert.equal(model.pinned, true);
    assert.deepEqual(model.scrollTo, { target: "newest", seq: 2 });
  });

  it("keeps the turn asked from while the earlier turns load, and drops it once the load ends without them", () => {
    const loading = conversation({ turns: turnsNamed("a", "b"), earlier: "loading" });
    const [waiting] = arrived(anchored(), loading, true);
    assert.equal(waiting.anchor, 2);
    const [ended] = arrived(waiting, conversation({ turns: turnsNamed("a", "b"), earlier: "available" }), true);
    assert.equal(ended.anchor, undefined);
  });

  it("is followed again, with the button hidden, once no conversation is shown", () => {
    const up = updateScroll(opened(), look({ offset: 200 }), around())[0];
    const [model, commands] = arrived(up, { kind: "finding" }, true);
    assert.deepEqual([model.pinned, model.jump], [true, false]);
    assert.deepEqual(commands, []);
  });
});

describe("a chat that is not laid out", () => {
  it("asks for nothing as turns arrive or an earlier page comes in", () => {
    const from = opened();
    const [arriving, commands] = arrived(from, conversation({ turns: turnsNamed("a", "b", "c") }), false);
    assert.deepEqual(commands, []);
    assert.equal(arriving.entranceWaiting, false);
    assert.equal(arriving.scrollTo, from.scrollTo);
    const held = anchored();
    const [paged, asked] = arrived(held, earlierPage, false);
    assert.deepEqual(asked, []);
    assert.equal(paged.scrollTo, held.scrollTo);
  });
});

describe("a scroll the draw is to make", () => {
  it("is made once, however often the same one is drawn, and again for the next one", () => {
    const watch = new AreaWatch();
    assert.equal(watch.due(undefined), undefined);
    assert.equal(watch.due({ target: "newest", seq: 1 }), "newest");
    assert.equal(watch.due({ target: "newest", seq: 1 }), undefined);
    assert.equal(watch.due({ target: 3, seq: 2 }), 3);
    assert.equal(watch.due({ target: 3, seq: 2 }), undefined);
  });
});

describe("the draw a look asks to follow the newest row", () => {
  /** The model after one look at an area short of its end. */
  const askedOnce = (): ScrollModel => updateScroll(initialScroll, look({ content: 1300 }), around())[0];

  /** Where the look that asked found the area, short of its end. */
  const short = { offset: 600, viewport: VIEWPORT, content: 1300 };

  it("is asked once for where the area stands, however many looks find it there", () => {
    const model = askedOnce();
    const [next, commands] = updateScroll(model, look({ content: 1300, before: short }), around());
    assert.equal(next, model);
    assert.deepEqual(commands, []);
  });

  for (const [what, stands] of [
    ["offset", { offset: 650, content: 1300 }],
    ["viewport", { viewport: VIEWPORT - 20, content: 1300 }],
    ["content", { content: 1400 }],
  ] as const)
    it(`is asked again once the area stands at another ${what}`, () => {
      const [next] = updateScroll(askedOnce(), look({ before: short, ...stands }), around());
      assert.deepEqual(next.scrollTo, { target: "newest", seq: 2 });
    });

  it("is not asked for an area that stands at its end", () => {
    assert.equal(updateScroll(initialScroll, look(), around())[0], initialScroll);
  });

  it("is asked again where it was last asked, once the look before found the area at its end", () => {
    const rested = { offset: 600, viewport: VIEWPORT, content: 1000 };
    const [next] = updateScroll(askedOnce(), look({ content: 1300, before: rested }), around());
    assert.deepEqual(next.scrollTo, { target: "newest", seq: 2 });
  });

  it("is not asked, and the model is kept, at each look over an area still at its end", () => {
    const stays = { offset: 900, viewport: VIEWPORT, content: 1300 };
    let model = askedOnce();
    for (let tick = 0; tick < 3; tick += 1) {
      const [next, commands] = updateScroll(model, look({ ...stays, before: stays }), around());
      assert.equal(next, model);
      assert.deepEqual(commands, []);
      model = next;
    }
  });

  it("is asked each time an area grows to a height it had before it shrank", () => {
    const chat = followed();
    const asked = [
      // At its end; grown by 60; laid out at the new end; shrunk back; grown by 60 again.
      chat.sample(end(1000), 1000),
      chat.sample(end(1000), 1060),
      chat.sample(end(1060), 1060),
      chat.sample(end(1000), 1000),
      chat.sample(end(1000), 1060),
    ].map((sample) => sample.scrollToNewest);
    assert.deepEqual(asked, [false, true, false, false, true]);
  });
});

describe("whether the look before found the same due period", () => {
  it("is false at the first look of each period, also one that follows another at once, and true while it lasts", () => {
    const watch = new AreaWatch();
    const before = [undefined, 0, 0, 31_000, 31_000, undefined, 31_000].map((key) => watch.dueBefore(key));
    assert.deepEqual(before, [false, false, true, false, true, false, false]);
  });
});

const drawRecheck = [{ type: "scroll.drawRecheck" }];

/** The states of the chat a due recheck is asked in alike: its draw is wanted whatever the area shows. */
const RECHECKED: readonly (readonly [string, Partial<ScrollAround>, Partial<AreaLook>])[] = [
  ["a conversation followed at its end", {}, {}],
  ["a chat that is not laid out yet", { laidOut: false }, {}],
  ["a chat that draws something else in the area's place", {}, { tracked: false }],
  ["a session with no conversation", { session: { kind: "finding" } }, {}],
];

describe("a look that finds the session's recheck due", () => {
  for (const [name, state, seen] of RECHECKED)
    it(`asks for one draw and keeps the model, in ${name}`, () => {
      const msg = tick({ area: area(seen), recheckDue: true, dueBefore: false });
      const [next, commands] = updateScroll(initialScroll, msg, around(state));
      assert.equal(next, initialScroll);
      assert.deepEqual(commands, drawRecheck);
    });

  it("asks nothing while the look before found it due already", () => {
    assert.deepEqual(updateScroll(initialScroll, tick({ recheckDue: true, dueBefore: true }), around())[1], []);
  });

  it("asks nothing for a recheck that is not due", () => {
    for (const dueBefore of [false, true])
      assert.deepEqual(updateScroll(initialScroll, tick({ dueBefore }), around())[1], []);
  });
});

describe("a look that finds other turns near the screen", () => {
  it("asks for the draw that builds them and keeps the model", () => {
    const [next, commands] = updateScroll(initialScroll, tick({ nearDue: true }), around());
    assert.equal(next, initialScroll);
    assert.deepEqual(commands, [{ type: "scroll.drawNear" }]);
  });
});

const sent = (id: number, at = id * 1000): PendingMessage => ({
  id,
  at,
  text: `message ${id}`,
  files: [],
  baseline: undefined,
});

const awaits = (...sentAt: number[]) => [{ type: "scroll.awaitSent", sentAt }];

/** A state that holds the rows of the messages 1 and 2. */
const waiting = (): ScrollModel => updateScroll(initialScroll, tick({ pending: [sent(1), sent(2)] }), around())[0];

/** The two messages that bring the pending rows: a tick's look, and the reading taken before a draw. */
const BRINGS: readonly (readonly [string, (pending: readonly PendingMessage[]) => ScrollMsg])[] = [
  ["a tick's look", (pending) => tick({ pending })],
  ["the reading before a draw", (pending) => ({ type: "pending", pending })],
];

for (const [name, brought] of BRINGS)
  describe(`the rows of the messages sent but not yet shown, as ${name} brings them`, () => {
    it("keep the model and ask nothing while the same messages come in a new list", () => {
      const model = waiting();
      const [next, commands] = updateScroll(model, brought([sent(1), sent(2)]), around());
      assert.equal(next, model);
      assert.deepEqual(commands, []);
    });

    it("take a new row, which alone enters, and tell the session when each was sent", () => {
      const [next, commands] = updateScroll(started(waiting()), brought([sent(1), sent(2), sent(3)]), around());
      assert.deepEqual(next.pending, [sent(1), sent(2), sent(3)]);
      assert.deepEqual([...next.entering], [sentRowKey(sent(3))]);
      assert.deepEqual(commands, [...awaits(1000, 2000, 3000), { type: "scroll.enter" }]);
    });

    it("ask one entrance for the rows that come while one waits", () => {
      const [next, commands] = updateScroll(waiting(), brought([sent(1), sent(2), sent(3)]), around());
      assert.deepEqual([...next.entering], [sent(1), sent(2), sent(3)].map(sentRowKey));
      assert.equal(enters(commands), 0);
      assert.deepEqual([...started(next).entering], []);
    });

    it("drop a row that is gone and tell the session when those left were sent", () => {
      const model = waiting();
      const [next, commands] = updateScroll(model, brought([sent(2)]), around());
      assert.notEqual(next, model);
      assert.deepEqual(next.pending, [sent(2)]);
      assert.deepEqual(commands, awaits(2000));
    });

    it("tell the session of none once the last row is gone", () => {
      const [next, commands] = updateScroll(waiting(), brought([]), around());
      assert.deepEqual(next.pending, []);
      assert.deepEqual(commands, awaits());
    });

    it("have the next draw follow them while the area is at its newest row", () => {
      const model = waiting();
      assert.deepEqual(model.scrollTo, { target: "newest", seq: 1 });
      assert.deepEqual(updateScroll(model, brought([]), around())[0].scrollTo, { target: "newest", seq: 2 });
    });

    it("keep the model and ask nothing while there is none", () => {
      const [next, commands] = updateScroll(initialScroll, brought([]), around());
      assert.equal(next, initialScroll);
      assert.deepEqual(commands, []);
    });
  });

describe("the turn a sent message landed on", () => {
  /** A turn led by the person message with the text, started at the time. */
  const saying = (id: string, text: string, startedAt: number): Turn => ({
    ...turn(id, [{ kind: "person", id: `item-${id}`, body: [{ kind: "text", text }], images: [] }]),
    startedAt,
  });
  const landing = (text: string) =>
    arrived(
      started(updateScroll(opened(), { type: "pending", pending: [sent(1)] }, around())[0]),
      conversation({ turns: [...turnsNamed("a", "b"), saying("c", text, 2000)], epoch: 1 }),
      true,
    );

  it("takes the place of its row with no entrance of its own", () => {
    const [model, commands] = landing("message 1");
    assert.deepEqual([...model.entering], []);
    assert.ok(model.arrivals.seen.has("c"));
    assert.equal(enters(commands), 0);
  });

  it("enters when it says something else", () => {
    const [model, commands] = landing("another message");
    assert.deepEqual([...model.entering], ["c"]);
    assert.equal(enters(commands), 1);
  });
});

describe("the rows of a chat whose area does not follow them", () => {
  it("ask no draw to move it while the person is scrolled up, or before the chat is laid out", () => {
    const brought: ScrollMsg = { type: "pending", pending: [sent(1)] };
    assert.equal(updateScroll(scrolled(), brought, around())[0].scrollTo, undefined);
    assert.equal(updateScroll(initialScroll, brought, around({ laidOut: false }))[0].scrollTo, undefined);
    const up = tick({
      area: area({ offset: 200, before: { offset: 200, viewport: VIEWPORT, content: 1000 } }),
      pending: [sent(1)],
    });
    assert.equal(updateScroll(scrolled(), up, around())[0].scrollTo, undefined);
  });
});

describe("the rows of a look at a chat that shows no main area", () => {
  it("are taken before the chat is laid out and while the area is not the one drawn", () => {
    const [unlaid] = updateScroll(initialScroll, tick({ pending: [sent(1)] }), around({ laidOut: false }));
    assert.deepEqual(unlaid.pending, [sent(1)]);
    const hidden = tick({ area: area({ tracked: false }), pending: [sent(1)] });
    assert.deepEqual(updateScroll(initialScroll, hidden, around())[0].pending, [sent(1)]);
  });

  it("go with what the area's look asks, in one step", () => {
    const [model, commands] = updateScroll(
      initialScroll,
      tick({ area: area({ content: 1300 }), pending: [sent(1)] }),
      around(),
    );
    assert.equal(model.scrollTo?.target, "newest");
    assert.deepEqual(commands, [...awaits(1000), { type: "scroll.enter" }]);
  });
});
