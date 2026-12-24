// The sub-agent state's `update`: which sub-agent the chat shows, the one a pane was opened for alone and how many of its
// turns were drawn, and what each message asks of the host.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { EarlierState } from "../../../src/chat-view/session.ts";
import type { AreaLook, ScrollIntent } from "../../../src/ui/scroll/model.ts";
import { initialSubAgent, type SubAgentModel, type SubAgentMsg } from "../../../src/ui/sub-agent/model.ts";
import { updateSubAgent } from "../../../src/ui/sub-agent/update.ts";

const model = (over: Partial<SubAgentModel> = {}): SubAgentModel => ({ ...initialSubAgent, ...over });

/** A model that stays the same object and asks for nothing. */
function unmoved(before: SubAgentModel, msg: SubAgentMsg): void {
  const [after, commands] = updateSubAgent(before, msg);
  assert.strictEqual(after, before);
  assert.deepEqual(commands, []);
}

describe("a choice of the conversation to show", () => {
  it("is ignored by a pane opened for a sub-agent, whether another is chosen or the main agent", () => {
    const pinned = model({ shown: "a", pinned: "a", turnsDrawn: 2 });
    unmoved(pinned, { type: "choose", callId: "b" });
    unmoved(pinned, { type: "choose", callId: undefined });
  });

  it("is ignored when it is the one shown, a sub-agent's or the main agent's", () => {
    unmoved(model({ shown: "a", turnsDrawn: 2 }), { type: "choose", callId: "a" });
    unmoved(initialSubAgent, { type: "choose", callId: undefined });
  });

  it("of another sub-agent resets the turns drawn and asks to open it, and for no keyboard", () => {
    const [after, commands] = updateSubAgent(model({ shown: "a", turnsDrawn: 2 }), { type: "choose", callId: "b" });
    assert.deepEqual(after, model({ shown: "b" }));
    assert.deepEqual(commands, [{ type: "subAgent.open", callId: "b" }]);
  });

  it("of the main agent leaves the sub-agent and asks to open the main conversation", () => {
    const [after, commands] = updateSubAgent(model({ shown: "a", turnsDrawn: 2 }), {
      type: "choose",
      callId: undefined,
    });
    assert.deepEqual(after, initialSubAgent);
    assert.deepEqual(commands, [{ type: "subAgent.open", callId: undefined }]);
  });
});

describe("the sub-agent the pane's props name", () => {
  it("is both the one shown and the one the pane is pinned to", () => {
    const [after, commands] = updateSubAgent(initialSubAgent, { type: "pin", callId: "a" });
    assert.deepEqual(after, model({ shown: "a", pinned: "a" }));
    assert.deepEqual(commands, []);
  });

  it("changes nothing when the props name none", () => {
    unmoved(initialSubAgent, { type: "pin", callId: undefined });
  });
});

describe("the Open in pane button of a sub-agent's view", () => {
  it("asks for one split naming that sub-agent, and changes nothing shown", () => {
    const before = model({ shown: "a", turnsDrawn: 2 });
    const [after, commands] = updateSubAgent(before, { type: "paneButton", callId: "a" });
    assert.strictEqual(after, before);
    assert.deepEqual(commands, [{ type: "subAgent.openInPane", callId: "a" }]);
  });
});

describe("what a command of the sub-agent answers", () => {
  const rows = [
    ["subAgent.open", "done"],
    ["subAgent.open", "failed"],
    ["subAgent.loadEarlier", "done"],
    ["subAgent.loadEarlier", "failed"],
    ["subAgent.openInPane", "done"],
    ["subAgent.openInPane", "failed"],
    ["subAgent.openInPane", "skipped"],
  ] as const;
  for (const [command, outcome] of rows)
    it(`changes nothing and asks nothing: ${command} ${outcome}`, () => {
      unmoved(model({ shown: "a", turnsDrawn: 2 }), { type: "answered", command, outcome });
    });
});

describe("the turns of the sub-agent drawn", () => {
  it("change nothing while they are as many as drawn before", () => {
    unmoved(model({ shown: "a", turnsDrawn: 2 }), { type: "drawn", turns: 2 });
  });

  const followed: [string, number | undefined, number][] = [
    ["are drawn for the first time, none yet", undefined, 0],
    ["grow by one", 2, 3],
    ["are fewer, as after the transcript is read anew", 2, 1],
  ];
  for (const [name, before, turns] of followed)
    it(`ask the next draw for the newest row, and no command, when they ${name}`, () => {
      const [after, commands] = updateSubAgent(model({ shown: "a", turnsDrawn: before }), { type: "drawn", turns });
      assert.deepEqual(after, model({ shown: "a", turnsDrawn: turns, scrollTo: { target: "newest", seq: 1 } }));
      assert.deepEqual(commands, []);
    });

  it("number each scroll after the last, also once another sub-agent is chosen", () => {
    const [first] = updateSubAgent(model({ shown: "a" }), { type: "drawn", turns: 2 });
    const [chosen] = updateSubAgent(first, { type: "choose", callId: "b" });
    const [second] = updateSubAgent(chosen, { type: "drawn", turns: 2 });
    assert.deepEqual([first.scrollTo?.seq, chosen.scrollTo?.seq, second.scrollTo?.seq], [1, 1, 2]);
  });

  it("ask a pane opened for a sub-agent to open none, at its first draw and as they grow", () => {
    const [pinned, atPin] = updateSubAgent(initialSubAgent, { type: "pin", callId: "a" });
    const [first, atFirst] = updateSubAgent(pinned, { type: "drawn", turns: 0 });
    const [grown, atGrowth] = updateSubAgent(first, { type: "drawn", turns: 3 });
    assert.deepEqual([atPin, atFirst, atGrowth], [[], [], []]);
    assert.deepEqual([first.scrollTo?.seq, grown.scrollTo?.seq], [1, 2]);
  });
});

describe("a look at the area of the sub-agent shown", () => {
  const STANDS = { offset: 600, viewport: 400, content: 1000 };
  const NEWEST: ScrollIntent = { target: "newest", seq: 4 };
  const shown = model({ shown: "a", turnsDrawn: 1, scrollTo: { target: "newest", seq: 3 } });
  const look = (over: Partial<AreaLook> = {}): SubAgentMsg => ({
    type: "look",
    area: { ...STANDS, before: STANDS, tracked: true, ...over },
  });

  it("asks the next draw for the newest row when the rows grew with no new turn", () => {
    const [after, commands] = updateSubAgent(shown, look({ content: 1300 }));
    assert.deepEqual(after.scrollTo, NEWEST);
    assert.equal(after.following, true);
    assert.deepEqual(commands, []);
  });

  it("asks once for where the area stands, and again once it grew more", () => {
    const [asked] = updateSubAgent(shown, look({ content: 1300 }));
    const short = { ...STANDS, content: 1300 };
    unmoved(asked, look({ content: 1300, before: short }));
    const [again] = updateSubAgent(asked, look({ content: 1500, before: short }));
    assert.equal(again.scrollTo?.seq, 5);
  });

  it("stops following once the person scrolls up, and leaves the place as the rows and the turns grow", () => {
    const [left] = updateSubAgent(shown, look({ offset: 300 }));
    assert.equal(left.following, false);
    const up = { ...STANDS, offset: 300 };
    unmoved(left, look({ ...up, content: 1300, before: up }));
    const [grown] = updateSubAgent(left, { type: "drawn", turns: 2 });
    assert.equal(grown.turnsDrawn, 2);
    assert.deepEqual(grown.scrollTo, shown.scrollTo);
  });

  it("follows again once the person is back at the end, and at another sub-agent", () => {
    const [left] = updateSubAgent(shown, look({ offset: 300 }));
    const [back] = updateSubAgent(left, look({ before: { ...STANDS, offset: 300 } }));
    assert.equal(back.following, true);
    const [other] = updateSubAgent(left, { type: "choose", callId: "b" });
    assert.equal(other.following, true);
  });

  it("changes nothing at the end, over an area not drawn or with no size, or before the view's first draw", () => {
    unmoved(shown, look());
    unmoved(shown, look({ content: 1300, tracked: false }));
    unmoved(shown, look({ offset: 0, viewport: 0, content: 0 }));
    unmoved({ ...shown, turnsDrawn: undefined }, look({ offset: 300, content: 1300 }));
  });
});

describe("a tick of the watch over a pane opened for a sub-agent", () => {
  const rows: [boolean, EarlierState, boolean][] = [
    [true, "none", false],
    [true, "available", false],
    [true, "loading", false],
    [true, "beginning", false],
    [false, "none", false],
    [false, "available", true],
    [false, "loading", false],
    [false, "beginning", false],
  ];
  for (const [found, earlier, asks] of rows)
    it(`${asks ? "asks" : "does not ask"} for an earlier page when the sub-agent is ${found ? "" : "not "}found and earlier turns are "${earlier}"`, () => {
      const before = model({ shown: "a", pinned: "a" });
      const [after, commands] = updateSubAgent(before, { type: "watch", found, earlier });
      assert.strictEqual(after, before);
      assert.deepEqual(commands, asks ? [{ type: "subAgent.loadEarlier" }] : []);
    });

  it("asks nothing of a chat pinned to none", () => {
    unmoved(model({ shown: "a" }), { type: "watch", found: false, earlier: "available" });
  });
});

describe("the list of sub-agents", () => {
  it("is folded at first, and is as the last press left it", () => {
    assert.equal(initialSubAgent.listOpen, false);
    const [open, commands] = updateSubAgent(initialSubAgent, { type: "list", open: true });
    assert.deepEqual(open, model({ listOpen: true }));
    assert.deepEqual(commands, []);
    assert.deepEqual(updateSubAgent(open, { type: "list", open: false })[0], initialSubAgent);
  });

  it("stays as it is when it is left that way, or another conversation is chosen", () => {
    unmoved(initialSubAgent, { type: "list", open: false });
    const open = model({ listOpen: true });
    assert.equal(updateSubAgent(open, { type: "choose", callId: "a" })[0].listOpen, true);
  });
});
