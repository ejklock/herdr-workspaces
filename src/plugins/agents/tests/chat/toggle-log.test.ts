import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  commandWaitLine,
  endLine,
  errorLine,
  landedLine,
  notLandedLine,
  overrideLine,
  recoveryLine,
  repairLine,
  startLine,
  stoppedLine,
} from "../../src/chat/toggle-log.ts";
import type { PendingSwap, Step } from "../../src/chat/pane-swap.ts";

const park: Step = { command: "terminal.park", args: { terminal: "dev/t5" } };
const split: Step = {
  command: "pane.split",
  args: { pane: "p2", direction: "right", mod: "chat-view", props: { terminal: "dev/t5" } },
};
const swap: PendingSwap = { swapLeft: "chat", terminal: "dev/t5" };
const close: Step = { command: "pane.close", args: { pane: "p9" } };

describe("the line a toggle's start writes", () => {
  it("names the terminal whole and the steps in order", () => {
    assert.equal(
      startLine([park, split, swap]),
      "started: terminal dev/t5; steps terminal.park, pane.split, pane.swap",
    );
  });

  it("finds the terminal in a split's props when the first step names a pane only", () => {
    const focus: Step = { command: "pane.focus", args: { pane: "p1" } };
    assert.equal(startLine([focus, split]), "started: terminal dev/t5; steps pane.focus, pane.split");
  });

  it("finds the terminal of a turn back in its keep", () => {
    const keep: Step = { command: "terminal.keep", args: { terminal: "dev/t5", place: "right" } };
    assert.equal(startLine([close, keep]), "started: terminal dev/t5; steps pane.close, terminal.keep");
  });

  it("names the steps alone when no step names a terminal", () => {
    assert.equal(startLine([close]), "started: steps pane.close");
  });
});

describe("the line a step writes", () => {
  it("names the command and the milliseconds it took to land", () => {
    assert.equal(landedLine(park, 120), "terminal.park landed after 120 ms");
  });

  it("names the command of a swap and a step that landed at once", () => {
    const moved: Step = { command: "pane.swap", args: { pane: "p2", direction: "left" } };
    assert.equal(landedLine(moved, 0), "pane.swap landed after 0 ms");
  });

  it("names the command and the limit of a step that did not land", () => {
    assert.equal(notLandedLine(split, 5000), "pane.split did not land within 5 s");
  });
});

describe("the line the recovery writes", () => {
  it("says the terminal got its pane back", () => {
    assert.equal(recoveryLine(1, true), "recovery: the terminal was put back in the tab");
  });

  it("says the terminal has no pane yet", () => {
    assert.equal(recoveryLine(1, false), "recovery: the terminal has no pane yet");
  });

  it("says nothing was undone when the recovery has no step", () => {
    assert.equal(recoveryLine(0, true), "recovery: nothing to undo");
  });
});

describe("the line a repair writes", () => {
  const focus: Step = { command: "pane.focus", args: { pane: "p2" } };
  const keep: Step = { command: "terminal.keep", args: { terminal: "dev/t5", place: "right" } };

  it("names the terminal whole, its machine included, and what it runs", () => {
    assert.equal(
      repairLine("dev/t5", [focus, keep]),
      "repair: terminal dev/t5 had no pane and no chat pane; runs pane.focus, terminal.keep",
    );
  });

  it("stays on one line", () => {
    assert.equal(
      repairLine("dev/t5\nx", [keep]),
      "repair: terminal dev/t5 x had no pane and no chat pane; runs terminal.keep",
    );
  });
});

describe("the line a thrown error writes", () => {
  it("keeps the message", () => {
    assert.equal(errorLine(new Error("host went away")), "error: host went away");
  });

  it("keeps a thrown value that is not an error", () => {
    assert.equal(errorLine("plain text"), "error: plain text");
  });

  it("makes a message with line breaks one line", () => {
    const line = errorLine(new Error("first\nsecond\r\n  third"));
    assert.equal(line, "error: first second third");
  });

  it("cuts a message of 500 characters to a line of exactly 300 characters ending in an ellipsis", () => {
    const line = errorLine(new Error("x".repeat(500)));
    assert.equal(line.length, 300);
    assert.equal(line, `error: ${"x".repeat(292)}…`);
  });

  it("keeps a line of exactly 300 characters whole", () => {
    const line = errorLine(new Error("x".repeat(293)));
    assert.equal(line, `error: ${"x".repeat(293)}`);
    assert.equal(line.length, 300);
  });

  it("cuts a line of 301 characters to 300 characters ending in an ellipsis", () => {
    const line = errorLine(new Error("x".repeat(294)));
    assert.equal(line.length, 300);
    assert.equal(line, `error: ${"x".repeat(292)}…`);
  });

  it("cuts a long message with line breaks to one line of at most 300 characters", () => {
    const line = errorLine(new Error("ab\n".repeat(300)));
    assert.ok(line.length <= 300, `length ${line.length}`);
    assert.doesNotMatch(line, /[\r\n]/);
  });
});

describe("the line a failing wait for a command writes", () => {
  it("names the wait and keeps the message on one line", () => {
    assert.equal(commandWaitLine(new Error("no\nhost")), "the wait for a command failed: no host");
  });

  const prefix = "the wait for a command failed: ";

  it("cuts a message of 500 characters to a line of exactly 300 characters ending in an ellipsis", () => {
    const line = commandWaitLine(new Error("x".repeat(500)));
    assert.equal(line.length, 300);
    assert.equal(line, `${prefix}${"x".repeat(300 - prefix.length - 1)}…`);
  });

  it("keeps a line of exactly 300 characters whole", () => {
    const line = commandWaitLine(new Error("x".repeat(300 - prefix.length)));
    assert.equal(line, `${prefix}${"x".repeat(300 - prefix.length)}`);
  });
});

describe("the line a stop writes", () => {
  it("keeps the reason", () => {
    assert.equal(
      stoppedLine("Herdr did not list the pane to move left."),
      "stopped: Herdr did not list the pane to move left.",
    );
  });

  it("puts a reason with line breaks on one line", () => {
    assert.equal(stoppedLine("first\nsecond\r\n  third\n"), "stopped: first second third");
  });
});

describe("the line a toggle's end writes", () => {
  it("gives the total milliseconds", () => {
    assert.equal(endLine(4321), "ended after 4321 ms");
  });
});

describe("the line an override writes", () => {
  it("names how long the earlier toggle had run", () => {
    assert.equal(overrideLine(30_001), "the earlier toggle never finished after 30001 ms; this press starts anyway");
  });
});
