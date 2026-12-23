// The sub-agent state's `update`: which sub-agent the chat shows, the one a pane was opened for alone and how many of its
// turns were drawn, and what each message asks of the host.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { EarlierState } from "../../../src/chat-view/session.ts";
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
