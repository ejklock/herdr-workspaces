import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { pinnedStep, SUB_AGENT_MISSING } from "../../src/chat-view/pinned.ts";

// What a pane opened for one sub-agent shows: the sub-agent once the main conversation names it; while it does not,
// that it is finding it, asking for an earlier page whenever one can be asked; and once the start is read without it,
// that the sub-agent is not in the conversation.

describe("a pane opened for a sub-agent", () => {
  it("shows the sub-agent once the loaded conversation names it", () => {
    assert.deepEqual(pinnedStep(true, "available"), { show: "sub-agent", loadEarlier: false });
  });

  it("asks for an earlier page while the sub-agent is not named and one can be asked", () => {
    assert.deepEqual(pinnedStep(false, "available"), { show: "finding", loadEarlier: true });
  });

  it("keeps finding without asking again while a page is being read", () => {
    assert.deepEqual(pinnedStep(false, "loading"), { show: "finding", loadEarlier: false });
  });

  it("keeps finding before the conversation says whether earlier pages exist", () => {
    assert.deepEqual(pinnedStep(false, "none"), { show: "finding", loadEarlier: false });
  });

  it("says the sub-agent is not in the conversation once the start is read without it", () => {
    assert.deepEqual(pinnedStep(false, "beginning"), { show: "missing", loadEarlier: false });
    assert.equal(SUB_AGENT_MISSING.headline, "This sub-agent is not in the conversation");
  });

  it("shows the sub-agent found on the page that reached the start", () => {
    assert.deepEqual(pinnedStep(true, "beginning"), { show: "sub-agent", loadEarlier: false });
  });
});
