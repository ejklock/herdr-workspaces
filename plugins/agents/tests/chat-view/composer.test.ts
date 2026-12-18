import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Composer, type HcAnswer } from "../../src/chat-view/composer.ts";
import type { Status } from "../../src/chat-view/state.ts";

// The input card's state: which button it shows, whether a press does anything, what the press runs through `hc`, and
// the drafts it keeps per terminal. `hc` is the one fake: it is the program outside the process.

const OK: HcAnswer = { code: 0, stdout: "", stderr: "" };
const BANG = "!";

type Setup = {
  composer: Composer;
  calls: string[][];
  changes: () => number;
  /** What the next `hc` answers; a function is called with the arguments. */
  answer: { next: HcAnswer | Error | ((args: string[]) => Promise<HcAnswer>) };
};

function setup(): Setup {
  const calls: string[][] = [];
  let changed = 0;
  const answer: Setup["answer"] = { next: OK };
  const composer = new Composer({
    hc: async args => {
      calls.push(args);
      const next = answer.next;
      if (next instanceof Error) throw next;
      return typeof next === "function" ? next(args) : next;
    },
    changed: () => void (changed += 1),
  });
  return { composer, calls, changes: () => changed, answer };
}

/** An `hc` that answers only when the test says so. */
function held(): { answer: (args: string[]) => Promise<HcAnswer>; release: (answer?: HcAnswer) => void } {
  let release: (answer: HcAnswer) => void = () => undefined;
  const waiting = new Promise<HcAnswer>(resolve => {
    release = resolve;
  });
  return { answer: () => waiting, release: (answer = OK) => release(answer) };
}

const settle = (): Promise<void> => new Promise(resolve => setImmediate(resolve));

describe("the button the card shows", () => {
  const cases: { title: string; draft: string; status: Status | undefined; button: "send" | "stop"; enabled: boolean }[] = [
    { title: "Stop for an empty draft while the agent works", draft: "", status: "working", button: "stop", enabled: true },
    { title: "Send for a draft while the agent works, which Claude Code queues", draft: "hi", status: "working", button: "send", enabled: true },
    { title: "Send for a draft while the agent is idle", draft: "hi", status: "idle", button: "send", enabled: true },
    { title: "Send for a draft when the agent has finished", draft: "hi", status: "done", button: "send", enabled: true },
    { title: "Send for a draft when the agent reports no status", draft: "hi", status: undefined, button: "send", enabled: true },
    { title: "a disabled Send for an empty draft while the agent is idle", draft: "", status: "idle", button: "send", enabled: false },
    { title: "a disabled Send for a draft of spaces and line breaks", draft: " \n\t ", status: "idle", button: "send", enabled: false },
    { title: "Stop for a draft of spaces while the agent works, as it is empty to the eye", draft: "  ", status: "working", button: "stop", enabled: true },
    { title: "a disabled Send for a draft while the agent waits for the person", draft: "hi", status: "blocked", button: "send", enabled: false },
    { title: "a disabled Send for an empty draft while the agent waits for the person", draft: "", status: "blocked", button: "send", enabled: false },
  ];
  for (const { title, draft, status, button, enabled } of cases) {
    it(`is ${title}`, () => {
      const { composer } = setup();
      composer.edit("t1", draft);
      const card = composer.card("t1", status);
      assert.equal(card.button, button);
      assert.equal(card.enabled, enabled);
    });
  }

  it("says the agent waits for the person, with a hint to answer in the terminal, when it is blocked", () => {
    const { composer } = setup();
    const card = composer.card("t1", "blocked");
    assert.equal(card.state, "Waiting for you");
    assert.equal(card.hint, "Answer in the terminal.");
    assert.equal(composer.card("t1", "working").hint, undefined);
  });

  it("names the agent's state on the status line", () => {
    const { composer } = setup();
    assert.equal(composer.card("t1", "working").state, "Working");
    assert.equal(composer.card("t1", "idle").state, "Idle");
    assert.equal(composer.card("t1", "done").state, "Done");
    assert.equal(composer.card("t1", undefined).state, "Idle");
  });
});

describe("what a press runs", () => {
  it("interrupts the turn for Stop", async () => {
    const { composer, calls } = setup();
    await composer.press("t1", "working", BANG);
    assert.deepEqual(calls, [["interrupt", "t1"]]);
  });

  it("sends the draft to the terminal for Send, whether the agent is idle or working", async () => {
    const { composer, calls } = setup();
    composer.edit("t1", "hi");
    await composer.press("t1", "idle", BANG);
    composer.edit("t1", "again");
    await composer.press("t1", "working", BANG);
    assert.deepEqual(calls, [["send", "t1", "--", "hi"], ["send", "t1", "--", "again"]]);
  });

  it("runs nothing for a disabled Send", async () => {
    const { composer, calls } = setup();
    await composer.press("t1", "idle", BANG);
    composer.edit("t1", "  \n ");
    await composer.press("t1", "idle", BANG);
    composer.edit("t1", "hi");
    await composer.press("t1", "blocked", BANG);
    assert.deepEqual(calls, []);
  });

  it("sends a two-line draft with its line break unchanged", async () => {
    const { composer, calls } = setup();
    composer.edit("t1", "first\nsecond");
    await composer.press("t1", "idle", BANG);
    assert.deepEqual(calls, [["send", "t1", "--", "first\nsecond"]]);
  });

  it("puts the agent's shell prefix before the message only while shell mode is on", async () => {
    const { composer, calls } = setup();
    composer.edit("t1", "ls");
    composer.toggleShell("t1");
    assert.equal(composer.card("t1", "idle").shell, true);
    await composer.press("t1", "idle", BANG);
    composer.edit("t1", "ls");
    await composer.press("t1", "idle", BANG);
    assert.deepEqual(calls, [["send", "t1", "--", "!ls"], ["send", "t1", "--", "ls"]]);
  });

  it("turns shell mode off when it is toggled again", () => {
    const { composer } = setup();
    composer.toggleShell("t1");
    composer.toggleShell("t1");
    assert.equal(composer.card("t1", "idle").shell, false);
  });

  it("refuses a second send while one is in flight, and runs the next once it ends", async () => {
    const { composer, calls, answer } = setup();
    const pending = held();
    answer.next = pending.answer;
    composer.edit("t1", "hi");
    const first = composer.press("t1", "idle", BANG);
    assert.equal(composer.card("t1", "idle").enabled, false);
    await composer.press("t1", "idle", BANG);
    assert.equal(calls.length, 1);
    pending.release();
    await first;
    composer.edit("t1", "more");
    answer.next = OK;
    await composer.press("t1", "idle", BANG);
    assert.deepEqual(calls, [["send", "t1", "--", "hi"], ["send", "t1", "--", "more"]]);
  });

  it("keeps a draft that starts like an option out of hc's options, so it is sent as text", async () => {
    const { composer, calls } = setup();
    composer.edit("t1", "- item one");
    await composer.press("t1", "idle", BANG);
    composer.edit("t1", "--help");
    await composer.press("t1", "idle", BANG);
    composer.edit("t1", "-h");
    composer.toggleShell("t1");
    await composer.press("t1", "idle", BANG);
    assert.deepEqual(calls, [["send", "t1", "--", "- item one"], ["send", "t1", "--", "--help"], ["send", "t1", "--", "!-h"]]);
    assert.equal(composer.draft("t1"), "");
  });

  it("refuses a second Stop while one is in flight", async () => {
    const { composer, calls, answer } = setup();
    const pending = held();
    answer.next = pending.answer;
    const first = composer.press("t1", "working", BANG);
    await composer.press("t1", "working", BANG);
    assert.equal(calls.length, 1);
    pending.release();
    await first;
  });
});

describe("what Enter runs", () => {
  it("sends the draft, as the Send button does", async () => {
    const { composer, calls } = setup();
    composer.edit("t1", "hi");
    await composer.submit("t1", "idle", BANG);
    composer.edit("t1", "again");
    await composer.submit("t1", "working", BANG);
    assert.deepEqual(calls, [["send", "t1", "--", "hi"], ["send", "t1", "--", "again"]]);
  });

  it("never stops the agent: an empty draft while it works runs nothing", async () => {
    const { composer, calls } = setup();
    await composer.submit("t1", "working", BANG);
    composer.edit("t1", "  \n ");
    await composer.submit("t1", "working", BANG);
    assert.deepEqual(calls, []);
  });

  it("does not stop the turn it just sent when Enter is pressed again", async () => {
    const { composer, calls } = setup();
    composer.edit("t1", "hi");
    await composer.submit("t1", "working", BANG);
    await composer.submit("t1", "working", BANG);
    assert.deepEqual(calls, [["send", "t1", "--", "hi"]]);
  });

  it("sends once when Enter is pressed twice while the send is in flight", async () => {
    const { composer, calls, answer } = setup();
    const pending = held();
    answer.next = pending.answer;
    composer.edit("t1", "hi");
    const first = composer.submit("t1", "working", BANG);
    await composer.submit("t1", "working", BANG);
    pending.release();
    await first;
    assert.deepEqual(calls, [["send", "t1", "--", "hi"]]);
  });

  it("runs nothing while the agent waits for the person, or for an empty draft while it is idle", async () => {
    const { composer, calls } = setup();
    composer.edit("t1", "hi");
    await composer.submit("t1", "blocked", BANG);
    composer.edit("t1", "");
    await composer.submit("t1", "idle", BANG);
    assert.deepEqual(calls, []);
  });

  it("keeps the draft and says why when the send fails, and still never stops the agent", async () => {
    const { composer, calls, answer } = setup();
    answer.next = { code: 1, stdout: "", stderr: "nope" };
    composer.edit("t1", "hi");
    await composer.submit("t1", "working", BANG);
    await composer.submit("t1", "working", BANG);
    assert.deepEqual(calls, [["send", "t1", "--", "hi"], ["send", "t1", "--", "hi"]]);
    assert.equal(composer.draft("t1"), "hi");
  });
});

describe("what a send leaves behind", () => {
  it("clears the draft and ends shell mode when the send worked", async () => {
    const { composer } = setup();
    composer.edit("t1", "ls");
    composer.toggleShell("t1");
    await composer.press("t1", "idle", BANG);
    assert.equal(composer.draft("t1"), "");
    assert.equal(composer.card("t1", "idle").shell, false);
    assert.equal(composer.card("t1", "idle").error, undefined);
  });

  it("keeps what was typed while the send was in flight", async () => {
    const { composer, answer } = setup();
    const pending = held();
    answer.next = pending.answer;
    composer.edit("t1", "hi");
    const sending = composer.press("t1", "idle", BANG);
    composer.edit("t1", "hi, and");
    pending.release();
    await sending;
    assert.equal(composer.draft("t1"), "hi, and");
  });

  it("keeps the draft and shell mode and says why when `hc send` refuses", async () => {
    const { composer, answer } = setup();
    answer.next = { code: 1, stdout: "", stderr: "terminal t1 is blocked; use --force\nmore detail" };
    composer.edit("t1", "ls");
    composer.toggleShell("t1");
    await composer.press("t1", "idle", BANG);
    assert.equal(composer.draft("t1"), "ls");
    const card = composer.card("t1", "idle");
    assert.equal(card.shell, true);
    assert.equal(card.error, "terminal t1 is blocked; use --force");
    assert.equal(card.enabled, true);
  });

  it("names the exit code when `hc` fails with nothing to say", async () => {
    const { composer, answer } = setup();
    answer.next = { code: 3, stdout: "", stderr: "" };
    composer.edit("t1", "hi");
    await composer.press("t1", "idle", BANG);
    assert.equal(composer.card("t1", "idle").error, "hc exited with code 3");
  });

  it("keeps the draft and says why when `hc` cannot run", async () => {
    const { composer, answer } = setup();
    answer.next = new Error("spawn hc ENOENT");
    composer.edit("t1", "hi");
    await composer.press("t1", "idle", BANG);
    assert.equal(composer.draft("t1"), "hi");
    assert.equal(composer.card("t1", "idle").error, "spawn hc ENOENT");
  });

  it("says why a Stop failed", async () => {
    const { composer, answer } = setup();
    answer.next = { code: 1, stdout: "", stderr: "no such terminal" };
    await composer.press("t1", "working", BANG);
    assert.equal(composer.card("t1", "working").error, "no such terminal");
  });

  it("drops the error when the person edits the draft or tries again", async () => {
    const { composer, answer } = setup();
    answer.next = { code: 1, stdout: "", stderr: "nope" };
    composer.edit("t1", "hi");
    await composer.press("t1", "idle", BANG);
    composer.edit("t1", "hi!");
    assert.equal(composer.card("t1", "idle").error, undefined);
    await composer.press("t1", "idle", BANG);
    assert.equal(composer.card("t1", "idle").error, "nope");
    answer.next = OK;
    await composer.press("t1", "idle", BANG);
    assert.equal(composer.card("t1", "idle").error, undefined);
  });

  it("tells the view when a send starts and when it ends", async () => {
    const { composer, changes, answer } = setup();
    const pending = held();
    answer.next = pending.answer;
    composer.edit("t1", "hi");
    const before = changes();
    const sending = composer.press("t1", "idle", BANG);
    assert.ok(changes() > before, "a send in flight is drawn");
    const during = changes();
    pending.release();
    await sending;
    assert.ok(changes() > during, "the end of the send is drawn");
    await settle();
  });
});

describe("the drafts of the terminals", () => {
  it("keeps each terminal's draft and shell mode apart across switches", () => {
    const { composer } = setup();
    composer.edit("a", "for a");
    composer.toggleShell("a");
    composer.edit("b", "for b");
    assert.equal(composer.draft("a"), "for a");
    assert.equal(composer.draft("b"), "for b");
    assert.equal(composer.card("a", "idle").shell, true);
    assert.equal(composer.card("b", "idle").shell, false);
    composer.edit("a", "for a, more");
    assert.equal(composer.draft("b"), "for b");
  });

  it("has an empty draft for a terminal it has not seen", () => {
    assert.equal(setup().composer.draft("t9"), "");
  });

  it("sends the draft of the terminal it is pressed for", async () => {
    const { composer, calls } = setup();
    composer.edit("a", "for a");
    composer.edit("b", "for b");
    await composer.press("b", "idle", BANG);
    assert.deepEqual(calls, [["send", "b", "--", "for b"]]);
    assert.equal(composer.draft("a"), "for a");
  });

  it("drops the draft of a terminal that closed and keeps the others", () => {
    const { composer } = setup();
    composer.edit("a", "for a");
    composer.toggleShell("a");
    composer.edit("b", "for b");
    composer.forgetClosed(new Set(["b"]));
    assert.equal(composer.draft("a"), "");
    assert.equal(composer.card("a", "idle").shell, false);
    assert.equal(composer.draft("b"), "for b");
  });
});
