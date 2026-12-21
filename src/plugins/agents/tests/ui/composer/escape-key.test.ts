import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ESC_SAME_PRESS_MS,
  escapeAction,
  escInterrupts,
  sameEscPress,
  type EscapeNow,
} from "#ui/composer/escape-key.ts";

// Esc in the chat does the first thing that applies: close the completion menu, clear the sub-agent highlight, leave a
// sub-agent's view, and only then interrupt the working agent as the card's Stop button does.

const main: EscapeNow = {
  menuOpen: false,
  highlighted: false,
  subAgentShown: false,
  pinned: false,
  stopping: false,
  status: "working",
};

describe("what Esc does in the chat", () => {
  it("closes the completion menu first, whatever else holds", () => {
    assert.equal(escapeAction({ ...main, menuOpen: true, highlighted: true, subAgentShown: true }), "close-menu");
  });

  it("clears the sub-agent highlight before it leaves a sub-agent's view or interrupts", () => {
    assert.equal(escapeAction({ ...main, highlighted: true, subAgentShown: true }), "clear-highlight");
    assert.equal(escapeAction({ ...main, highlighted: true }), "clear-highlight");
  });

  it("leaves a sub-agent's view for the main agent while the agent works, without interrupting", () => {
    assert.equal(escapeAction({ ...main, subAgentShown: true }), "leave-sub-agent");
  });

  it("interrupts the working agent when nothing else applies", () => {
    assert.equal(escapeAction(main), "interrupt");
  });

  it("does not interrupt again while a stop already succeeded and the agent still works", () => {
    assert.equal(escapeAction({ ...main, stopping: true }), "none");
  });

  it("still closes the menu, clears the highlight and leaves a sub-agent's view while a stop waits", () => {
    assert.equal(escapeAction({ ...main, stopping: true, menuOpen: true }), "close-menu");
    assert.equal(escapeAction({ ...main, stopping: true, highlighted: true }), "clear-highlight");
    assert.equal(escapeAction({ ...main, stopping: true, subAgentShown: true }), "leave-sub-agent");
  });

  it("never interrupts an agent that is idle, done, waiting for the person or reports no status", () => {
    for (const status of ["idle", "done", "blocked", undefined] as const)
      assert.equal(escapeAction({ ...main, status }), "none");
  });

  it("does nothing in a pane that shows a sub-agent alone, which has no main agent to go back to", () => {
    assert.equal(escapeAction({ ...main, subAgentShown: true, pinned: true }), "none");
  });
});

describe("when the chat says Esc interrupts", () => {
  it("says it while the next Esc would interrupt", () => {
    assert.equal(escInterrupts(main), true);
  });

  it("does not say it while the menu, the highlight or a sub-agent's view would take the Esc", () => {
    assert.equal(escInterrupts({ ...main, menuOpen: true }), false);
    assert.equal(escInterrupts({ ...main, highlighted: true }), false);
    assert.equal(escInterrupts({ ...main, subAgentShown: true }), false);
  });

  it("does not say it while a stop waits for the agent to leave work", () => {
    assert.equal(escInterrupts({ ...main, stopping: true }), false);
  });

  it("does not say it while the agent does not work", () => {
    assert.equal(escInterrupts({ ...main, status: "done" }), false);
  });
});

describe("one press of Esc", () => {
  it("takes a second Esc this soon after the first for the same press, which reached the chat twice", () => {
    assert.equal(sameEscPress(1_000, 1_000 + ESC_SAME_PRESS_MS - 1), true);
  });

  it("takes an Esc from that long after on as a press of its own", () => {
    assert.equal(sameEscPress(1_000, 1_000 + ESC_SAME_PRESS_MS), false);
  });

  it("takes the first Esc as a press of its own", () => {
    assert.equal(sameEscPress(undefined, 1_000), false);
  });
});
