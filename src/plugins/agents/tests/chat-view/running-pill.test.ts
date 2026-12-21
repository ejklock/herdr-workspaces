import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  cardElapsed,
  conversationEndSpacer,
  DONE_SHOWN_MS,
  doneSeenAt,
  PILL_BOX,
  pillShape,
  pillView,
  turnTime,
  type PillInput,
  type PillView,
} from "../../src/chat-view/running-pill.ts";

/** The pill for this input, which the case expects to be drawn. */
function drawn(input: PillInput): Exclude<PillView, { kind: "hidden" }> {
  const view = pillView(input);
  assert.notEqual(view.kind, "hidden");
  return view as Exclude<PillView, { kind: "hidden" }>;
}

// The pill at the chat pane's bottom right says what the agent does now: Working with the turn's time and the running
// sub-agents, Needs you, or Done with the turn's total time for five seconds after the chat saw the turn end.

const base: PillInput = {
  status: "working",
  startedAt: 1_000,
  endedAt: null,
  now: 43_000,
  doneSince: undefined,
  running: 0,
  escInterrupts: false,
};

describe("the turn's time", () => {
  it("counts seconds below a minute", () => {
    assert.equal(turnTime(59_000), "59s");
  });

  it("counts minutes and seconds from a minute", () => {
    assert.equal(turnTime(60_000), "1m 0s");
  });

  it("stays in minutes and seconds just below an hour", () => {
    assert.equal(turnTime(3_599_000), "59m 59s");
  });

  it("counts hours and minutes from an hour", () => {
    assert.equal(turnTime(3_600_000), "1h 0m");
  });

  it("never goes below nothing when the agent's clock runs ahead of this computer's", () => {
    assert.equal(turnTime(-4_000), "0s");
  });
});

describe("while the agent works", () => {
  it("shows Working and the time since the turn started", () => {
    assert.deepEqual(pillView(base), {
      kind: "working",
      label: "Working",
      time: "42s",
      subAgents: undefined,
      hint: undefined,
      visible: true,
    });
  });

  it("names one running sub-agent", () => {
    assert.equal(drawn({ ...base, running: 1 }).subAgents, "1 sub-agent");
  });

  it("counts several running sub-agents", () => {
    assert.equal(drawn({ ...base, running: 3 }).subAgents, "3 sub-agents");
  });

  it("leaves the time out when no line of the turn says when it started", () => {
    assert.equal(drawn({ ...base, startedAt: null }).time, undefined);
  });
});

describe("while the agent waits for the person", () => {
  it("shows Needs you with the turn's time and no sub-agents", () => {
    assert.deepEqual(pillView({ ...base, status: "blocked", running: 2 }), {
      kind: "blocked",
      label: "Needs you",
      time: "42s",
      subAgents: undefined,
      hint: undefined,
      visible: true,
    });
  });
});

describe("once the turn is done", () => {
  const done: PillInput = { ...base, status: "done", endedAt: 73_000, doneSince: 100_000 };

  it("shows Done and the turn's total time", () => {
    assert.deepEqual(pillView({ ...done, now: 100_000 }), {
      kind: "done",
      label: "Done",
      time: "1m 12s",
      subAgents: undefined,
      hint: undefined,
      visible: true,
    });
  });

  it("is still shown just before five seconds", () => {
    assert.equal(drawn({ ...done, now: 100_000 + DONE_SHOWN_MS - 100 }).visible, true);
  });

  it("fades out at five seconds, keeping what it said while it fades", () => {
    assert.deepEqual(pillView({ ...done, now: 100_000 + DONE_SHOWN_MS }), {
      kind: "done",
      label: "Done",
      time: "1m 12s",
      subAgents: undefined,
      hint: undefined,
      visible: false,
    });
  });

  it("is not drawn when the chat opened on a turn already done", () => {
    assert.equal(pillView({ ...done, doneSince: undefined }).kind, "hidden");
  });

  // Herdr reports a turn that ends while the person looks at the agent as idle, never as done.
  it("shows Done when the turn the chat saw end is reported idle", () => {
    assert.deepEqual(pillView({ ...done, status: "idle", now: 100_000 }), {
      kind: "done",
      label: "Done",
      time: "1m 12s",
      subAgents: undefined,
      hint: undefined,
      visible: true,
    });
  });

  it("fades out at five seconds when the ended turn is reported idle", () => {
    assert.equal(drawn({ ...done, status: "idle", now: 100_000 + DONE_SHOWN_MS }).visible, false);
  });
});

describe("while the agent is idle or says nothing", () => {
  it("is not drawn when idle", () => {
    assert.equal(pillView({ ...base, status: "idle" }).kind, "hidden");
  });

  it("is not drawn when the agent reports no status", () => {
    assert.equal(pillView({ ...base, status: undefined }).kind, "hidden");
  });
});

describe("when the chat saw the turn end", () => {
  it("stamps the moment the status turns from working to done", () => {
    assert.equal(doneSeenAt({ before: "working", now: "done", at: 5_000, since: undefined }), 5_000);
  });

  it("stamps the moment the status turns from needs you to done", () => {
    assert.equal(doneSeenAt({ before: "blocked", now: "done", at: 5_000, since: undefined }), 5_000);
  });

  it("keeps the first stamp while the status stays done", () => {
    assert.equal(doneSeenAt({ before: "done", now: "done", at: 9_000, since: 5_000 }), 5_000);
  });

  it("stamps nothing when the first status the chat sees is done", () => {
    assert.equal(doneSeenAt({ before: undefined, now: "done", at: 5_000, since: undefined }), undefined);
  });

  it("stamps the moment the status turns from working to idle, as Herdr reports a turn ending in view", () => {
    assert.equal(doneSeenAt({ before: "working", now: "idle", at: 5_000, since: undefined }), 5_000);
  });

  it("stamps the moment the status turns from needs you to idle", () => {
    assert.equal(doneSeenAt({ before: "blocked", now: "idle", at: 5_000, since: undefined }), 5_000);
  });

  it("keeps the first stamp while the status stays idle", () => {
    assert.equal(doneSeenAt({ before: "idle", now: "idle", at: 9_000, since: 5_000 }), 5_000);
  });

  it("keeps the first stamp when a done turns idle once the person looks", () => {
    assert.equal(doneSeenAt({ before: "done", now: "idle", at: 9_000, since: 5_000 }), 5_000);
  });

  it("stamps nothing when the first status the chat sees is idle", () => {
    assert.equal(doneSeenAt({ before: undefined, now: "idle", at: 5_000, since: undefined }), undefined);
  });

  it("stamps nothing when an idle agent stays idle", () => {
    assert.equal(doneSeenAt({ before: "idle", now: "idle", at: 9_000, since: undefined }), undefined);
  });

  it("clears the stamp when the agent works again", () => {
    assert.equal(doneSeenAt({ before: "done", now: "working", at: 9_000, since: 5_000 }), undefined);
  });
});

describe("the pill's Esc hint", () => {
  it("says Esc interrupt while the next Esc would interrupt the working agent", () => {
    assert.equal(drawn({ ...base, escInterrupts: true }).hint, "Esc interrupt");
  });

  it("says nothing of Esc while the next Esc would do something else", () => {
    assert.equal(drawn(base).hint, undefined);
  });

  it("says nothing of Esc once the turn is done", () => {
    assert.equal(
      drawn({ ...base, status: "done", endedAt: 40_000, doneSince: 42_000, escInterrupts: true }).hint,
      undefined,
    );
  });
});

// The conversation ends in a spacer that the chat scrolls into view when it follows the newest turn, so the last row
// stops above the pill at every width instead of under it. The spacer stays when the pill is hidden, so nothing moves as
// the pill shows or fades.

describe("the spacer at the conversation's end", () => {
  it("puts the last row above the pill's top edge, with a gap, when the spacer is scrolled to the bottom", () => {
    const gapAbove = 24;
    assert.ok(gapAbove + conversationEndSpacer(gapAbove) >= PILL_BOX.inset + PILL_BOX.height + 8);
  });

  it("is one pixel tall when the gap above it already clears the pill", () => {
    assert.equal(conversationEndSpacer(200), 1);
  });
});

describe("what the pill draws, which the chat draws again only when it changes", () => {
  it("stays the same on a second tick while the agent works, as only the clock moved", () => {
    assert.equal(pillShape(pillView(base)), pillShape(pillView({ ...base, now: base.now + 1_000, running: 2 })));
    assert.equal(pillShape(pillView(base)), "working:shown");
  });

  it("changes when the status changes", () => {
    assert.notEqual(pillShape(pillView(base)), pillShape(pillView({ ...base, status: "blocked" })));
  });

  it("changes once Done starts to fade, and not before", () => {
    const done: PillInput = { ...base, status: "done", endedAt: 40_000, doneSince: 43_000 };
    assert.equal(pillShape(pillView(done)), pillShape(pillView({ ...done, now: done.now + DONE_SHOWN_MS - 1 })));
    assert.equal(pillShape(pillView({ ...done, now: done.now + DONE_SHOWN_MS })), "done:fading");
  });

  it("is hidden while no pill is drawn", () => {
    assert.equal(pillShape(pillView({ ...base, status: "idle" })), "hidden");
  });
});

describe("the turn's time on the input card", () => {
  it("follows a dot, as the card writes it while the agent works", () => {
    assert.deepEqual([cardElapsed(1000, 43_000), cardElapsed(1000, 61_000)], ["· 42s", "· 1m 0s"]);
  });
});
