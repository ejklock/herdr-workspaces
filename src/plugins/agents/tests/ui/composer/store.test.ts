import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readClaudeCodePrompt } from "@herdr-ade/agent-claude-code";
import {
  Composer,
  fieldPlaceholder,
  PROMPT_POLL_MS,
  PROMPT_POLL_READS,
  queuedActions,
  SharedComposer,
  type Card,
  type ComposerView,
  type HcAnswer,
} from "#ui/composer/store.ts";
import type { PendingMessage, Shown } from "#chat-view/pending.ts";
import type { Status } from "#chat-view/state.ts";
import type { SendMode } from "#kernel/options.ts";
import type { ReadPrompt, Turn } from "@herdr-ade/agent-port";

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
  /** The size of each file by path; a file not listed is 1000 bytes, one listed as undefined cannot be read. */
  sizes: Map<string, number | undefined>;
  /** Whether the terminals' files are on this computer; undefined when that is not known. */
  place: { local: boolean | undefined };
  /** What the composer asked to run later; running an action is the test's to do. */
  timers: { milliseconds: number; action: () => void }[];
  /** What the file picker answers: the chosen paths, null when the person cancels, or why it could not open. */
  picker: { next: string[] | null | Error };
  /** The local time the composer reads, in milliseconds. */
  clock: { now: number };
  /** The reading of the prompt for the terminals' program; undefined for a program with no prompt reading. */
  prompt: { reader: ReadPrompt | undefined };
  /** What the person chose Enter to do while the agent works. */
  chosen: { mode: SendMode };
};

/** `runTimers` runs each action the composer asks to run later at the next turn of the event loop, instead of leaving it to the test. */
function setup(runTimers = false): Setup {
  const calls: string[][] = [];
  let changed = 0;
  const answer: Setup["answer"] = { next: OK };
  const sizes: Setup["sizes"] = new Map();
  const place: Setup["place"] = { local: true };
  const timers: Setup["timers"] = [];
  const picker: Setup["picker"] = { next: null };
  const clock: Setup["clock"] = { now: 1000 };
  const prompt: Setup["prompt"] = { reader: undefined };
  const chosen: Setup["chosen"] = { mode: "steer" };
  const composer = new Composer({
    sendMode: () => chosen.mode,
    promptReader: () => prompt.reader,
    now: () => clock.now,
    pickFiles: async () => {
      if (picker.next instanceof Error) throw picker.next;
      return picker.next;
    },
    hc: async (args) => {
      calls.push(args);
      const next = answer.next;
      if (next instanceof Error) throw next;
      return typeof next === "function" ? next(args) : next;
    },
    sizeOf: async (path) => (sizes.has(path) ? sizes.get(path) : 1000),
    isLocal: () => place.local,
    after: (milliseconds, action) => {
      timers.push({ milliseconds, action });
      if (runTimers) setImmediate(action);
    },
    changed: () => void (changed += 1),
  });
  return { composer, calls, changes: () => changed, answer, sizes, place, timers, picker, clock, prompt, chosen };
}

/** An `hc` that copies each file to `/landed/<name>` and accepts any send, as it does for a terminal of another machine. */
const copiesBeside =
  (landing = "/landed"): ((args: string[]) => Promise<HcAnswer>) =>
  async (args) => {
    if (args[0] !== "put") return OK;
    const file = args[3] ?? "";
    return {
      code: 0,
      stdout: JSON.stringify({ path: `${landing}/${file.slice(file.lastIndexOf("/") + 1)}`, bytes: 1 }),
      stderr: "",
    };
  };

/** An `hc` that answers only when the test says so. */
function held(): { answer: (args: string[]) => Promise<HcAnswer>; release: (answer?: HcAnswer) => void } {
  let release: (answer: HcAnswer) => void = () => undefined;
  const waiting = new Promise<HcAnswer>((resolve) => {
    release = resolve;
  });
  return { answer: () => waiting, release: (answer = OK) => release(answer) };
}

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe("the button the card shows", () => {
  const cases: {
    title: string;
    draft: string;
    status: Status | undefined;
    button: "send" | "stop";
    enabled: boolean;
  }[] = [
    {
      title: "Stop for an empty draft while the agent works",
      draft: "",
      status: "working",
      button: "stop",
      enabled: true,
    },
    {
      title: "Send for a draft while the agent works, which Claude Code queues",
      draft: "hi",
      status: "working",
      button: "send",
      enabled: true,
    },
    { title: "Send for a draft while the agent is idle", draft: "hi", status: "idle", button: "send", enabled: true },
    {
      title: "Send for a draft when the agent has finished",
      draft: "hi",
      status: "done",
      button: "send",
      enabled: true,
    },
    {
      title: "Send for a draft when the agent reports no status",
      draft: "hi",
      status: undefined,
      button: "send",
      enabled: true,
    },
    {
      title: "a disabled Send for an empty draft while the agent is idle",
      draft: "",
      status: "idle",
      button: "send",
      enabled: false,
    },
    {
      title: "a disabled Send for a draft of spaces and line breaks",
      draft: " \n\t ",
      status: "idle",
      button: "send",
      enabled: false,
    },
    {
      title: "Stop for a draft of spaces while the agent works, as it is empty to the eye",
      draft: "  ",
      status: "working",
      button: "stop",
      enabled: true,
    },
    {
      title: "a disabled Send for a draft while the agent waits for the person",
      draft: "hi",
      status: "blocked",
      button: "send",
      enabled: false,
    },
    {
      title: "a disabled Send for an empty draft while the agent waits for the person",
      draft: "",
      status: "blocked",
      button: "send",
      enabled: false,
    },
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
    await composer.press("t1", composer.draft("t1"), "stop", "working", BANG);
    assert.deepEqual(calls, [["interrupt", "t1"]]);
  });

  it("interrupts the working agent's turn for Esc as Stop does, keeping a draft the field holds", async () => {
    const { composer, calls } = setup();
    composer.edit("t1", "hi");
    await composer.interrupt("t1", "working");
    assert.deepEqual(calls, [["interrupt", "t1"]]);
    assert.equal(composer.draft("t1"), "hi");
  });

  it("interrupts nothing for Esc while the agent does not work", async () => {
    const { composer, calls } = setup();
    for (const status of ["idle", "done", "blocked", undefined] as const) await composer.interrupt("t1", status);
    assert.deepEqual(calls, []);
  });

  it("sends the draft to the terminal for Send, whether the agent is idle or working", async () => {
    const { composer, calls } = setup();
    composer.edit("t1", "hi");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
    composer.edit("t1", "again");
    await composer.press("t1", composer.draft("t1"), "send", "working", BANG);
    assert.deepEqual(calls, [
      ["send", "t1", "--", "hi"],
      ["send", "t1", "--", "again"],
    ]);
  });

  it("runs nothing for a disabled Send", async () => {
    const { composer, calls } = setup();
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
    composer.edit("t1", "  \n ");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
    composer.edit("t1", "hi");
    await composer.press("t1", composer.draft("t1"), "send", "blocked", BANG);
    assert.deepEqual(calls, []);
  });

  it("sends a two-line draft with its line break unchanged", async () => {
    const { composer, calls } = setup();
    composer.edit("t1", "first\nsecond");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
    assert.deepEqual(calls, [["send", "t1", "--", "first\nsecond"]]);
  });

  it("takes a draft that starts with ! as a shell command, sent with the agent's own shell prefix in place of the !", async () => {
    const { composer, calls } = setup();
    composer.edit("t1", "!ls");
    assert.equal(composer.card("t1", "idle").shell, true);
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
    composer.edit("t1", "!pwd");
    await composer.press("t1", composer.draft("t1"), "send", "idle", "$ ");
    composer.edit("t1", "ls");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
    assert.deepEqual(calls, [
      ["send", "t1", "--", "!ls"],
      ["send", "t1", "--", "$ pwd"],
      ["send", "t1", "--", "ls"],
    ]);
  });

  it("ends shell mode once the ! is deleted, and keeps it off for a ! later in the draft", () => {
    const { composer } = setup();
    composer.edit("t1", "!ls");
    composer.edit("t1", "ls");
    assert.equal(composer.card("t1", "idle").shell, false);
    composer.edit("t1", "say hi!");
    assert.equal(composer.card("t1", "idle").shell, false);
  });

  it("sends nothing for a lone ! or a ! followed by blanks", () => {
    const { composer } = setup();
    composer.edit("t1", "!");
    assert.equal(composer.card("t1", "idle").enabled, false);
    composer.edit("t1", "!  ");
    assert.equal(composer.card("t1", "idle").enabled, false);
  });

  it("refuses a second send while one is in flight, and runs the next once it ends", async () => {
    const { composer, calls, answer } = setup();
    const pending = held();
    answer.next = pending.answer;
    composer.edit("t1", "hi");
    const first = composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
    assert.equal(composer.card("t1", "idle").enabled, false);
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
    assert.equal(calls.length, 1);
    pending.release();
    await first;
    composer.edit("t1", "more");
    answer.next = OK;
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
    assert.deepEqual(calls, [
      ["send", "t1", "--", "hi"],
      ["send", "t1", "--", "more"],
    ]);
  });

  it("keeps a draft that starts like an option out of hc's options, so it is sent as text", async () => {
    const { composer, calls } = setup();
    composer.edit("t1", "- item one");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
    composer.edit("t1", "--help");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
    composer.edit("t1", "!-h");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
    assert.deepEqual(calls, [
      ["send", "t1", "--", "- item one"],
      ["send", "t1", "--", "--help"],
      ["send", "t1", "--", "!-h"],
    ]);
    assert.equal(composer.draft("t1"), "");
  });

  it("refuses a second Stop while one is in flight", async () => {
    const { composer, calls, answer } = setup();
    const pending = held();
    answer.next = pending.answer;
    const first = composer.press("t1", composer.draft("t1"), "stop", "working", BANG);
    await composer.press("t1", composer.draft("t1"), "stop", "working", BANG);
    assert.equal(calls.length, 1);
    pending.release();
    await first;
  });
});

describe("a stop that succeeded and whose agent has not been seen to leave work", () => {
  const stopClick = (composer: Composer): Promise<void> =>
    composer.press("t1", composer.draft("t1"), "stop", "working", BANG);

  it("interrupts once for Stop then Stop", async () => {
    const { composer, calls } = setup();
    await stopClick(composer);
    await stopClick(composer);
    assert.deepEqual(calls, [["interrupt", "t1"]]);
  });

  it("interrupts once for Esc then Stop", async () => {
    const { composer, calls } = setup();
    await composer.interrupt("t1", "working");
    await stopClick(composer);
    assert.deepEqual(calls, [["interrupt", "t1"]]);
  });

  it("interrupts once for Stop then Esc", async () => {
    const { composer, calls } = setup();
    await stopClick(composer);
    await composer.interrupt("t1", "working");
    assert.deepEqual(calls, [["interrupt", "t1"]]);
  });

  it("interrupts once for Esc then Esc, the second past the window that takes two Escs for one press", async () => {
    const { composer, calls } = setup();
    await composer.interrupt("t1", "working");
    await composer.interrupt("t1", "working");
    assert.deepEqual(calls, [["interrupt", "t1"]]);
  });

  it("records nothing for a Stop that failed, so Stop can be pressed again", async () => {
    const { composer, calls, answer } = setup();
    answer.next = { code: 1, stdout: "", stderr: "no such terminal" };
    await stopClick(composer);
    assert.equal(composer.card("t1", "working").stopping, false);
    answer.next = OK;
    await stopClick(composer);
    assert.equal(calls.length, 2);
    assert.equal(composer.card("t1", "working").stopping, true);
  });

  it("records nothing for an Esc that failed, so Esc and Stop can be pressed again", async () => {
    const { composer, calls, answer } = setup();
    answer.next = { code: 1, stdout: "", stderr: "no such terminal" };
    await composer.interrupt("t1", "working");
    assert.equal(composer.card("t1", "working").stopping, false);
    answer.next = OK;
    await composer.interrupt("t1", "working");
    assert.equal(calls.length, 2);
    await stopClick(composer);
    assert.equal(calls.length, 2);
  });

  it("interrupts again for the next Stop once the agent was seen to leave work", async () => {
    const { composer, calls } = setup();
    await stopClick(composer);
    await composer.observe("t1", "working");
    assert.equal(composer.card("t1", "working").stopping, true);
    await composer.observe("t1", "idle");
    assert.equal(composer.card("t1", "working").stopping, false);
    await stopClick(composer);
    assert.equal(calls.length, 2);
  });

  it("is forgotten with the terminal that closed", async () => {
    const { composer, calls } = setup();
    await composer.interrupt("t1", "working");
    composer.forgetClosed(new Set(["t2"]));
    assert.equal(composer.card("t1", "working").stopping, false);
    await stopClick(composer);
    assert.equal(calls.length, 2);
  });

  it("keeps another terminal's stop when one terminal closes", async () => {
    const { composer } = setup();
    await composer.press("t2", "", "stop", "working", BANG);
    composer.forgetClosed(new Set(["t2"]));
    assert.equal(composer.card("t2", "working").stopping, true);
  });

  it("is stopping on the card only while the button is Stop, and then the button does not work", async () => {
    const { composer } = setup();
    assert.deepEqual([composer.card("t1", "working").stopping, composer.card("t1", "working").enabled], [false, true]);
    await stopClick(composer);
    assert.deepEqual(
      [
        composer.card("t1", "working").button,
        composer.card("t1", "working").stopping,
        composer.card("t1", "working").enabled,
      ],
      ["stop", true, false],
    );
    assert.equal(composer.card("t1", "idle").stopping, false);
    composer.edit("t1", "hi");
    const typed = composer.card("t1", "working");
    assert.deepEqual([typed.button, typed.stopping, typed.enabled], ["send", false, true]);
  });

  it("waits for the agent to leave work on the card whatever the button shows, so typing hides no wait", async () => {
    const { composer } = setup();
    assert.equal(composer.card("t1", "working").stopWaits, false);
    await stopClick(composer);
    composer.edit("t1", "hi");
    const typed = composer.card("t1", "working");
    assert.deepEqual([typed.button, typed.stopping, typed.stopWaits], ["send", false, true]);
    await composer.observe("t1", "idle");
    assert.equal(composer.card("t1", "working").stopWaits, false);
  });

  it("does not wait for the agent on the card of another terminal", async () => {
    const { composer } = setup();
    await stopClick(composer);
    assert.equal(composer.card("t2", "working").stopWaits, false);
  });

  it("is not stopping on the card of another terminal", async () => {
    const { composer } = setup();
    await stopClick(composer);
    assert.equal(composer.card("t2", "working").stopping, false);
  });
});

describe("what Enter runs", () => {
  it("sends the draft, as the Send button does", async () => {
    const { composer, calls } = setup();
    composer.edit("t1", "hi");
    await composer.submit("t1", composer.draft("t1"), "send", "idle", BANG);
    composer.edit("t1", "again");
    await composer.submit("t1", composer.draft("t1"), "send", "working", BANG);
    assert.deepEqual(calls, [
      ["send", "t1", "--", "hi"],
      ["send", "t1", "--", "again"],
    ]);
  });

  it("never stops the agent: an empty draft while it works runs nothing", async () => {
    const { composer, calls } = setup();
    await composer.submit("t1", composer.draft("t1"), "stop", "working", BANG);
    composer.edit("t1", "  \n ");
    await composer.submit("t1", composer.draft("t1"), "stop", "working", BANG);
    assert.deepEqual(calls, []);
  });

  it("does not stop the turn it just sent when Enter is pressed again", async () => {
    const { composer, calls } = setup();
    composer.edit("t1", "hi");
    await composer.submit("t1", composer.draft("t1"), "send", "working", BANG);
    await composer.submit("t1", composer.draft("t1"), "send", "working", BANG);
    assert.deepEqual(calls, [["send", "t1", "--", "hi"]]);
  });

  it("sends once when Enter is pressed twice while the send is in flight", async () => {
    const { composer, calls, answer } = setup();
    const pending = held();
    answer.next = pending.answer;
    composer.edit("t1", "hi");
    const first = composer.submit("t1", composer.draft("t1"), "send", "working", BANG);
    await composer.submit("t1", composer.draft("t1"), "send", "working", BANG);
    pending.release();
    await first;
    assert.deepEqual(calls, [["send", "t1", "--", "hi"]]);
  });

  it("runs nothing while the agent waits for the person, or for an empty draft while it is idle", async () => {
    const { composer, calls } = setup();
    composer.edit("t1", "hi");
    await composer.submit("t1", composer.draft("t1"), "send", "blocked", BANG);
    composer.edit("t1", "");
    await composer.submit("t1", composer.draft("t1"), "send", "idle", BANG);
    assert.deepEqual(calls, []);
  });

  it("keeps the draft and says why when the send fails, and still never stops the agent", async () => {
    const { composer, calls, answer } = setup();
    answer.next = { code: 1, stdout: "", stderr: "nope" };
    composer.edit("t1", "hi");
    await composer.submit("t1", composer.draft("t1"), "send", "working", BANG);
    await composer.submit("t1", composer.draft("t1"), "send", "working", BANG);
    assert.deepEqual(calls, [
      ["send", "t1", "--", "hi"],
      ["send", "t1", "--", "hi"],
    ]);
    assert.equal(composer.draft("t1"), "hi");
  });
});

describe("what a send leaves behind", () => {
  it("clears the draft and ends shell mode when the send worked", async () => {
    const { composer } = setup();
    composer.edit("t1", "!ls");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
    assert.equal(composer.draft("t1"), "");
    assert.equal(composer.card("t1", "idle").shell, false);
    assert.equal(composer.card("t1", "idle").error, undefined);
  });

  it("keeps shell mode for a ! draft typed while a shell command was in flight", async () => {
    const { composer, calls, answer } = setup();
    const pending = held();
    answer.next = pending.answer;
    composer.edit("t1", "!ls");
    const sending = composer.press("t1", composer.draft("t1"), "send", "idle", "$ ");
    composer.edit("t1", "!pwd");
    pending.release();
    await sending;
    assert.equal(composer.card("t1", "idle").shell, true);
    answer.next = OK;
    await composer.press("t1", composer.draft("t1"), "send", "idle", "$ ");
    assert.deepEqual(calls, [
      ["send", "t1", "--", "$ ls"],
      ["send", "t1", "--", "$ pwd"],
    ]);
  });

  it("keeps what was typed while the send was in flight", async () => {
    const { composer, answer } = setup();
    const pending = held();
    answer.next = pending.answer;
    composer.edit("t1", "hi");
    const sending = composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
    composer.edit("t1", "hi, and");
    pending.release();
    await sending;
    assert.equal(composer.draft("t1"), "hi, and");
  });

  it("keeps the draft and shell mode and says why when `hc send` refuses", async () => {
    const { composer, answer } = setup();
    answer.next = { code: 1, stdout: "", stderr: "terminal t1 is blocked; use --force\nmore detail" };
    composer.edit("t1", "!ls");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
    assert.equal(composer.draft("t1"), "!ls");
    const card = composer.card("t1", "idle");
    assert.equal(card.shell, true);
    assert.equal(card.error, "terminal t1 is blocked; use --force");
    assert.equal(card.enabled, true);
  });

  it("names the exit code when `hc` fails with nothing to say", async () => {
    const { composer, answer } = setup();
    answer.next = { code: 3, stdout: "", stderr: "" };
    composer.edit("t1", "hi");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
    assert.equal(composer.card("t1", "idle").error, "hc exited with code 3");
  });

  it("keeps the draft and says why when `hc` cannot run", async () => {
    const { composer, answer } = setup();
    answer.next = new Error("spawn hc ENOENT");
    composer.edit("t1", "hi");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
    assert.equal(composer.draft("t1"), "hi");
    assert.equal(composer.card("t1", "idle").error, "spawn hc ENOENT");
  });

  it("says why a Stop failed", async () => {
    const { composer, answer } = setup();
    answer.next = { code: 1, stdout: "", stderr: "no such terminal" };
    await composer.press("t1", composer.draft("t1"), "stop", "working", BANG);
    assert.equal(composer.card("t1", "working").error, "no such terminal");
  });

  it("drops the error when the person edits the draft or tries again", async () => {
    const { composer, answer } = setup();
    answer.next = { code: 1, stdout: "", stderr: "nope" };
    composer.edit("t1", "hi");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
    composer.edit("t1", "hi!");
    assert.equal(composer.card("t1", "idle").error, undefined);
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
    assert.equal(composer.card("t1", "idle").error, "nope");
    answer.next = OK;
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
    assert.equal(composer.card("t1", "idle").error, undefined);
  });

  it("tells the view when a send starts and when it ends", async () => {
    const { composer, changes, answer } = setup();
    const pending = held();
    answer.next = pending.answer;
    composer.edit("t1", "hi");
    const before = changes();
    const sending = composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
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
    composer.edit("a", "!for a");
    composer.edit("b", "for b");
    assert.equal(composer.draft("a"), "!for a");
    assert.equal(composer.draft("b"), "for b");
    assert.equal(composer.card("a", "idle").shell, true);
    assert.equal(composer.card("b", "idle").shell, false);
    composer.edit("a", "!for a, more");
    assert.equal(composer.draft("b"), "for b");
  });

  it("has an empty draft for a terminal it has not seen", () => {
    assert.equal(setup().composer.draft("t9"), "");
  });

  it("sends the draft of the terminal it is pressed for", async () => {
    const { composer, calls } = setup();
    composer.edit("a", "for a");
    composer.edit("b", "for b");
    await composer.press("b", composer.draft("b"), "send", "idle", BANG);
    assert.deepEqual(calls, [["send", "b", "--", "for b"]]);
    assert.equal(composer.draft("a"), "for a");
  });

  it("drops the draft of a terminal that closed and keeps the others", () => {
    const { composer } = setup();
    composer.edit("a", "!for a");
    composer.edit("b", "for b");
    composer.forgetClosed(new Set(["b"]));
    assert.equal(composer.draft("a"), "");
    assert.equal(composer.card("a", "idle").shell, false);
    assert.equal(composer.draft("b"), "for b");
  });
});

const MEGABYTE = 1024 * 1024;
const names = (composer: Composer, terminal: string): string[] =>
  composer.card(terminal, "idle").chips.map((chip) => chip.name);

describe("attaching files to the next message", () => {
  it("shows a chip with the name and size of each file added, in the order added", async () => {
    const { composer, sizes } = setup();
    sizes.set("/home/me/plan.md", 2048);
    await composer.attach("t1", ["/home/me/plan.md", "/home/me/shot.png"]);
    assert.deepEqual(composer.card("t1", "idle").chips, [
      { path: "/home/me/plan.md", name: "plan.md", size: 2048, image: false },
      { path: "/home/me/shot.png", name: "shot.png", size: 1000, image: true },
    ]);
    assert.equal(composer.card("t1", "idle").notice, undefined);
  });

  it("leaves out a file over 20 MB and a file that cannot be read, and says why", async () => {
    const { composer, sizes } = setup();
    sizes.set("/f/exact.bin", 20 * MEGABYTE);
    sizes.set("/f/big.bin", 20 * MEGABYTE + 1);
    sizes.set("/f/gone.bin", undefined);
    await composer.attach("t1", ["/f/exact.bin", "/f/big.bin", "/f/gone.bin"]);
    assert.deepEqual(names(composer, "t1"), ["exact.bin"]);
    assert.equal(composer.card("t1", "idle").notice, "big.bin is over 20 MB; gone.bin could not be read");
  });

  it("takes ten files and leaves out the eleventh, saying why", async () => {
    const { composer } = setup();
    await composer.attach(
      "t1",
      Array.from({ length: 11 }, (_, index) => `/f/${index}.txt`),
    );
    assert.equal(composer.card("t1", "idle").chips.length, 10);
    assert.equal(composer.card("t1", "idle").notice, "At most 10 files can be attached");
  });

  it("takes the notice off after a few seconds, and not before", async () => {
    const { composer, timers } = setup();
    await composer.attach("t1", ["/f/a.txt", "/f/a.txt"]);
    assert.equal(composer.card("t1", "idle").notice, "a.txt is already attached");
    assert.equal(timers.length, 1);
    assert.ok(
      (timers[0]?.milliseconds ?? 0) >= 2000 && (timers[0]?.milliseconds ?? 0) <= 10_000,
      `${timers[0]?.milliseconds} ms`,
    );
    timers[0]?.action();
    assert.equal(composer.card("t1", "idle").notice, undefined);
  });

  it("does not let an earlier notice's timer take a later notice off early", async () => {
    const { composer, timers } = setup();
    await composer.attach("t1", ["/f/a.txt", "/f/a.txt"]);
    await composer.attach("t1", ["/f/a.txt"]);
    assert.equal(timers.length, 2);
    timers[0]?.action();
    assert.equal(composer.card("t1", "idle").notice, "a.txt is already attached");
    timers[1]?.action();
    assert.equal(composer.card("t1", "idle").notice, undefined);
  });

  it("tells the view when a chip was added or a notice came and went", async () => {
    const { composer, changes, timers } = setup();
    const before = changes();
    await composer.attach("t1", ["/f/a.txt"]);
    assert.ok(changes() > before, "a chip is drawn");
    await composer.attach("t1", ["/f/a.txt"]);
    const shown = changes();
    timers[0]?.action();
    assert.ok(changes() > shown, "the notice going away is drawn");
  });

  it("removes only the chip that was removed", async () => {
    const { composer } = setup();
    await composer.attach("t1", ["/f/a.txt", "/f/b.txt", "/f/c.txt"]);
    composer.detach("t1", "/f/b.txt");
    assert.deepEqual(names(composer, "t1"), ["a.txt", "c.txt"]);
  });

  it("keeps each terminal's chips apart, and drops those of a terminal that closed", async () => {
    const { composer } = setup();
    await composer.attach("a", ["/f/one.txt"]);
    await composer.attach("b", ["/f/two.txt", "/f/three.txt"]);
    composer.detach("b", "/f/two.txt");
    assert.deepEqual(names(composer, "a"), ["one.txt"]);
    assert.deepEqual(names(composer, "b"), ["three.txt"]);
    composer.forgetClosed(new Set(["b"]));
    assert.deepEqual(names(composer, "a"), []);
    assert.deepEqual(names(composer, "b"), ["three.txt"]);
  });

  it("drops the error of the last press once a file is added or removed", async () => {
    const { composer, answer } = setup();
    answer.next = { code: 1, stdout: "", stderr: "nope" };
    composer.edit("t1", "hi");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
    await composer.attach("t1", ["/f/a.txt"]);
    assert.equal(composer.card("t1", "idle").error, undefined);
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
    composer.detach("t1", "/f/a.txt");
    assert.equal(composer.card("t1", "idle").error, undefined);
  });
});

describe("choosing files in the picker", () => {
  it("adds the files the person chose, as dropped files are", async () => {
    const { composer, picker } = setup();
    picker.next = ["/home/me/a.png", "/home/me/b.txt"];
    await composer.choose("t1");
    assert.deepEqual(names(composer, "t1"), ["a.png", "b.txt"]);
  });

  it("adds nothing when the person cancels", async () => {
    const { composer, timers } = setup();
    await composer.choose("t1");
    assert.deepEqual(names(composer, "t1"), []);
    assert.equal(composer.card("t1", "idle").notice, undefined);
    assert.equal(timers.length, 0);
  });

  it("says so for a few seconds when the picker cannot open", async () => {
    const { composer, picker, timers } = setup();
    picker.next = new Error("no file chooser is available");
    await composer.choose("t1");
    assert.deepEqual(names(composer, "t1"), []);
    assert.equal(composer.card("t1", "idle").notice, "Could not open the file picker: no file chooser is available");
    timers[0]?.action();
    assert.equal(composer.card("t1", "idle").notice, undefined);
  });
});

describe("the button with files attached", () => {
  it("is Send, enabled, for files and no text while the agent is idle or works, never Stop", async () => {
    const { composer } = setup();
    await composer.attach("t1", ["/f/a.txt"]);
    for (const status of ["idle", "done", "working", undefined] as const) {
      const card = composer.card("t1", status);
      assert.equal(card.button, "send", String(status));
      assert.equal(card.enabled, true, String(status));
    }
  });

  it("is a disabled Send while the agent waits for the person", async () => {
    const { composer, calls } = setup();
    await composer.attach("t1", ["/f/a.txt"]);
    assert.equal(composer.card("t1", "blocked").enabled, false);
    await composer.press("t1", composer.draft("t1"), "send", "blocked", BANG);
    assert.deepEqual(calls, []);
  });

  it("is Stop again once the files are removed", async () => {
    const { composer } = setup();
    await composer.attach("t1", ["/f/a.txt"]);
    composer.detach("t1", "/f/a.txt");
    assert.equal(composer.card("t1", "working").button, "stop");
  });
});

describe("sending files", () => {
  it("on this computer sends the original paths alone for files and no text, and copies nothing", async () => {
    const { composer, calls } = setup();
    await composer.attach("t1", ["/home/me/a.png", "/home/me/b.txt"]);
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
    assert.deepEqual(calls, [["send", "t1", "--", "/home/me/a.png\n/home/me/b.txt"]]);
  });

  it("sends the draft, a blank line and each path for text and two files", async () => {
    const { composer, calls } = setup();
    composer.edit("t1", "Compare these");
    await composer.attach("t1", ["/home/me/a.png", "/home/me/b.txt"]);
    await composer.submit("t1", composer.draft("t1"), "send", "idle", BANG);
    assert.deepEqual(calls, [["send", "t1", "--", "Compare these\n\n/home/me/a.png\n/home/me/b.txt"]]);
  });

  describe("while shell mode is on", () => {
    const REASON = "Shell mode sends a command; delete the ! to send files";

    async function shellWithFile(): Promise<Setup> {
      const test = setup();
      test.composer.edit("t1", "!cat");
      await test.composer.attach("t1", ["/home/me/a.txt"]);
      return test;
    }

    it("disables Send and says why, for a draft with a file and for a file alone", async () => {
      const { composer } = await shellWithFile();
      for (const draft of ["!cat", "!"]) {
        composer.edit("t1", draft);
        const card = composer.card("t1", "idle");
        assert.equal(card.button, "send");
        assert.equal(card.enabled, false);
        assert.equal(card.hint, REASON);
      }
    });

    it("sends nothing on a press or on Enter, and keeps the draft, the file and shell mode", async () => {
      const { composer, calls } = await shellWithFile();
      await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
      await composer.submit("t1", composer.draft("t1"), "send", "idle", BANG);
      assert.deepEqual(calls, []);
      assert.equal(composer.draft("t1"), "!cat");
      assert.deepEqual(names(composer, "t1"), ["a.txt"]);
      assert.equal(composer.card("t1", "idle").shell, true);
    });

    it("sends the draft and the file again once shell mode is turned off by deleting the !", async () => {
      const { composer, calls } = await shellWithFile();
      composer.edit("t1", "cat");
      const card = composer.card("t1", "idle");
      assert.equal(card.enabled, true);
      assert.equal(card.hint, undefined);
      await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
      assert.deepEqual(calls, [["send", "t1", "--", "cat\n\n/home/me/a.txt"]]);
    });

    it("sends the shell command again once the last file is removed", async () => {
      const { composer, calls } = await shellWithFile();
      composer.detach("t1", "/home/me/a.txt");
      const card = composer.card("t1", "idle");
      assert.equal(card.enabled, true);
      assert.equal(card.hint, undefined);
      await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
      assert.deepEqual(calls, [["send", "t1", "--", "!cat"]]);
    });

    it("keeps the wait for the person as the hint when the agent is blocked", async () => {
      const { composer } = await shellWithFile();
      const card = composer.card("t1", "blocked");
      assert.equal(card.enabled, false);
      assert.equal(card.hint, "Answer in the terminal.");
    });

    it("says nothing about files for a shell command with none attached", () => {
      const { composer } = setup();
      composer.edit("t1", "!ls");
      const card = composer.card("t1", "idle");
      assert.equal(card.enabled, true);
      assert.equal(card.hint, undefined);
    });
  });

  it("on another machine copies each file beside the terminal first, then sends the landed paths", async () => {
    const { composer, calls, answer, place } = setup();
    place.local = false;
    answer.next = copiesBeside("/var/tmp/hc-put");
    composer.edit("box/t1", "Look");
    await composer.attach("box/t1", ["/home/me/a.png", "/home/me/b.txt"]);
    await composer.press("box/t1", composer.draft("box/t1"), "send", "idle", BANG);
    assert.deepEqual(calls, [
      ["put", "--json", "box/t1", "/home/me/a.png"],
      ["put", "--json", "box/t1", "/home/me/b.txt"],
      ["send", "box/t1", "--", "Look\n\n/var/tmp/hc-put/a.png\n/var/tmp/hc-put/b.txt"],
    ]);
  });

  it("clears the draft and the chips of what was sent, and keeps a chip added while the send was in flight", async () => {
    const { composer, answer } = setup();
    const pending = held();
    answer.next = pending.answer;
    composer.edit("t1", "hi");
    await composer.attach("t1", ["/f/a.txt"]);
    const sending = composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
    await composer.attach("t1", ["/f/later.txt"]);
    pending.release();
    await sending;
    assert.equal(composer.draft("t1"), "");
    assert.deepEqual(names(composer, "t1"), ["later.txt"]);
  });

  it("does not ask for a second send while files are being copied", async () => {
    const { composer, calls, answer, place } = setup();
    place.local = false;
    const pending = held();
    answer.next = pending.answer;
    await composer.attach("box/t1", ["/f/a.txt"]);
    const first = composer.press("box/t1", composer.draft("box/t1"), "send", "idle", BANG);
    await composer.press("box/t1", composer.draft("box/t1"), "send", "idle", BANG);
    assert.equal(calls.length, 1);
    answer.next = copiesBeside();
    pending.release({ code: 0, stdout: JSON.stringify({ path: "/landed/a.txt" }), stderr: "" });
    await first;
  });

  describe("when a copy fails", () => {
    const FAILURES: { title: string; answer: HcAnswer | Error; error: string }[] = [
      {
        title: "hc put refuses",
        answer: { code: 1, stdout: "", stderr: "box is unreachable\nmore" },
        error: "b.txt could not be copied to the terminal's machine: box is unreachable",
      },
      {
        title: "hc put refuses without a word",
        answer: { code: 4, stdout: "", stderr: "" },
        error: "b.txt could not be copied to the terminal's machine: hc exited with code 4",
      },
      {
        title: "hc cannot run",
        answer: new Error("spawn hc ENOENT"),
        error: "b.txt could not be copied to the terminal's machine: spawn hc ENOENT",
      },
      {
        title: "hc put names a path that is not absolute",
        answer: { code: 0, stdout: JSON.stringify({ path: "b.txt" }), stderr: "" },
        error: "hc put did not say where b.txt landed",
      },
      {
        title: "hc put names no path",
        answer: { code: 0, stdout: "{}", stderr: "" },
        error: "hc put did not say where b.txt landed",
      },
      {
        title: "hc put prints no JSON",
        answer: { code: 0, stdout: "copied", stderr: "" },
        error: "hc put did not say where b.txt landed",
      },
    ];
    for (const { title, answer: failure, error } of FAILURES) {
      it(`sends nothing, keeps the draft and the chips, and shows why when ${title}`, async () => {
        const { composer, calls, answer, place } = setup();
        place.local = false;
        answer.next = async (args) => {
          if (args[0] === "put" && args[3] === "/f/b.txt") {
            if (failure instanceof Error) throw failure;
            return failure;
          }
          return copiesBeside()(args);
        };
        composer.edit("box/t1", "Look");
        await composer.attach("box/t1", ["/f/a.txt", "/f/b.txt", "/f/c.txt"]);
        await composer.press("box/t1", composer.draft("box/t1"), "send", "idle", BANG);
        assert.deepEqual(calls, [
          ["put", "--json", "box/t1", "/f/a.txt"],
          ["put", "--json", "box/t1", "/f/b.txt"],
        ]);
        assert.equal(composer.draft("box/t1"), "Look");
        assert.deepEqual(names(composer, "box/t1"), ["a.txt", "b.txt", "c.txt"]);
        const card = composer.card("box/t1", "idle");
        assert.equal(card.error, error);
        assert.equal(card.enabled, true);
      });
    }

    it("sends once the person presses again and every copy works", async () => {
      const { composer, calls, answer, place } = setup();
      place.local = false;
      answer.next = { code: 1, stdout: "", stderr: "flaky" };
      await composer.attach("box/t1", ["/f/a.txt"]);
      await composer.press("box/t1", composer.draft("box/t1"), "send", "idle", BANG);
      answer.next = copiesBeside();
      await composer.press("box/t1", composer.draft("box/t1"), "send", "idle", BANG);
      assert.deepEqual(calls.at(-1), ["send", "box/t1", "--", "/landed/a.txt"]);
      assert.deepEqual(names(composer, "box/t1"), []);
      assert.equal(composer.card("box/t1", "idle").error, undefined);
    });
  });

  it("keeps the draft and the chips and sends nothing when it is not known where the terminal runs", async () => {
    const { composer, calls, place } = setup();
    place.local = undefined;
    composer.edit("t1", "Look");
    await composer.attach("t1", ["/f/a.txt"]);
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
    assert.deepEqual(calls, []);
    assert.equal(composer.draft("t1"), "Look");
    assert.deepEqual(names(composer, "t1"), ["a.txt"]);
    assert.equal(composer.card("t1", "idle").error, "it is not known whether the terminal runs on this computer");
  });

  it("does not ask where the terminal runs for a message with no files", async () => {
    const { composer, calls, place } = setup();
    place.local = undefined;
    composer.edit("t1", "hi");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
    assert.deepEqual(calls, [["send", "t1", "--", "hi"]]);
  });

  it("keeps the files when the send itself fails", async () => {
    const { composer, answer } = setup();
    answer.next = { code: 1, stdout: "", stderr: "terminal gone" };
    composer.edit("t1", "hi");
    await composer.attach("t1", ["/f/a.txt"]);
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
    assert.deepEqual(names(composer, "t1"), ["a.txt"]);
    assert.equal(composer.draft("t1"), "hi");
    assert.equal(composer.card("t1", "idle").error, "terminal gone");
  });
});

/** A turn led by a person message, as the transcript holds it. */
const said = (id: string, text: string, startedAt: number | null): Turn => ({
  id,
  items: [
    { kind: "person", id, body: [{ kind: "text", text }], images: [] },
    { kind: "agent-text", id: `${id}-a`, body: [{ kind: "text", text: "ok" }] },
  ],
  startedAt,
  endedAt: startedAt,
  finished: true,
});
const SESSION = "session";
const view = (turns: Turn[], session: string = SESSION): Shown => ({ session, turns });
const EARLIER = [said("e1", "earlier", 100)];
/** What the draw of a conversation does: the upkeep of the terminal's pending messages, then the rows the same pane reads. */
const drawnRows = (composer: Composer, terminal: string, shown: Shown): PendingMessage[] => {
  composer.forgetAndClaimPending(terminal, shown);
  return composer.pendingRows(terminal, shown);
};
const texts = (composer: Composer, terminal: string, shown: Shown): string[] =>
  drawnRows(composer, terminal, shown).map((message) => message.text);

describe("the messages shown as pending after a press", () => {
  it("are the text and the file names of the press, from the press, with the newest transcript time as the baseline", async () => {
    const { composer, answer, clock } = setup();
    const inFlight = held();
    answer.next = inFlight.answer;
    composer.edit("t1", "Compare these");
    await composer.attach("t1", ["/home/me/a.png", "/home/me/b.txt"]);
    clock.now = 4000;
    const press = composer.press("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    const [message] = drawnRows(composer, "t1", view(EARLIER));
    assert.deepEqual(
      { text: message?.text, files: message?.files, at: message?.at, baseline: message?.baseline },
      { text: "Compare these", files: ["a.png", "b.txt"], at: 4000, baseline: 100 },
    );
    inFlight.release();
    await press;
    assert.equal(drawnRows(composer, "t1", view(EARLIER)).length, 1);
  });

  it("have no line break or space at their end, as the transcript holds the message the agent received", async () => {
    const { composer } = setup();
    composer.edit("t1", "first\nsecond\n");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(texts(composer, "t1", view(EARLIER)), ["first\nsecond"]);
  });

  it("have no baseline when the conversation held no turn with a time at the press", async () => {
    const { composer } = setup();
    composer.edit("t1", "hi");
    await composer.submit("t1", composer.draft("t1"), "send", "idle", BANG, view([]));
    assert.equal(drawnRows(composer, "t1", view([]))[0]?.baseline, undefined);
  });

  it("are gone once the transcript holds a turn that starts after the press with the same text", async () => {
    const { composer } = setup();
    composer.edit("t1", "hi");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    const landed = [...EARLIER, said("t2", "hi", 300)];
    assert.deepEqual(drawnRows(composer, "t1", view(landed)), []);
    assert.deepEqual(drawnRows(composer, "t1", view(EARLIER)), []);
  });

  it("stay when a message with other text arrives, as one typed in the terminal", async () => {
    const { composer } = setup();
    composer.edit("t1", "hi");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(texts(composer, "t1", view([...EARLIER, said("t2", "typed in the terminal", 300)])), ["hi"]);
  });

  it("keep the second message when the first lands while the second is being sent, with other text", async () => {
    const { composer, answer } = setup();
    composer.edit("t1", "m1");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    const second = held();
    answer.next = second.answer;
    composer.edit("t1", "m2");
    const press = composer.press("t1", composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    const m1Landed = view([...EARLIER, said("t2", "m1", 300)]);
    assert.deepEqual(texts(composer, "t1", m1Landed), ["m2"]);
    second.release();
    await press;
    assert.deepEqual(texts(composer, "t1", m1Landed), ["m2"]);
  });

  it("keep the second message when the first lands while the second is being sent, with the same text", async () => {
    const { composer, answer } = setup();
    composer.edit("t1", "ok");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    const second = held();
    answer.next = second.answer;
    composer.edit("t1", "ok");
    const press = composer.press("t1", composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    const oneLanded = view([...EARLIER, said("t2", "ok", 300)]);
    for (let look = 0; look < 3; look += 1) assert.equal(drawnRows(composer, "t1", oneLanded).length, 1);
    second.release();
    await press;
    assert.equal(drawnRows(composer, "t1", oneLanded).length, 1);
    assert.deepEqual(drawnRows(composer, "t1", view([...EARLIER, said("t2", "ok", 300), said("t3", "ok", 400)])), []);
  });

  it("are dropped 30 s after each press by the local clock", async () => {
    const { composer, clock } = setup();
    composer.edit("t1", "hi");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    clock.now = 1000 + 29_900;
    assert.equal(drawnRows(composer, "t1", view(EARLIER)).length, 1);
    clock.now = 1000 + 30_000;
    assert.deepEqual(drawnRows(composer, "t1", view(EARLIER)), []);
  });

  it("are judged at the time the view gives, so two looks at one moment agree", async () => {
    const { composer, clock } = setup();
    composer.edit("t1", "hi");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    clock.now = 1000 + 31_000;
    assert.equal(composer.pendingRows("t1", view(EARLIER), 1000 + 29_900).length, 1);
    assert.deepEqual(composer.pendingRows("t1", view(EARLIER), 1000 + 30_000), []);
  });

  it("are dropped, all of them, when the session changes", async () => {
    const { composer } = setup();
    composer.edit("t1", "hi");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(drawnRows(composer, "t1", { ...view(EARLIER, "after /clear"), askedAt: 1001 }), []);
    assert.deepEqual(drawnRows(composer, "t1", view(EARLIER)), []);
  });

  it("are gone for a send that failed, and the draft stays with its error", async () => {
    const { composer, answer } = setup();
    answer.next = { code: 1, stdout: "", stderr: "terminal gone" };
    composer.edit("t1", "hi");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(drawnRows(composer, "t1", view(EARLIER)), []);
    assert.equal(composer.draft("t1"), "hi");
    assert.equal(composer.card("t1", "idle").error, "terminal gone");
  });

  it("are gone for a send whose files could not be copied", async () => {
    const { composer, place } = setup();
    place.local = undefined;
    composer.edit("t1", "Look");
    await composer.attach("t1", ["/f/a.txt"]);
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(drawnRows(composer, "t1", view(EARLIER)), []);
  });

  it("leave an earlier message in place when a later one fails", async () => {
    const { composer, answer } = setup();
    composer.edit("t1", "m1");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    answer.next = { code: 1, stdout: "", stderr: "terminal gone" };
    composer.edit("t1", "m2");
    await composer.press("t1", composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    assert.deepEqual(texts(composer, "t1", view(EARLIER)), ["m1"]);
  });

  it("are none for a Stop press", async () => {
    const { composer } = setup();
    await composer.press("t1", composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    assert.deepEqual(drawnRows(composer, "t1", view(EARLIER)), []);
  });

  it("are none for a shell-mode send, which is a command and not a message", async () => {
    const { composer, calls } = setup();
    composer.edit("t1", "!ls");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(calls, [["send", "t1", "--", "!ls"]]);
    assert.deepEqual(drawnRows(composer, "t1", view(EARLIER)), []);
  });

  it("are kept for each terminal apart, and forgotten for a terminal that closed", async () => {
    const { composer } = setup();
    composer.edit("t1", "one");
    composer.edit("t2", "two");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    await composer.press("t2", composer.draft("t2"), "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(texts(composer, "t1", view(EARLIER)), ["one"]);
    assert.deepEqual(texts(composer, "t2", view(EARLIER)), ["two"]);
    composer.forgetClosed(new Set(["t2"]));
    assert.deepEqual(drawnRows(composer, "t1", view(EARLIER)), []);
    assert.deepEqual(texts(composer, "t2", view(EARLIER)), ["two"]);
  });
});

const SCREENS = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "..",
  "..",
  "agents",
  "claude-code",
  "tests",
  "fixtures",
);
const screenOf = (name: string): string => readFileSync(join(SCREENS, name), "utf8");

/** An `hc` that answers `read` with the screen the test sets, and accepts every other command. */
function showing(first: string): { answer: (args: string[]) => Promise<HcAnswer>; screen: { text: string } } {
  const screen = { text: first };
  return { screen, answer: async (args) => (args[0] === "read" ? { code: 0, stdout: screen.text, stderr: "" } : OK) };
}

/** A setup whose composer reads Claude Code's prompt off the terminal's screen, which shows `first` to begin with. */
function withPromptReading(first: string): Setup & { screen: { text: string } } {
  const made = setup(true);
  const terminal = showing(first);
  made.prompt.reader = readClaudeCodePrompt;
  made.answer.next = terminal.answer;
  return { ...made, screen: terminal.screen };
}

/** Makes every `hc` command named `command` (with `key` among its arguments, when given) answer `replacement` from now on, the others as before. */
function failing(made: Setup, command: string, replacement: HcAnswer, key?: string): void {
  const before = made.answer.next;
  made.answer.next = async (args) =>
    args[0] === command && (key === undefined || args.includes(key))
      ? replacement
      : typeof before === "function"
        ? before(args)
        : OK;
}

const HELD_MESSAGE = "The terminal's prompt has unsent text: “hello”. Send or clear it there, or";
/** What the card says when the message that waits is a queued one, and its draft is one that more text can follow. */
const QUEUED_HELD_MESSAGE =
  "A queued message waits: the terminal's prompt has unsent text: “hello”. Send or clear it there and it goes out, or";
const heldCard = (composer: Composer): Card["held"] => composer.card("t1", "idle").held;
/** The keys that delete the line the caret is on, which tells Herdr the draft was cleared, and the key that pastes it back. */
const CUT = ["keys", "t1", "ctrl+e", "ctrl+u"];
const PASTE = ["keys", "t1", "ctrl+y"];
/** The key that tells a hint, which any typed text hides, from a draft, and the one that takes it back. */
const SPACE = ["keys", "t1", "space"];
const UNSPACE = ["keys", "t1", "backspace"];
/** The `hc` commands of a look that finds a draft: the read, then the space, the reads that still show the draft, and the space taken back. */
const DRAFT_FOUND = [["read", "t1"], SPACE, ...Array.from({ length: 5 }, () => ["read", "t1"]), UNSPACE];
/** What the card says of a draft that more text would change: no way to send over it. */
const heldWithoutAction = (quoted: string): Card["held"] => ({
  message: `The terminal's prompt has unsent text: “${quoted}”. Send or clear it there.`,
  action: undefined,
});

type Caret = { row: number; col: number };

/**
 * A model of Claude Code's prompt behind `hc`: the text buffer as lines, a caret, a kill ring, a prompt suggestion that
 * shows while the buffer is empty, and a redraw lag. `read` answers the screen as Claude Code draws it (the box between
 * two rules, which the adapter reads); after a key the screen shown stays the earlier one for `lag` reads. The keys are
 * the ones the composer sends: space and backspace type and delete at the caret, ctrl+e goes to the end of the line, ctrl+u deletes to the start of the line (at the
 * start of a line it deletes the line break before it) and keeps what it deleted, ctrl+y puts the kill back at the
 * caret. `send` puts its text in at the caret and submits the whole buffer; Herdr's hold is modelled: a send fails
 * while a person's typed text is in the buffer and no ctrl+u came after it.
 */
class ModelTerminal {
  lines: string[];
  row: number;
  col: number;
  kill: string;
  suggestion: string | undefined;
  lag: number;
  width: number | undefined;
  /** The buffers submitted by a send, in order. */
  submitted: string[] = [];
  /** The `hc` commands that touched the terminal's keys. */
  keyCalls = 0;
  /** What the terminal answers to every `read`, instead of its screen. */
  mute: "dialog" | "fail" | undefined;
  /** Whether the `n`th read of the terminal (the first is 1) fails, as one `hc read` may while the others work. */
  unreadable: (n: number) => boolean = () => false;
  private held: boolean;
  private stale = 0;
  private shown: string;
  private reads = 0;
  private images = 0;
  private readonly hooks: { call: number; when: "before" | "after"; action: () => void }[] = [];

  constructor(
    options: { draft?: string; caret?: Caret; kill?: string; suggestion?: string; lag?: number; width?: number } = {},
  ) {
    const draft = options.draft ?? "";
    this.lines = draft.split("\n");
    this.row = options.caret?.row ?? this.lines.length - 1;
    this.col = options.caret?.col ?? this.lines[this.row]?.length ?? 0;
    this.kill = options.kill ?? "";
    this.suggestion = options.suggestion;
    this.lag = options.lag ?? 0;
    this.width = options.width;
    this.held = draft !== "";
    this.shown = this.render();
  }

  /** What the buffer holds. */
  buffer(): string {
    return this.lines.join("\n");
  }

  /** Whether what a test set to happen at a counted key or read waits, until `countFromHere`. */
  quiet = false;
  /** Starts the counts of keys and reads again, with the screen drawn as the prompt is now. */
  countFromHere(): void {
    this.quiet = false;
    this.keyCalls = 0;
    this.reads = 0;
    this.stale = 0;
    this.shown = this.render();
  }

  /** How many times the screen was read. */
  readCount(): number {
    return this.reads;
  }

  /** Runs `action` just before or just after the `call`th `hc keys`, as a person's typing between two of the composer's commands. */
  interfere(call: number, when: "before" | "after", action: () => void): void {
    this.hooks.push({ call, when, action });
  }

  /** A person types the text at the caret. */
  type(text: string): void {
    this.insert(text);
    this.held = true;
  }

  /** A person clears the prompt. */
  clear(): void {
    this.lines = [""];
    this.row = 0;
    this.col = 0;
    this.held = false;
  }

  answer = async (args: string[]): Promise<HcAnswer> => {
    if (args[0] === "read") return this.read();
    if (args[0] === "keys") return this.press(args.slice(2));
    if (args[0] === "send") return this.send(args.at(-1) ?? "");
    return OK;
  };

  private read(): HcAnswer {
    this.reads += 1;
    if (this.mute === "fail" || (!this.quiet && this.unreadable(this.reads)))
      return { code: 1, stdout: "", stderr: "terminal gone" };
    if (this.mute === "dialog") return { code: 0, stdout: screenOf("permission-dialog.txt"), stderr: "" };
    if (this.stale > 0) this.stale -= 1;
    else this.shown = this.render();
    return { code: 0, stdout: this.shown, stderr: "" };
  }

  private press(keys: string[]): HcAnswer {
    this.keyCalls += 1;
    this.run("before");
    for (const key of keys) this.apply(key);
    this.stale = this.lag;
    this.run("after");
    return OK;
  }

  private apply(key: string): void {
    if (key === "ctrl+e") this.col = this.lines[this.row]?.length ?? 0;
    if (key === "ctrl+u") this.deleteToLineStart();
    if (key === "ctrl+y") this.insert(this.kill);
    if (key === "ctrl+v") this.pasteImage();
    if (key === "space") this.insert(" ");
    if (key === "backspace") this.deleteBefore();
  }

  private deleteBefore(): void {
    const line = this.lines[this.row] ?? "";
    this.lines[this.row] = `${line.slice(0, Math.max(0, this.col - 1))}${line.slice(this.col)}`;
    this.col = Math.max(0, this.col - 1);
  }

  /** Claude Code attaches the clipboard's image and puts its numbered token at the caret, which holds the prompt like typed text does. */
  private pasteImage(): void {
    this.images += 1;
    this.insert(`[Image #${this.images}] `);
    this.held = true;
  }

  private run(when: "before" | "after"): void {
    if (this.quiet) return;
    for (const hook of this.hooks) if (hook.call === this.keyCalls && hook.when === when) hook.action();
  }

  private deleteToLineStart(): void {
    this.held = false;
    const line = this.lines[this.row] ?? "";
    if (this.col > 0) {
      this.kill = line.slice(0, this.col);
      this.lines[this.row] = line.slice(this.col);
      this.col = 0;
    } else if (this.row > 0) {
      this.kill = "\n";
      this.col = this.lines[this.row - 1]?.length ?? 0;
      this.lines.splice(this.row - 1, 2, (this.lines[this.row - 1] ?? "") + line);
      this.row -= 1;
    }
  }

  private send(text: string): HcAnswer {
    if (this.held) return { code: 1, stdout: "", stderr: "hc took longer than 30 s and was stopped" };
    this.insert(text);
    this.submitted.push(this.buffer());
    this.clear();
    return OK;
  }

  private insert(text: string): void {
    const line = this.lines[this.row] ?? "";
    const head = line.slice(0, this.col);
    const tail = line.slice(this.col);
    const parts = text.split("\n");
    const last = parts.at(-1) ?? "";
    if (parts.length === 1) {
      this.lines[this.row] = `${head}${last}${tail}`;
      this.col += last.length;
      return;
    }
    this.lines.splice(this.row, 1, `${head}${parts[0] ?? ""}`, ...parts.slice(1, -1), `${last}${tail}`);
    this.row += parts.length - 1;
    this.col = last.length;
  }

  /** The screen: the box between two rules as Claude Code draws it, the footer under it. */
  private render(): string {
    const rule = "─".repeat(60);
    const rows = this.buffer() === "" && this.suggestion !== undefined ? [`❯\u00a0${this.suggestion}`] : this.boxRows();
    return ["", "  Claude Code", "", rule, ...rows, rule, "  ⏵⏵ auto mode on (shift+tab to cycle)", ""].join("\n");
  }

  private boxRows(): string[] {
    const rows = this.lines.flatMap((line) => this.wrapped(line));
    return rows.map((text, index) => (index === 0 ? `❯\u00a0${text}` : text === "" ? "" : `  ${text}`));
  }

  /** The rows one line of the buffer is drawn on: one, or more when it is wider than the terminal. */
  private wrapped(line: string): string[] {
    const width = this.width;
    if (width === undefined || line.length <= width) return [line];
    const rows: string[] = [];
    for (let start = 0; start < line.length; start += width) rows.push(line.slice(start, start + width));
    return rows;
  }
}

/** A setup whose composer reads Claude Code's prompt off the model terminal. */
function withModel(options: ConstructorParameters<typeof ModelTerminal>[0] = {}): Setup & { terminal: ModelTerminal } {
  const made = setup(true);
  const terminal = new ModelTerminal(options);
  made.prompt.reader = readClaudeCodePrompt;
  made.answer.next = terminal.answer;
  return { ...made, terminal };
}

/** The `hc` commands a test sees, without the reads. */
const withoutReads = (calls: string[][]): string[][] => calls.filter((call) => call[0] !== "read");

describe("a send over text already in the terminal's prompt", () => {
  it("reads the screen once and then sends, when the prompt is empty", async () => {
    const { composer, calls } = withPromptReading(screenOf("empty.txt"));
    composer.edit("t1", "hi");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
    assert.deepEqual(calls, [
      ["read", "t1"],
      ["send", "t1", "--", "hi"],
    ]);
    assert.equal(composer.draft("t1"), "");
    assert.equal(heldCard(composer), undefined);
  });

  it("shows the pending message at the press, without waiting for the screen to be read or the send to end", async () => {
    const made = withPromptReading(screenOf("empty.txt"));
    const { composer, changes } = made;
    const inFlight = held();
    const before = made.answer.next;
    made.answer.next = (args) =>
      args[0] === "send" ? inFlight.answer(args) : typeof before === "function" ? before(args) : Promise.resolve(OK);
    composer.edit("t1", "hi");
    const press = composer.press("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(texts(composer, "t1", view(EARLIER)), ["hi"]);
    assert.equal(changes(), 1);
    await settle();
    assert.deepEqual(texts(composer, "t1", view(EARLIER)), ["hi"]);
    inFlight.release();
    await press;
  });

  it("reads the screen and sends nothing, when the prompt holds a draft, and names the draft on the card", async () => {
    const { composer, calls } = withPromptReading(screenOf("draft-one-line.txt"));
    composer.edit("t1", "hi");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(calls, DRAFT_FOUND);
    assert.deepEqual(heldCard(composer), { message: HELD_MESSAGE, action: "Send anyway" });
    assert.equal(composer.card("t1", "idle").error, undefined);
  });

  it("keeps the draft and the files, copies nothing and records no pending message", async () => {
    const { composer, calls, place } = withPromptReading(screenOf("draft-one-line.txt"));
    place.local = false;
    composer.edit("t1", "hi");
    await composer.attach("t1", ["/f/a.txt"]);
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(calls, DRAFT_FOUND);
    assert.equal(composer.draft("t1"), "hi");
    assert.deepEqual(names(composer, "t1"), ["a.txt"]);
    assert.deepEqual(drawnRows(composer, "t1", view(EARLIER)), []);
  });

  it("shows a long draft on one line, cut at 60 characters", async () => {
    const { composer } = withPromptReading(screenOf("draft-wrapped.txt"));
    composer.edit("t1", "hi");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
    assert.equal(
      heldCard(composer)?.message,
      "The terminal's prompt has unsent text: “x the quick brown fox jumps over the lazy dog the quick bro…”. Send or clear it there, or",
    );
  });

  it("shows a draft of several lines on one line", async () => {
    const { composer } = withPromptReading(screenOf("draft-two-lines.txt"));
    composer.edit("t1", "hi");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
    assert.equal(
      heldCard(composer)?.message,
      "The terminal's prompt has unsent text: “hello second line”. Send or clear it there, or",
    );
  });

  it("takes the notice off when the draft is edited", async () => {
    const { composer } = withPromptReading(screenOf("draft-one-line.txt"));
    composer.edit("t1", "hi");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
    composer.edit("t1", "hi there");
    assert.equal(heldCard(composer), undefined);
  });

  it("takes the notice off when a later press finds the prompt empty, and sends", async () => {
    const { composer, calls, screen } = withPromptReading(screenOf("draft-one-line.txt"));
    composer.edit("t1", "hi");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
    screen.text = screenOf("empty.txt");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
    assert.equal(heldCard(composer), undefined);
    assert.deepEqual(calls, [...DRAFT_FOUND, ["read", "t1"], ["send", "t1", "--", "hi"]]);
  });

  it("keeps the notice when a later press still finds the draft", async () => {
    const { composer, calls } = withPromptReading(screenOf("draft-one-line.txt"));
    composer.edit("t1", "hi");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
    await composer.submit("t1", composer.draft("t1"), "send", "idle", BANG);
    assert.deepEqual(calls, [...DRAFT_FOUND, ...DRAFT_FOUND]);
    assert.equal(heldCard(composer)?.message, HELD_MESSAGE);
  });

  it("keeps the notice for its own terminal only", async () => {
    const { composer } = withPromptReading(screenOf("draft-one-line.txt"));
    composer.edit("t1", "hi");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
    assert.equal(composer.card("t2", "idle").held, undefined);
  });

  it("drops the notice of a terminal that closed", async () => {
    const { composer } = withPromptReading(screenOf("draft-one-line.txt"));
    composer.edit("t1", "hi");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
    composer.forgetClosed(new Set(["t2"]));
    assert.equal(heldCard(composer), undefined);
  });

  describe("when the reading cannot tell, or the screen cannot be read", () => {
    const cases: { title: string; screen: string | undefined; hc: HcAnswer | Error }[] = [
      { title: "the screen is a permission dialog", screen: "permission-dialog.txt", hc: OK },
      { title: "the screen is the theme picker", screen: "theme-overlay.txt", hc: OK },
      {
        title: "`hc read` exits with an error",
        screen: undefined,
        hc: { code: 1, stdout: "", stderr: "terminal gone" },
      },
      { title: "`hc read` cannot run", screen: undefined, hc: new Error("hc not found") },
    ];
    for (const { title, screen, hc } of cases) {
      it(`sends as it does with no reading when ${title}`, async () => {
        const { composer, calls, answer, prompt } = setup();
        prompt.reader = readClaudeCodePrompt;
        answer.next = async (args) => {
          if (args[0] !== "read") return OK;
          if (hc instanceof Error) throw hc;
          return screen === undefined ? hc : { code: 0, stdout: screenOf(screen), stderr: "" };
        };
        composer.edit("t1", "hi");
        await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
        assert.deepEqual(calls, [
          ["read", "t1"],
          ["send", "t1", "--", "hi"],
        ]);
        assert.equal(composer.draft("t1"), "");
        assert.equal(heldCard(composer), undefined);
      });
    }
  });

  it("reads nothing for a terminal whose program has no prompt reading", async () => {
    const { composer, calls } = setup();
    composer.edit("t1", "hi");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
    assert.deepEqual(calls, [["send", "t1", "--", "hi"]]);
  });

  describe("a draft that more text would change", () => {
    const cases = [
      { title: "a bash command typed after the bang", file: "draft-shell-command.txt", quoted: "! ls" },
      { title: "the bang alone, with bash mode on", file: "shell-mode-empty.txt", quoted: "!" },
      { title: "a slash command with its menu open", file: "draft-slash-menu.txt", quoted: "/he" },
    ];
    for (const { title, file, quoted } of cases) {
      it(`names ${title} without offering Send anyway, and sends and presses nothing more`, async () => {
        const { composer, calls } = withPromptReading(screenOf(file));
        composer.edit("t1", "hi");
        await composer.press("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
        assert.deepEqual(heldCard(composer), heldWithoutAction(quoted));
        await composer.sendAnyway("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
        assert.deepEqual(calls, [["read", "t1"]]);
        assert.equal(composer.draft("t1"), "hi");
        assert.deepEqual(drawnRows(composer, "t1", view(EARLIER)), []);
      });
    }
  });

  it("reads nothing for a shell command, which a draft in the prompt does not change", async () => {
    const { composer, calls } = withPromptReading(screenOf("draft-one-line.txt"));
    composer.edit("t1", "!ls");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
    assert.deepEqual(calls, [["send", "t1", "--", "!ls"]]);
  });

  it("reads nothing for Stop", async () => {
    const { composer, calls } = withPromptReading(screenOf("draft-one-line.txt"));
    await composer.press("t1", composer.draft("t1"), "stop", "working", BANG);
    assert.deepEqual(calls, [["interrupt", "t1"]]);
  });

  it("reads nothing for a press the card refuses", async () => {
    const { composer, calls } = withPromptReading(screenOf("draft-one-line.txt"));
    composer.edit("t1", "hi");
    await composer.press("t1", composer.draft("t1"), "send", "blocked", BANG);
    assert.deepEqual(calls, []);
  });

  describe("Send anyway", () => {
    it("does nothing while the card holds no notice", async () => {
      const { composer, calls } = withPromptReading(screenOf("draft-one-line.txt"));
      composer.edit("t1", "hi");
      await composer.sendAnyway("t1", composer.draft("t1"), "send", "idle", BANG);
      assert.deepEqual(calls, []);
      assert.equal(composer.draft("t1"), "hi");
    });

    it("releases the hold with the keys that clear the line and put it back, sends the message after the draft, and counts as sent", async () => {
      const { composer, calls, terminal } = withModel({ draft: "hello" });
      composer.edit("t1", "hi");
      await composer.press("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
      calls.length = 0;
      await composer.sendAnyway("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
      assert.deepEqual(withoutReads(calls), [CUT, PASTE, ["send", "t1", "--", "\nhi"]]);
      assert.deepEqual(terminal.submitted, ["hello\nhi"]);
      assert.equal(terminal.buffer(), "");
      assert.equal(composer.draft("t1"), "");
      assert.equal(heldCard(composer), undefined);
      assert.equal(composer.card("t1", "idle").error, undefined);
      assert.deepEqual(texts(composer, "t1", view(EARLIER)), ["hi"]);
    });

    it("sends into the running turn, and queues nothing, though the person chose Queue", async () => {
      const { composer, terminal, chosen } = withModel({ draft: "hello" });
      chosen.mode = "queue";
      composer.edit("t1", "hi");
      await composer.submitOther("t1", composer.draft("t1"), "send", "working", BANG, view(EARLIER));
      assert.notEqual(heldCard(composer), undefined, "the steer was not held for the prompt's text");
      await composer.sendAnyway("t1", composer.draft("t1"), "send", "working", BANG, view(EARLIER));
      assert.deepEqual(terminal.submitted, ["hello\nhi"]);
      assert.deepEqual(composer.card("t1", "working").queued, []);
      assert.equal(composer.draft("t1"), "");
    });

    it("keeps the message pending until the transcript holds the draft and the message as one person message, then shows it no more", async () => {
      const { composer } = withModel({ draft: "hello" });
      composer.edit("t1", "hi");
      await composer.press("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
      await composer.sendAnyway("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
      const landed = [...EARLIER, said("t2", "hello\nhi", 300)];
      assert.deepEqual(drawnRows(composer, "t1", view(landed)), []);
      assert.deepEqual(drawnRows(composer, "t1", view(EARLIER)), []);
    });

    it("sends the files with the message, and clears them once sent", async () => {
      const { composer, terminal } = withModel({ draft: "hello" });
      composer.edit("t1", "Look");
      await composer.attach("t1", ["/f/a.txt"]);
      await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
      await composer.sendAnyway("t1", composer.draft("t1"), "send", "idle", BANG);
      assert.deepEqual(terminal.submitted, ["hello\nLook\n\n/f/a.txt"]);
      assert.deepEqual(names(composer, "t1"), []);
    });

    it("sends the message alone when the person cleared the prompt in the meantime", async () => {
      const { composer, calls, terminal } = withModel({ draft: "hello" });
      composer.edit("t1", "hi");
      await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
      terminal.clear();
      calls.length = 0;
      await composer.sendAnyway("t1", composer.draft("t1"), "send", "idle", BANG);
      assert.deepEqual(calls, [
        ["read", "t1"],
        ["send", "t1", "--", "hi"],
      ]);
      assert.deepEqual(terminal.submitted, ["hi"]);
      assert.equal(composer.draft("t1"), "");
    });

    it("keeps the draft, takes the pending message back and says why when the keys fail, sending nothing", async () => {
      const made = withModel({ draft: "hello" });
      const { composer, calls, terminal } = made;
      composer.edit("t1", "hi");
      await composer.press("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
      failing(made, "keys", { code: 1, stdout: "", stderr: "terminal gone" });
      calls.length = 0;
      await composer.sendAnyway("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
      assert.deepEqual(withoutReads(calls), [CUT]);
      assert.equal(composer.draft("t1"), "hi");
      assert.equal(composer.card("t1", "idle").error, "terminal gone");
      assert.deepEqual(drawnRows(composer, "t1", view(EARLIER)), []);
      assert.deepEqual(terminal.submitted, []);
      assert.equal(terminal.buffer(), "hello");
    });

    it("keeps the draft and says why when putting the deleted line back fails, sending nothing", async () => {
      const made = withModel({ draft: "hello" });
      const { composer, calls, terminal } = made;
      composer.edit("t1", "hi");
      await composer.press("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
      failing(made, "keys", { code: 1, stdout: "", stderr: "terminal gone" }, "ctrl+y");
      calls.length = 0;
      await composer.sendAnyway("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
      assert.deepEqual(withoutReads(calls), [CUT, PASTE]);
      assert.equal(composer.draft("t1"), "hi");
      assert.equal(composer.card("t1", "idle").error, "terminal gone");
      assert.deepEqual(drawnRows(composer, "t1", view(EARLIER)), []);
      assert.deepEqual(terminal.submitted, []);
    });

    it("sends nothing, and says why, when the prompt now holds a draft that more text would change", async () => {
      const { composer, calls, screen } = withPromptReading(screenOf("draft-one-line.txt"));
      composer.edit("t1", "hi");
      await composer.press("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
      screen.text = screenOf("draft-shell-command.txt");
      calls.length = 0;
      await composer.sendAnyway("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
      assert.deepEqual(calls, [["read", "t1"]]);
      assert.equal(composer.draft("t1"), "hi");
      assert.equal(
        composer.card("t1", "idle").error,
        "The terminal's prompt now holds text that a message added to it would change. Send or clear it there.",
      );
      assert.deepEqual(drawnRows(composer, "t1", view(EARLIER)), []);
    });

    it("keeps the draft, takes the pending message back and says why when the send fails", async () => {
      const made = withModel({ draft: "hello" });
      const { composer, terminal } = made;
      composer.edit("t1", "hi");
      await composer.press("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
      failing(made, "send", { code: 1, stdout: "", stderr: "terminal gone" });
      await composer.sendAnyway("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
      assert.equal(composer.draft("t1"), "hi");
      assert.equal(composer.card("t1", "idle").error, "terminal gone");
      assert.deepEqual(drawnRows(composer, "t1", view(EARLIER)), []);
      assert.deepEqual(terminal.submitted, []);
      assert.equal(terminal.buffer(), "hello");
    });

    it("is refused while the agent waits for the person", async () => {
      const { composer, calls } = withPromptReading(screenOf("draft-one-line.txt"));
      composer.edit("t1", "hi");
      await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
      calls.length = 0;
      await composer.sendAnyway("t1", composer.draft("t1"), "send", "blocked", BANG);
      assert.deepEqual(calls, []);
    });

    it("goes away with the notice when shell mode is switched, as a shell command is sent as it is and would wait on the draft", async () => {
      const { composer, calls } = withPromptReading(screenOf("draft-one-line.txt"));
      composer.edit("t1", "ls");
      await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
      composer.edit("t1", "!ls");
      assert.equal(heldCard(composer), undefined);
      calls.length = 0;
      await composer.sendAnyway("t1", composer.draft("t1"), "send", "idle", BANG);
      assert.deepEqual(calls, []);
      assert.equal(composer.draft("t1"), "!ls");
    });

    it("is refused while a send is in flight", async () => {
      const made = withModel({ draft: "hello" });
      const { composer, calls } = made;
      composer.edit("t1", "hi");
      await composer.press("t1", composer.draft("t1"), "send", "idle", BANG);
      const before = made.answer.next;
      const inFlight = held();
      const through = (args: string[]): Promise<HcAnswer> =>
        typeof before === "function" ? before(args) : Promise.resolve(OK);
      made.answer.next = (args) =>
        args[0] === "keys" ? inFlight.answer(args).then(() => through(args)) : through(args);
      calls.length = 0;
      const first = composer.sendAnyway("t1", composer.draft("t1"), "send", "idle", BANG);
      await settle();
      await composer.sendAnyway("t1", composer.draft("t1"), "send", "idle", BANG);
      inFlight.release();
      await first;
      assert.deepEqual(
        calls.filter((call) => call[0] === "send"),
        [["send", "t1", "--", "\nhi"]],
      );
    });
  });
});

describe("Send anyway against a model of Claude Code's prompt", () => {
  const NOT_RESTORED =
    "The terminal's prompt did not come back as it was after the keys were sent, and the message was not sent. Check what it holds in the terminal.";
  const UNREADABLE =
    "The terminal's prompt could not be read after its line was cut, so the message was not sent. If a line is missing there, Ctrl+Y in the terminal puts it back.";
  /** The most screens Send anyway reads: the one before the keys, then the bound for the cut and the bound for the paste. */
  const MOST_READS = 1 + 2 * PROMPT_POLL_READS;
  const readsOf = (calls: string[][]): number => calls.filter((call) => call[0] === "read").length;

  /**
   * Presses Send over the model's draft, which shows the notice, then Send anyway. What the test reads (the commands, the
   * waits, the terminal's counts and what is set to happen at them) starts after the first press.
   */
  async function sendAnywayOver(made: Setup & { terminal: ModelTerminal }, message = "hi"): Promise<void> {
    made.composer.edit("t1", message);
    made.terminal.quiet = true;
    await made.composer.press("t1", made.composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    assert.equal(heldCard(made.composer)?.action, "Send anyway");
    made.calls.length = 0;
    made.timers.length = 0;
    made.terminal.countFromHere();
    await made.composer.sendAnyway("t1", made.composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
  }

  /** Nothing was sent: the card keeps the message and says only `why`. */
  function keptWithError(made: Setup, why: string): void {
    assert.equal(made.composer.draft("t1"), "hi");
    assert.equal(made.composer.card("t1", "idle").error, why);
    assert.deepEqual(drawnRows(made.composer, "t1", view(EARLIER)), []);
  }

  it("submits the draft and the message when the cut is drawn at once and the paste too, reading only until it saw each", async () => {
    const made = withModel({ draft: "hello" });
    await sendAnywayOver(made);
    assert.deepEqual(made.terminal.submitted, ["hello\nhi"]);
    assert.equal(made.terminal.buffer(), "");
    assert.equal(readsOf(made.calls), 3);
    assert.equal(made.composer.draft("t1"), "");
  });

  it("waits for a cut and a paste that are drawn late, as long as they are drawn within the bound", async () => {
    const made = withModel({ draft: "hello", lag: PROMPT_POLL_READS - 1 });
    await sendAnywayOver(made);
    assert.deepEqual(made.terminal.submitted, ["hello\nhi"]);
    assert.equal(readsOf(made.calls), 1 + 2 * PROMPT_POLL_READS);
  });

  it("asks the composer's timer for each wait, at the named interval", async () => {
    const made = withModel({ draft: "hello", lag: 2 });
    await sendAnywayOver(made);
    const polls = made.timers.filter((timer) => timer.milliseconds === PROMPT_POLL_MS);
    assert.equal(polls.length, readsOf(made.calls) - 1);
  });

  it("sends the message alone when the cut is never drawn within the bound, and the cut line stays in the kill ring", async () => {
    const made = withModel({ draft: "hello", lag: PROMPT_POLL_READS });
    await sendAnywayOver(made);
    assert.deepEqual(made.terminal.submitted, ["hi"]);
    assert.equal(made.terminal.kill, "hello");
    assert.deepEqual(withoutReads(made.calls), [CUT, ["send", "t1", "--", "hi"]]);
    assert.equal(readsOf(made.calls), 1 + PROMPT_POLL_READS);
    assert.equal(made.timers.filter((timer) => timer.milliseconds === PROMPT_POLL_MS).length, PROMPT_POLL_READS);
    assert.equal(made.composer.draft("t1"), "");
  });

  it("puts a draft that ends in an empty line back as it was, and never submits its text joined to the message", async () => {
    const made = withModel({ draft: "hello\n" });
    await sendAnywayOver(made);
    assert.deepEqual(made.terminal.submitted, ["hello\n\nhi"]);
    assert.ok(!made.terminal.submitted.includes("hellohi"));
  });

  it("sends the message alone, without pasting, when a suggestion whose keys are drawn late fills the box and an older deletion is in the kill ring", async () => {
    const made = withModel({ suggestion: "run the tests", kill: "old", lag: 50 });
    await sendAnywayOver(made);
    assert.deepEqual(made.terminal.submitted, ["hi"]);
    assert.equal(made.terminal.kill, "old");
    assert.equal(made.terminal.buffer(), "");
    assert.deepEqual(withoutReads(made.calls), [CUT, ["send", "t1", "--", "hi"]]);
    assert.equal(made.terminal.keyCalls, 1);
    assert.equal(readsOf(made.calls), 1 + PROMPT_POLL_READS);
  });

  it("submits exactly the draft and the message when an older deletion is in the kill ring", async () => {
    const made = withModel({ draft: "hello", kill: "old" });
    await sendAnywayOver(made);
    assert.deepEqual(made.terminal.submitted, ["hello\nhi"]);
  });

  it("submits both lines and the message of a draft of two lines, the caret at its end", async () => {
    const made = withModel({ draft: "hello\nsecond line" });
    await sendAnywayOver(made);
    assert.deepEqual(made.terminal.submitted, ["hello\nsecond line\nhi"]);
  });

  it("puts the message in at the caret of a draft whose caret is on its first line, with nothing lost", async () => {
    const made = withModel({ draft: "hello\nsecond line", caret: { row: 0, col: 0 } });
    await sendAnywayOver(made);
    assert.deepEqual(made.terminal.submitted, ["hello\nhi\nsecond line"]);
  });

  it("submits a draft that is wrapped over two rows of the screen whole, followed by the message", async () => {
    const long = "the quick brown fox jumps over the lazy dog";
    const made = withModel({ draft: long, width: 20 });
    await sendAnywayOver(made);
    assert.deepEqual(made.terminal.submitted, [`${long}\nhi`]);
  });

  it("sends nothing and loses nothing when a key was typed between the read and the cut", async () => {
    const made = withModel({ draft: "hello" });
    made.terminal.interfere(1, "before", () => made.terminal.type("x"));
    await sendAnywayOver(made);
    assert.deepEqual(made.terminal.submitted, []);
    assert.equal(made.terminal.buffer(), "hellox");
    assert.deepEqual(withoutReads(made.calls), [CUT, PASTE]);
    keptWithError(made, NOT_RESTORED);
  });

  it("sends nothing and loses nothing when a key was typed between the cut and the paste", async () => {
    const made = withModel({ draft: "hello" });
    made.terminal.interfere(2, "before", () => made.terminal.type("x"));
    await sendAnywayOver(made);
    assert.deepEqual(made.terminal.submitted, []);
    assert.equal(made.terminal.buffer(), "xhello");
    keptWithError(made, NOT_RESTORED);
  });

  it("pastes nothing and sends nothing when the screen after the cut is a dialog", async () => {
    const made = withModel({ draft: "hello" });
    made.terminal.interfere(1, "after", () => (made.terminal.mute = "dialog"));
    await sendAnywayOver(made);
    assert.deepEqual(withoutReads(made.calls), [CUT]);
    assert.deepEqual(made.terminal.submitted, []);
    assert.equal(made.terminal.kill, "hello");
    keptWithError(made, UNREADABLE);
  });

  it("pastes nothing and sends nothing when reading the screen after the cut fails", async () => {
    const made = withModel({ draft: "hello" });
    made.terminal.interfere(1, "after", () => (made.terminal.mute = "fail"));
    await sendAnywayOver(made);
    assert.deepEqual(withoutReads(made.calls), [CUT]);
    assert.deepEqual(made.terminal.submitted, []);
    keptWithError(made, UNREADABLE);
  });

  it("sends nothing, keeps the message and the files, and reads only up to the bound when the paste is never seen", async () => {
    const made = withModel({ draft: "hello" });
    made.terminal.interfere(2, "before", () => (made.terminal.lag = 1000));
    await made.composer.attach("t1", ["/f/a.txt"]);
    await sendAnywayOver(made);
    assert.deepEqual(made.terminal.submitted, []);
    assert.equal(made.terminal.buffer(), "hello");
    assert.deepEqual(withoutReads(made.calls), [CUT, PASTE]);
    assert.ok(readsOf(made.calls) <= MOST_READS);
    assert.equal(readsOf(made.calls), 1 + 1 + PROMPT_POLL_READS);
    assert.deepEqual(names(made.composer, "t1"), ["a.txt"]);
    keptWithError(made, NOT_RESTORED);
  });

  it("reads no more screens than the bound allows, on every path that ends without a send", async () => {
    for (const lag of [PROMPT_POLL_READS, 3 * PROMPT_POLL_READS]) {
      const made = withModel({ draft: "hello", lag });
      await sendAnywayOver(made);
      assert.ok(readsOf(made.calls) <= MOST_READS, `lag ${lag}`);
    }
  });

  describe("a box that cannot be a suggestion, where the cut shows no change", () => {
    const NOT_MOVED =
      "The terminal's prompt did not change after its line was cut, so the message was not sent. If a line is missing there, Ctrl+Y in the terminal puts it back.";
    const EMPTY_FIRST_ROW = { draft: "\nsecond line", caret: { row: 0, col: 0 } };

    /** Nothing was sent or pasted, the notice says why, and the card keeps the message and stays enabled. */
    function movedNothing(made: Setup & { terminal: ModelTerminal }): void {
      assert.deepEqual(made.terminal.submitted, []);
      assert.deepEqual(withoutReads(made.calls), [CUT]);
      keptWithError(made, NOT_MOVED);
      assert.equal(made.composer.card("t1", "idle").enabled, true);
    }

    it("sends nothing when the draft's first row is empty with the caret on it, where the cut deletes nothing, though the box holds text below", async () => {
      const made = withModel(EMPTY_FIRST_ROW);
      await sendAnywayOver(made);
      movedNothing(made);
      assert.equal(made.terminal.buffer(), EMPTY_FIRST_ROW.draft);
      assert.equal(readsOf(made.calls), 1 + PROMPT_POLL_READS);
    });

    it("sends nothing when a draft of two rows is cut and the redraw comes later than the bound", async () => {
      const made = withModel({ draft: "hello\nsecond line", lag: PROMPT_POLL_READS });
      await sendAnywayOver(made);
      movedNothing(made);
      assert.equal(made.terminal.kill, "second line");
    });

    it("keeps a queued message first, with the card enabled, and sends nothing", async () => {
      const made = withModel(EMPTY_FIRST_ROW);
      made.composer.edit("t1", "one");
      await made.composer.submitOther("t1", made.composer.draft("t1"), "send", "working", BANG, view(EARLIER));
      made.composer.edit("t1", "typing");
      await turnEnds(made.composer);
      assert.equal(heldCard(made.composer)?.action, "Send anyway");
      made.calls.length = 0;
      await made.composer.sendAnyway("t1", made.composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
      assert.deepEqual(made.terminal.submitted, []);
      assert.deepEqual(sendsOf(made.calls), []);
      assert.deepEqual(rows(made.composer, "idle"), ["one"]);
      assert.equal(made.composer.card("t1", "idle").error, NOT_MOVED);
      assert.equal(made.composer.card("t1", "idle").enabled, true);
    });

    it("sends the message alone over a box of one row that may be a suggestion, as before", async () => {
      const made = withModel({ draft: "hello", lag: PROMPT_POLL_READS });
      await sendAnywayOver(made);
      assert.deepEqual(made.terminal.submitted, ["hi"]);
      assert.deepEqual(withoutReads(made.calls), [CUT, ["send", "t1", "--", "hi"]]);
    });

    it("still puts a two-row draft back and sends the message after it when the cut is drawn", async () => {
      const made = withModel({ draft: "hello\nsecond line" });
      await sendAnywayOver(made);
      assert.deepEqual(made.terminal.submitted, ["hello\nsecond line\nhi"]);
    });
  });

  describe("a screen that cannot be read after the cut", () => {
    /** Send anyway reads once before the cut, so the bound starts at its second read. */
    const FIRST_AFTER_CUT = 2;
    const LAST_IN_BOUND = FIRST_AFTER_CUT + PROMPT_POLL_READS - 1;
    const pollsOf = (made: Setup): number =>
      made.timers.filter((timer) => timer.milliseconds === PROMPT_POLL_MS).length;

    it("is one of the bound's reads, and the paste and the send follow once a later read shows the cut", async () => {
      const made = withModel({ draft: "hello" });
      made.terminal.unreadable = (n) => n === FIRST_AFTER_CUT;
      await sendAnywayOver(made);
      assert.deepEqual(made.terminal.submitted, ["hello\nhi"]);
      assert.deepEqual(
        withoutReads(made.calls).map((call) => call[0]),
        ["keys", "keys", "send"],
      );
    });

    it("sends nothing and pastes nothing when every read after the cut fails, and says the prompt could not be read", async () => {
      const made = withModel({ draft: "hello" });
      made.terminal.unreadable = (n) => n >= FIRST_AFTER_CUT;
      await sendAnywayOver(made);
      assert.deepEqual(withoutReads(made.calls), [CUT]);
      assert.deepEqual(made.terminal.submitted, []);
      assert.equal(made.terminal.kill, "hello");
      keptWithError(made, UNREADABLE);
      assert.equal(readsOf(made.calls), 1 + PROMPT_POLL_READS);
      assert.equal(pollsOf(made), PROMPT_POLL_READS);
    });

    it("is unseen, not unread, when failing reads alternate with unchanged ones to the end of the bound: the message goes alone", async () => {
      const made = withModel({ draft: "hello", lag: 3 * PROMPT_POLL_READS });
      made.terminal.unreadable = (n) => n >= FIRST_AFTER_CUT && (n - FIRST_AFTER_CUT) % 2 === 0;
      await sendAnywayOver(made);
      assert.deepEqual(made.terminal.submitted, ["hi"]);
      assert.deepEqual(withoutReads(made.calls), [CUT, ["send", "t1", "--", "hi"]]);
      assert.equal(readsOf(made.calls), 1 + PROMPT_POLL_READS);
      assert.equal(pollsOf(made), PROMPT_POLL_READS);
    });

    it("is unread when the bound ends on a read that fails after reads that could be told", async () => {
      const made = withModel({ draft: "hello", lag: 3 * PROMPT_POLL_READS });
      made.terminal.unreadable = (n) => n === LAST_IN_BOUND;
      await sendAnywayOver(made);
      assert.deepEqual(withoutReads(made.calls), [CUT]);
      assert.deepEqual(made.terminal.submitted, []);
      keptWithError(made, UNREADABLE);
      assert.equal(readsOf(made.calls), 1 + PROMPT_POLL_READS);
    });

    it("counts a failed read after the paste as one of that bound's reads too", async () => {
      const made = withModel({ draft: "hello" });
      made.terminal.unreadable = (n) => n === FIRST_AFTER_CUT + 2;
      await sendAnywayOver(made);
      assert.deepEqual(made.terminal.submitted, ["hello\nhi"]);
      assert.deepEqual(
        withoutReads(made.calls).map((call) => call[0]),
        ["keys", "keys", "send"],
      );
    });
  });
});

const sendsOf = (calls: string[][]): string[][] => calls.filter((call) => call[0] === "send");
const rows = (composer: Composer, status: Status | undefined = "working"): string[] =>
  composer.card("t1", status).queued.map((row) => row.text);

/** The agent's turn ends: it was seen working, then seen in `status`. */
async function turnEnds(composer: Composer, status: Status = "idle", shown: Shown = view(EARLIER)): Promise<void> {
  await composer.observe("t1", "working", shown);
  await composer.observe("t1", status, shown);
}

describe("a message typed while the agent works", () => {
  it("is steered by Enter, sent at once, by default", async () => {
    const { composer, calls } = setup();
    composer.edit("t1", "hi");
    await composer.submit("t1", composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    assert.deepEqual(calls, [["send", "t1", "--", "hi"]]);
    assert.deepEqual(rows(composer), []);
    assert.equal(composer.card("t1", "working").mode, "steer");
  });

  it("is steered with the terminal's prompt checked first and the pending bubble shown", async () => {
    const { composer, calls } = withPromptReading(screenOf("empty.txt"));
    composer.edit("t1", "hi");
    await composer.submit("t1", composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    assert.deepEqual(calls, [
      ["read", "t1"],
      ["send", "t1", "--", "hi"],
    ]);
    assert.deepEqual(texts(composer, "t1", view(EARLIER)), ["hi"]);
  });

  it("is queued by Cmd/Ctrl+Enter: nothing is sent, the draft and the files clear and a row appears", async () => {
    const { composer, calls } = setup();
    composer.edit("t1", "later");
    await composer.attach("t1", ["/f/a.txt"]);
    await composer.submitOther("t1", composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    assert.deepEqual(calls, []);
    assert.equal(composer.draft("t1"), "");
    assert.deepEqual(names(composer, "t1"), []);
    const [row] = composer.card("t1", "working").queued;
    assert.deepEqual({ text: row?.text, files: row?.files }, { text: "later", files: ["a.txt"] });
    assert.deepEqual(drawnRows(composer, "t1", view(EARLIER)), []);
  });

  it("asks the view to redraw when it is queued", async () => {
    const { composer, changes } = setup();
    composer.edit("t1", "later");
    const before = changes();
    await composer.submitOther("t1", composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    assert.ok(changes() > before);
  });

  it("is queued by Enter, and steered by Cmd/Ctrl+Enter, once the person chose Queue", async () => {
    const { composer, calls, chosen } = setup();
    chosen.mode = "queue";
    assert.equal(composer.card("t1", "working").mode, "queue");
    composer.edit("t1", "waits");
    await composer.submit("t1", composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    composer.edit("t1", "now");
    await composer.submitOther("t1", composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    assert.deepEqual(calls, [["send", "t1", "--", "now"]]);
    assert.deepEqual(rows(composer), ["waits"]);
  });

  it("follows the choice when the round send button is pressed", async () => {
    const { composer, calls, chosen } = setup();
    composer.edit("t1", "steered");
    await composer.press("t1", composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    chosen.mode = "queue";
    composer.edit("t1", "queued");
    await composer.press("t1", composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    assert.deepEqual(calls, [["send", "t1", "--", "steered"]]);
    assert.deepEqual(rows(composer), ["queued"]);
  });

  it("goes by the person's choice as it stands at the press, for every terminal", () => {
    const { composer, chosen } = setup();
    composer.edit("t1", "typed before the choice");
    chosen.mode = "queue";
    assert.equal(composer.card("t1", "working").mode, "queue");
    assert.equal(composer.card("t2", "working").mode, "queue");
  });

  it("can wait for the turn only while the agent works and shell mode is off", () => {
    const { composer } = setup();
    const waits = (status: Status | undefined): boolean => composer.card("t1", status).queueable;
    assert.equal(waits("working"), true);
    assert.deepEqual([waits("idle"), waits("done"), waits("blocked"), waits(undefined)], [false, false, false, false]);
    composer.edit("t1", "!ls");
    assert.equal(waits("working"), false);
  });

  it("is sent at once by both keys while the agent is idle, whichever the person chose", async () => {
    const { composer, calls, chosen } = setup();
    composer.edit("t1", "one");
    await composer.submit("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    composer.edit("t1", "two");
    await composer.submitOther("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    chosen.mode = "queue";
    composer.edit("t1", "three");
    await composer.submit("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    composer.edit("t1", "four");
    await composer.submitOther("t1", composer.draft("t1"), "send", "done", BANG, view(EARLIER));
    composer.edit("t1", "five");
    await composer.submitOther("t1", composer.draft("t1"), "send", undefined, BANG, view(EARLIER));
    assert.deepEqual(
      sendsOf(calls).map((call) => call[3]),
      ["one", "two", "three", "four", "five"],
    );
    assert.deepEqual(rows(composer, "idle"), []);
  });

  it("is sent at once as a shell command by both keys, since a shell command is never queued", async () => {
    const { composer, calls, chosen } = setup();
    composer.edit("t1", "!ls");
    await composer.submitOther("t1", composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    chosen.mode = "queue";
    composer.edit("t1", "!pwd");
    await composer.submit("t1", composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    assert.deepEqual(calls, [
      ["send", "t1", "--", "!ls"],
      ["send", "t1", "--", "!pwd"],
    ]);
    assert.deepEqual(rows(composer), []);
  });

  it("is not queued while the agent waits for the person, or when there is nothing to queue", async () => {
    const { composer, calls } = setup();
    composer.edit("t1", "hi");
    await composer.submitOther("t1", composer.draft("t1"), "send", "blocked", BANG, view(EARLIER));
    composer.edit("t1", "  ");
    await composer.submitOther("t1", composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    assert.deepEqual(calls, []);
    assert.deepEqual(rows(composer, "blocked"), []);
    assert.equal(composer.draft("t1"), "  ");
  });

  it("can be queued with files alone", async () => {
    const { composer } = setup();
    await composer.attach("t1", ["/f/a.png"]);
    await composer.submitOther("t1", composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    assert.deepEqual(
      composer.card("t1", "working").queued.map((row) => [row.text, row.files]),
      [["", ["a.png"]]],
    );
  });

  it("is queued while a send is in flight, and stays there once that landed", async () => {
    const { composer, answer } = setup();
    const inFlight = held();
    answer.next = inFlight.answer;
    composer.edit("t1", "first");
    const sending = composer.submit("t1", composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    composer.edit("t1", "second");
    await composer.submitOther("t1", composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    assert.equal(composer.draft("t1"), "");
    inFlight.release();
    await sending;
    assert.deepEqual(rows(composer), ["second"]);
  });

  it("still stops the agent for an empty draft, whichever the person chose, and the empty draft queues nothing", async () => {
    const { composer, calls, chosen } = setup();
    chosen.mode = "queue";
    await composer.press("t1", composer.draft("t1"), "stop", "working", BANG, view(EARLIER));
    await composer.submitOther("t1", composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    assert.deepEqual(calls, [["interrupt", "t1"]]);
    assert.deepEqual(rows(composer), []);
  });
});

describe("the queued messages when the turn ends", () => {
  async function queued(composer: Composer, ...messages: string[]): Promise<void> {
    for (const text of messages) {
      composer.edit("t1", text);
      await composer.submitOther("t1", composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    }
  }

  it("sends the oldest once, through the pending bubble, and the next waits for the turn that send starts", async () => {
    const { composer, calls } = setup();
    await queued(composer, "one", "two");
    await turnEnds(composer);
    assert.deepEqual(calls, [["send", "t1", "--", "one"]]);
    assert.deepEqual(rows(composer, "idle"), ["two"]);
    assert.deepEqual(texts(composer, "t1", view(EARLIER)), ["one"]);
    await composer.observe("t1", "idle", view(EARLIER));
    await composer.observe("t1", "idle", view(EARLIER));
    assert.equal(sendsOf(calls).length, 1);
    await turnEnds(composer, "done");
    assert.deepEqual(
      sendsOf(calls).map((call) => call[3]),
      ["one", "two"],
    );
    assert.deepEqual(rows(composer, "idle"), []);
  });

  it("sends nothing while the agent works", async () => {
    const { composer, calls } = setup();
    await queued(composer, "one");
    await composer.observe("t1", "working", view(EARLIER));
    await composer.observe("t1", "working", view(EARLIER));
    assert.deepEqual(calls, []);
    await composer.observe("t1", "idle", view(EARLIER));
    assert.equal(sendsOf(calls).length, 1);
  });

  it("sends at the first idle look after queueing, though the agent was never seen working", async () => {
    const { composer, calls } = setup();
    await queued(composer, "one");
    await composer.observe("t1", "idle", view(EARLIER));
    assert.deepEqual(
      sendsOf(calls).map((call) => call[3]),
      ["one"],
    );
  });

  it("sends nothing for a terminal that never queued anything, whatever the agent's states", async () => {
    const { composer, calls } = setup();
    await composer.observe("t1", "idle", view(EARLIER));
    await turnEnds(composer);
    assert.deepEqual(calls, []);
  });

  it("sends nothing while the agent waits for the person, and sends once the turn it was in ends", async () => {
    const { composer, calls } = setup();
    await queued(composer, "one");
    await composer.observe("t1", "working", view(EARLIER));
    await composer.observe("t1", "blocked", view(EARLIER));
    await composer.observe("t1", "blocked", view(EARLIER));
    await composer.observe("t1", undefined, view(EARLIER));
    assert.deepEqual(calls, []);
    await composer.observe("t1", "working", view(EARLIER));
    await composer.observe("t1", "idle", view(EARLIER));
    assert.deepEqual(
      sendsOf(calls).map((call) => call[3]),
      ["one"],
    );
  });

  it("sends the files that were queued with the message", async () => {
    const { composer, calls } = setup();
    composer.edit("t1", "look");
    await composer.attach("t1", ["/f/a.txt"]);
    await composer.submitOther("t1", composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    await turnEnds(composer);
    assert.deepEqual(calls, [["send", "t1", "--", "look\n\n/f/a.txt"]]);
    assert.deepEqual(
      drawnRows(composer, "t1", view(EARLIER)).map((message) => message.files),
      [["a.txt"]],
    );
  });

  it("does not touch the draft the person is typing", async () => {
    const { composer } = setup();
    await queued(composer, "one");
    composer.edit("t1", "typing");
    await turnEnds(composer);
    assert.equal(composer.draft("t1"), "typing");
  });

  it("keeps a message in its place and says why when `hc send` fails", async () => {
    const { composer, answer } = setup();
    await queued(composer, "one", "two");
    answer.next = { code: 1, stdout: "", stderr: "terminal t1 is gone" };
    await turnEnds(composer);
    assert.deepEqual(rows(composer, "idle"), ["one", "two"]);
    assert.equal(composer.card("t1", "idle").error, "terminal t1 is gone");
    assert.deepEqual(drawnRows(composer, "t1", view(EARLIER)), []);
  });

  it("tries again at the next look when a send of the person's is in flight at the turn's end", async () => {
    const { composer, calls, answer } = setup();
    await queued(composer, "one");
    const inFlight = held();
    answer.next = inFlight.answer;
    composer.edit("t1", "mine");
    const sending = composer.submit("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    await turnEnds(composer);
    assert.deepEqual(rows(composer, "idle"), ["one"]);
    inFlight.release();
    await sending;
    answer.next = OK;
    await composer.observe("t1", "idle", view(EARLIER));
    assert.deepEqual(
      sendsOf(calls).map((call) => call[3]),
      ["mine", "one"],
    );
  });

  it("keeps each terminal's queue apart", async () => {
    const { composer, calls } = setup();
    await queued(composer, "one");
    composer.edit("t2", "elsewhere");
    await composer.submitOther("t2", composer.draft("t2"), "send", "working", BANG, view(EARLIER));
    await turnEnds(composer);
    assert.deepEqual(
      sendsOf(calls).map((call) => call[1]),
      ["t1"],
    );
    assert.deepEqual(
      composer.card("t2", "idle").queued.map((row) => row.text),
      ["elsewhere"],
    );
    composer.forgetClosed(new Set(["t1"]));
    assert.deepEqual(composer.card("t2", "idle").queued, []);
  });
});

describe("a send while Claude Code draws text of its own in its empty prompt", () => {
  const pressed = async (made: Setup, message = "hi"): Promise<void> => {
    made.composer.edit("t1", message);
    await made.composer.press("t1", made.composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
  };

  it("goes out alone with no notice, after a space that made the text go was taken back", async () => {
    const made = withModel({ suggestion: "run the tests" });
    await pressed(made);
    assert.deepEqual(made.terminal.submitted, ["hi"]);
    assert.deepEqual(withoutReads(made.calls), [SPACE, UNSPACE, ["send", "t1", "--", "hi"]]);
    assert.equal(heldCard(made.composer), undefined);
    assert.equal(made.composer.draft("t1"), "");
  });

  it("goes out though the screen shows the space a few reads late", async () => {
    const made = withModel({ suggestion: 'Try "fix lint errors"', lag: 3 });
    await pressed(made);
    assert.deepEqual(made.terminal.submitted, ["hi"]);
  });

  it("is held by a hint whose redraw is later than the reads, with the space taken back", async () => {
    const made = withModel({ suggestion: "run the tests", lag: 50 });
    await pressed(made);
    assert.deepEqual(made.terminal.submitted, []);
    assert.equal(made.terminal.buffer(), "");
    assert.equal(heldCard(made.composer)?.action, "Send anyway");
    assert.equal(made.composer.draft("t1"), "hi");
  });

  it("is held by a person's draft, which stays as it was with its caret", async () => {
    for (const caret of [
      { row: 0, col: 0 },
      { row: 0, col: 2 },
      { row: 0, col: 5 },
    ]) {
      const made = withModel({ draft: "hello", caret });
      await pressed(made);
      assert.deepEqual(made.terminal.submitted, []);
      assert.equal(made.terminal.buffer(), "hello");
      assert.equal(made.terminal.col, caret.col);
      assert.deepEqual(heldCard(made.composer), { message: HELD_MESSAGE, action: "Send anyway" });
      assert.deepEqual(withoutReads(made.calls), [SPACE, UNSPACE]);
    }
  });

  it("types nothing over a draft of several rows or one that more text would change", async () => {
    for (const draft of ["hello\nthere", "/model"]) {
      const made = withModel({ draft });
      await pressed(made);
      assert.deepEqual(withoutReads(made.calls), []);
      assert.notEqual(heldCard(made.composer), undefined);
    }
  });

  it("is held when the space or its taking back fails, or the screen cannot be told after the space", async () => {
    const failure = { code: 1, stdout: "", stderr: "gone" };
    for (const key of ["space", "backspace"]) {
      const made = withModel({ suggestion: "run the tests" });
      failing(made, "keys", failure, key);
      await pressed(made);
      assert.deepEqual(made.terminal.submitted, []);
      assert.notEqual(heldCard(made.composer), undefined);
    }
    const made = withModel({ suggestion: "run the tests" });
    made.terminal.unreadable = (n) => n > 1;
    await pressed(made);
    assert.deepEqual(made.terminal.submitted, []);
    assert.equal(made.terminal.buffer(), "");
  });

  it("goes out from the queue when the turn ends", async () => {
    const made = withModel({ suggestion: "run the tests" });
    made.composer.edit("t1", "one");
    await made.composer.submitOther("t1", made.composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    await turnEnds(made.composer);
    assert.deepEqual(made.terminal.submitted, ["one"]);
    assert.equal(heldCard(made.composer), undefined);
  });

  it("goes out from the queue after the draft that held it gave way to a suggestion, and never types over text seen once", async () => {
    const made = withModel({ draft: "hello", suggestion: "run the tests" });
    made.composer.edit("t1", "one");
    await made.composer.submitOther("t1", made.composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    await turnEnds(made.composer);
    const look = async (): Promise<string[][]> => {
      const from = made.calls.length;
      made.clock.now += 1000;
      await made.composer.observe("t1", "idle", view(EARLIER));
      return withoutReads(made.calls.slice(from));
    };
    assert.deepEqual(await look(), []);
    made.terminal.type(" and");
    assert.deepEqual(await look(), []);
    made.terminal.type(" more");
    assert.deepEqual(await look(), []);
    made.terminal.clear();
    assert.deepEqual(await look(), []);
    assert.deepEqual(await look(), [SPACE, UNSPACE, ["send", "t1", "--", "one"]]);
    assert.deepEqual(made.terminal.submitted, ["one"]);
  });
});

describe("a send while the terminal is open on a sub-agent", () => {
  const NOTICE =
    "terminal is open on the sub-agent “general-purpose”, which would get the message. Go back to main in the terminal";

  it("sends and types nothing, and the card names the sub-agent with no way to send anyway", async () => {
    const { composer, calls } = withPromptReading(screenOf("open-on-sub-agent.txt"));
    composer.edit("t1", "hi");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(calls, [["read", "t1"]]);
    assert.deepEqual(heldCard(composer), { message: `The ${NOTICE} and send again.`, action: undefined });
    assert.equal(composer.draft("t1"), "hi");
    await composer.sendAnyway("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(sendsOf(calls), []);
  });

  it("keeps a queued message until the terminal is back on the main agent", async () => {
    const { composer, calls, clock, screen } = withPromptReading(screenOf("open-on-sub-agent.txt"));
    composer.edit("t1", "one");
    await composer.submitOther("t1", composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    await turnEnds(composer);
    clock.now += 1000;
    await composer.observe("t1", "idle", view(EARLIER));
    assert.deepEqual(withoutReads(calls), []);
    assert.deepEqual(heldCard(composer), {
      message: `A queued message waits: the ${NOTICE} and it goes out.`,
      action: undefined,
    });
    screen.text = screenOf("empty.txt");
    clock.now += 1000;
    await composer.observe("t1", "idle", view(EARLIER));
    assert.deepEqual(withoutReads(calls), [["send", "t1", "--", "one"]]);
  });

  it("sends nothing when Send anyway finds the terminal moved to a sub-agent since the notice", async () => {
    const { composer, calls, screen } = withPromptReading(screenOf("draft-one-line.txt"));
    composer.edit("t1", "hi");
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    screen.text = screenOf("open-on-sub-agent.txt");
    await composer.sendAnyway("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(sendsOf(calls), []);
    assert.match(composer.card("t1", "idle").error ?? "", /open on a sub-agent/);
    assert.equal(composer.draft("t1"), "hi");
  });
});

describe("a queued message when the terminal's prompt holds text", () => {
  it("stays first in the queue with the notice, and nothing is sent", async () => {
    const { composer, calls } = withPromptReading(screenOf("draft-one-line.txt"));
    composer.edit("t1", "one");
    await composer.submitOther("t1", composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    composer.edit("t1", "two");
    await composer.submitOther("t1", composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    await turnEnds(composer);
    assert.deepEqual(calls, DRAFT_FOUND);
    assert.deepEqual(rows(composer, "idle"), ["one", "two"]);
    assert.deepEqual(heldCard(composer), { message: QUEUED_HELD_MESSAGE, action: "Send anyway" });
    assert.deepEqual(drawnRows(composer, "t1", view(EARLIER)), []);
  });

  it("says the message that waits is a queued one, and that it goes out once the prompt is free, with no way to send over a draft that more text would change", async () => {
    const { composer } = withPromptReading(screenOf("draft-shell-command.txt"));
    composer.edit("t1", "one");
    await composer.submitOther("t1", composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    await turnEnds(composer);
    assert.deepEqual(heldCard(composer), {
      message:
        "A queued message waits: the terminal's prompt has unsent text: “! ls”. Send or clear it there and it goes out.",
      action: undefined,
    });
  });

  it("is sent by Send anyway, in front of the message after it", async () => {
    const made = withModel({ draft: "hello" });
    made.composer.edit("t1", "one");
    await made.composer.submitOther("t1", made.composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    made.composer.edit("t1", "two");
    await made.composer.submitOther("t1", made.composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    await turnEnds(made.composer);
    assert.equal(heldCard(made.composer)?.action, "Send anyway");
    await made.composer.sendAnyway("t1", made.composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(made.terminal.submitted, ["hello\none"]);
    assert.deepEqual(rows(made.composer, "idle"), ["two"]);
    assert.equal(heldCard(made.composer), undefined);
  });
});

describe("Send anyway pressed with a text that is no longer the draft, or pressed twice", () => {
  it("sends the draft over the prompt once when pressed twice", async () => {
    const made = withModel({ draft: "hello" });
    made.composer.edit("t1", "hi");
    await made.composer.press("t1", "hi", "send", "idle", BANG, view(EARLIER));
    assert.equal(heldCard(made.composer)?.action, "Send anyway");
    await made.composer.sendAnyway("t1", "hi", "send", "idle", BANG, view(EARLIER));
    await made.composer.sendAnyway("t1", "hi", "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(made.terminal.submitted, ["hello\nhi"]);
  });

  it("sends nothing over the prompt for a text that is not the draft, and keeps the notice", async () => {
    const made = withModel({ draft: "hello" });
    made.composer.edit("t1", "hi");
    await made.composer.press("t1", "hi", "send", "idle", BANG, view(EARLIER));
    made.calls.length = 0;
    await made.composer.sendAnyway("t1", "other", "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(made.calls, []);
    assert.equal(made.composer.draft("t1"), "hi");
    assert.equal(heldCard(made.composer)?.action, "Send anyway");
    await made.composer.sendAnyway("t1", "hi", "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(made.terminal.submitted, ["hello\nhi"]);
  });

  it("sends the held queued message over the prompt once when pressed twice", async () => {
    const made = withModel({ draft: "hello" });
    made.composer.edit("t1", "one");
    await made.composer.submitOther("t1", "one", "send", "working", BANG, view(EARLIER));
    await turnEnds(made.composer);
    assert.equal(heldCard(made.composer)?.action, "Send anyway");
    await made.composer.sendAnyway("t1", "", "send", "idle", BANG, view(EARLIER));
    await made.composer.sendAnyway("t1", "", "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(made.terminal.submitted, ["hello\none"]);
    assert.deepEqual(rows(made.composer, "idle"), []);
  });

  it("sends the held queued message over the prompt for no text but the draft's own", async () => {
    const made = withModel({ draft: "hello" });
    made.composer.edit("t1", "one");
    await made.composer.submitOther("t1", "one", "send", "working", BANG, view(EARLIER));
    await turnEnds(made.composer);
    made.calls.length = 0;
    await made.composer.sendAnyway("t1", "typed meanwhile", "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(made.calls, []);
    assert.deepEqual(rows(made.composer, "idle"), ["one"]);
  });
});

describe("a queued message that was held back at the turn's end", () => {
  const RETRY_MS = 1000;

  async function heldBack(): Promise<ReturnType<typeof withPromptReading>> {
    const made = withPromptReading(screenOf("draft-one-line.txt"));
    made.composer.edit("t1", "one");
    await made.composer.submitOther("t1", made.composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    await turnEnds(made.composer);
    assert.deepEqual(made.calls, DRAFT_FOUND);
    return made;
  }

  it("is sent at the next look, once the prompt reads empty, though the agent stays idle", async () => {
    const { composer, calls, screen, clock } = await heldBack();
    screen.text = screenOf("empty.txt");
    clock.now += RETRY_MS;
    await composer.observe("t1", "idle", view(EARLIER));
    assert.deepEqual(calls, [...DRAFT_FOUND, ["read", "t1"], ["read", "t1"], ["send", "t1", "--", "one"]]);
    assert.deepEqual(rows(composer, "idle"), []);
    assert.equal(heldCard(composer), undefined);
    assert.deepEqual(texts(composer, "t1", view(EARLIER)), ["one"]);
  });

  it("looks at the prompt once an interval, and stays queued with the notice while it holds text", async () => {
    const { composer, calls, screen, clock } = await heldBack();
    await composer.observe("t1", "idle", view(EARLIER));
    clock.now += RETRY_MS - 1;
    await composer.observe("t1", "idle", view(EARLIER));
    assert.deepEqual(calls, DRAFT_FOUND);
    clock.now += 1;
    await composer.observe("t1", "idle", view(EARLIER));
    assert.deepEqual(calls, [...DRAFT_FOUND, ["read", "t1"]]);
    assert.deepEqual(rows(composer, "idle"), ["one"]);
    assert.deepEqual(heldCard(composer), { message: QUEUED_HELD_MESSAGE, action: "Send anyway" });
    screen.text = screenOf("empty.txt");
    await composer.observe("t1", "idle", view(EARLIER));
    assert.equal(sendsOf(calls).length, 0);
  });

  it("is tried while the agent is idle or done, and never while it works or waits for the person", async () => {
    const { composer, calls, screen, clock } = await heldBack();
    screen.text = screenOf("empty.txt");
    clock.now += RETRY_MS;
    await composer.observe("t1", "blocked", view(EARLIER));
    await composer.observe("t1", undefined, view(EARLIER));
    assert.deepEqual(calls, DRAFT_FOUND);
    await composer.observe("t1", "done", view(EARLIER));
    assert.deepEqual(
      sendsOf(calls).map((call) => call[3]),
      ["one"],
    );
  });

  it("is still sent after the person edited the draft, which took the notice away, and leaves their draft alone", async () => {
    const { composer, calls, screen, clock } = await heldBack();
    composer.edit("t1", "typing");
    assert.equal(heldCard(composer), undefined);
    screen.text = screenOf("empty.txt");
    clock.now += RETRY_MS;
    await composer.observe("t1", "idle", view(EARLIER));
    assert.deepEqual(
      sendsOf(calls).map((call) => call[3]),
      ["one"],
    );
    assert.equal(composer.draft("t1"), "typing");
  });

  it("goes on with the message behind it when the person removed the held one", async () => {
    const { composer, calls, screen, clock } = await heldBack();
    composer.edit("t1", "two");
    await composer.submitOther("t1", composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    composer.removeQueued("t1", composer.card("t1", "idle").queued[0]?.id ?? -1);
    assert.deepEqual(rows(composer, "idle"), ["two"]);
    screen.text = screenOf("empty.txt");
    clock.now += RETRY_MS;
    await composer.observe("t1", "idle", view(EARLIER));
    assert.deepEqual(
      sendsOf(calls).map((call) => call[3]),
      ["two"],
    );
    assert.deepEqual(rows(composer, "idle"), []);
  });

  it("is not tried again when it failed to send, which the card says", async () => {
    const { composer, calls, screen, clock, answer } = await heldBack();
    screen.text = screenOf("empty.txt");
    const reading = answer.next;
    answer.next = async (args) =>
      args[0] === "send" ? { code: 1, stdout: "", stderr: "gone" } : typeof reading === "function" ? reading(args) : OK;
    clock.now += RETRY_MS;
    await composer.observe("t1", "idle", view(EARLIER));
    assert.equal(composer.card("t1", "idle").error, "gone");
    const before = calls.length;
    clock.now += RETRY_MS;
    await composer.observe("t1", "idle", view(EARLIER));
    assert.equal(calls.length, before);
    assert.deepEqual(rows(composer, "idle"), ["one"]);
  });
});

describe("whether the composer has something to watch the agents for", () => {
  it("is idle with nothing queued, busy while a message waits, and idle again once it was sent", async () => {
    const { composer } = setup();
    assert.equal(composer.busy(), false);
    composer.edit("t1", "one");
    await composer.submitOther("t1", composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    assert.equal(composer.busy(), true);
    await turnEnds(composer);
    assert.equal(composer.busy(), false);
  });

  it("stays busy while a queued message is being sent, so the watch does not stop before its answer", async () => {
    const { composer, answer } = setup();
    composer.edit("t1", "one");
    await composer.submitOther("t1", composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    const inFlight = held();
    answer.next = inFlight.answer;
    const ending = turnEnds(composer);
    await settle();
    assert.deepEqual(rows(composer, "idle"), ["one"]);
    assert.equal(composer.busy(), true);
    inFlight.release();
    await ending;
    assert.equal(composer.busy(), false);
  });

  it("is busy again when the send of a queued message was held back, and while a send of the person's is in flight", async () => {
    const made = withPromptReading(screenOf("draft-one-line.txt"));
    made.composer.edit("t1", "one");
    await made.composer.submitOther("t1", made.composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    await turnEnds(made.composer);
    assert.equal(made.composer.busy(), true);
    const other = setup();
    const inFlight = held();
    other.answer.next = inFlight.answer;
    other.composer.edit("t1", "mine");
    const sending = other.composer.press("t1", other.composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    assert.equal(other.composer.busy(), true);
    inFlight.release();
    await sending;
    assert.equal(other.composer.busy(), false);
  });
});

describe("the chat's composer when no chat pane is open", () => {
  function sharedSetup(): { shared: SharedComposer; calls: string[][] } {
    const calls: string[][] = [];
    const shared = new SharedComposer({
      sendMode: () => "steer",
      hc: async (args) => {
        calls.push(args);
        return OK;
      },
      pickFiles: async () => null,
      sizeOf: async () => 1000,
      isLocal: () => true,
      after: (_milliseconds, action) => void setImmediate(action),
      now: () => 1000,
      promptReader: () => undefined,
    });
    return { shared, calls };
  }

  /** A chat pane for `terminal` that shows `EARLIER`, and the names of the redraws it was asked for. */
  function pane(terminal: string | undefined, asked: string[] = [], name = "pane"): ComposerView {
    return { terminal: () => terminal, shown: () => view(EARLIER), changed: () => void asked.push(name) };
  }

  async function queuedOn(shared: SharedComposer, text: string): Promise<void> {
    shared.composer.edit("t1", text);
    await shared.composer.submitOther("t1", shared.composer.draft("t1"), "send", "working", BANG, view(EARLIER));
  }

  it("sends the queued message when the turn ends, though the pane closed before", async () => {
    const { shared, calls } = sharedSetup();
    const close = shared.open(pane("t1"));
    await queuedOn(shared, "one");
    await shared.watch([["t1", "working"]]);
    close();
    await shared.watch([["t1", "working"]]);
    assert.deepEqual(calls, []);
    await shared.watch([["t1", "idle"]]);
    assert.deepEqual(sendsOf(calls), [["send", "t1", "--", "one"]]);
    assert.deepEqual(shared.composer.card("t1", "idle").queued, []);
  });

  it("sends and has the open pane drawn again when an earlier copy that never closed throws, which it asks three times at most", async () => {
    const { shared, calls } = sharedSetup();
    const asked: string[] = [];
    let thrown = 0;
    shared.open({
      ...pane("t1"),
      changed: () => {
        thrown += 1;
        throw new TypeError("this textarea state has been released");
      },
    });
    shared.open(pane("t1", asked));
    shared.composer.edit("t1", "one");
    await shared.composer.submit("t1", "one", "send", "idle", BANG, view(EARLIER));
    shared.composer.edit("t1", "two");
    await shared.composer.submit("t1", "two", "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(sendsOf(calls), [
      ["send", "t1", "--", "one"],
      ["send", "t1", "--", "two"],
    ]);
    assert.equal(shared.composer.card("t1", "idle").error, undefined);
    assert.ok(asked.length > 3);
    assert.equal(thrown, 3);
  });

  it("goes on asking an open pane that threw only now and then", async () => {
    const { shared } = sharedSetup();
    let asked = 0;
    shared.open({
      ...pane("t1"),
      changed: () => {
        asked += 1;
        if (asked % 3 !== 0) throw new Error("once in a while");
      },
    });
    for (let sent = 1; sent <= 6; sent += 1) {
      shared.composer.edit("t1", `message ${sent}`);
      // oxlint-disable-next-line eslint/no-await-in-loop -- one send after the other, as a person makes them
      await shared.composer.submit("t1", `message ${sent}`, "send", "idle", BANG, view(EARLIER));
    }
    assert.ok(asked >= 12, `asked ${asked} times`);
  });

  it("shows the queued rows and the draft again when a pane opens for the terminal again", async () => {
    const { shared } = sharedSetup();
    const close = shared.open(pane("t1"));
    await queuedOn(shared, "one");
    await queuedOn(shared, "two");
    shared.composer.edit("t1", "unsent draft");
    close();
    shared.open(pane("t1"));
    assert.deepEqual(rows(shared.composer), ["one", "two"]);
    assert.equal(shared.composer.draft("t1"), "unsent draft");
  });

  it("tells each open pane what changed, and no pane that closed", async () => {
    const { shared } = sharedSetup();
    const asked: string[] = [];
    const closeFirst = shared.open(pane("t1", asked, "first"));
    shared.open(pane("t1", asked, "second"));
    await queuedOn(shared, "one");
    assert.deepEqual([...new Set(asked)].sort(), ["first", "second"]);
    closeFirst();
    asked.length = 0;
    await queuedOn(shared, "two");
    assert.deepEqual([...new Set(asked)], ["second"]);
  });

  it("keeps the sent message as pending only when a pane for its terminal is open to show it", async () => {
    const { shared } = sharedSetup();
    const close = shared.open(pane("t1"));
    await queuedOn(shared, "one");
    await shared.watch([["t1", "working"]]);
    await shared.watch([["t1", "idle"]]);
    assert.deepEqual(texts(shared.composer, "t1", view(EARLIER)), ["one"]);
    close();
    await queuedOn(shared, "two");
    await shared.watch([["t1", "working"]]);
    await shared.watch([["t1", "idle"]]);
    assert.deepEqual(texts(shared.composer, "t1", view(EARLIER)), ["one"]);
  });

  it("keeps no pending message for a terminal when the only pane open shows another terminal", async () => {
    const { shared, calls } = sharedSetup();
    shared.open(pane("t2"));
    await queuedOn(shared, "one");
    await shared.watch([["t1", "working"]]);
    await shared.watch([["t1", "idle"]]);
    assert.equal(sendsOf(calls).length, 1);
    assert.deepEqual(texts(shared.composer, "t1", view(EARLIER)), []);
  });
});

describe("a queued message's row", () => {
  async function withRow(text = "later"): Promise<Setup & { id: number }> {
    const made = setup();
    made.composer.edit("t1", text);
    await made.composer.submitOther("t1", made.composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    const id = made.composer.card("t1", "working").queued[0]?.id;
    assert.notEqual(id, undefined);
    return { ...made, id: id ?? -1 };
  }

  it("Edit moves the text and the files into an empty draft and takes the row away", async () => {
    const { composer, calls } = setup();
    composer.edit("t1", "later");
    await composer.attach("t1", ["/f/a.txt"]);
    await composer.submitOther("t1", composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    const id = composer.card("t1", "working").queued[0]?.id ?? -1;
    assert.deepEqual([composer.draft("t1"), names(composer, "t1")], ["", []]);
    composer.editQueued("t1", id);
    assert.equal(composer.draft("t1"), "later");
    assert.deepEqual(names(composer, "t1"), ["a.txt"]);
    assert.deepEqual(rows(composer), []);
    assert.deepEqual(calls, []);
    await turnEnds(composer);
    assert.deepEqual(calls, []);
  });

  it("Edit is refused with a reason when the draft has text, and nothing moves", async () => {
    const { composer, id } = await withRow();
    composer.edit("t1", "typing");
    composer.editQueued("t1", id);
    assert.equal(composer.card("t1", "working").notice, "Send or clear the draft before editing a queued message");
    assert.equal(composer.draft("t1"), "typing");
    assert.deepEqual(rows(composer), ["later"]);
  });

  it("Edit is refused when only files are attached, and keeps them", async () => {
    const { composer, id } = await withRow();
    await composer.attach("t1", ["/f/a.txt"]);
    composer.editQueued("t1", id);
    assert.ok(composer.card("t1", "working").notice !== undefined);
    assert.deepEqual(names(composer, "t1"), ["a.txt"]);
    assert.deepEqual(rows(composer), ["later"]);
  });

  it("Edit puts the second row's text in the draft and leaves the first in place", async () => {
    const { composer } = setup();
    for (const text of ["one", "two", "three"]) {
      composer.edit("t1", text);
      await composer.submitOther("t1", composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    }
    composer.editQueued("t1", composer.card("t1", "working").queued[1]?.id ?? -1);
    assert.equal(composer.draft("t1"), "two");
    assert.deepEqual(rows(composer), ["one", "three"]);
  });

  it("Remove drops the row without a call, and the message is never sent", async () => {
    const { composer, calls, id } = await withRow();
    composer.removeQueued("t1", id);
    assert.deepEqual(rows(composer), []);
    await turnEnds(composer);
    assert.deepEqual(calls, []);
  });

  it("Send now sends it at once, while the agent works, and takes the row away", async () => {
    const { composer, calls, id } = await withRow();
    await composer.sendQueuedNow("t1", id, "working", view(EARLIER));
    assert.deepEqual(calls, [["send", "t1", "--", "later"]]);
    assert.deepEqual(rows(composer), []);
    assert.deepEqual(texts(composer, "t1", view(EARLIER)), ["later"]);
  });

  it("Send now keeps the row and says why when `hc send` fails", async () => {
    const { composer, answer, id } = await withRow();
    answer.next = { code: 1, stdout: "", stderr: "no such terminal" };
    await composer.sendQueuedNow("t1", id, "working", view(EARLIER));
    assert.deepEqual(rows(composer), ["later"]);
    assert.equal(composer.card("t1", "working").error, "no such terminal");
  });

  it("Send now does nothing while the agent waits for the person", async () => {
    const { composer, calls, id } = await withRow();
    await composer.sendQueuedNow("t1", id, "blocked", view(EARLIER));
    assert.equal(sendsOf(calls).length, 0);
    assert.deepEqual(rows(composer, "blocked"), ["later"]);
  });

  it("Send now keeps the row when the terminal's prompt holds text", async () => {
    const made = withPromptReading(screenOf("draft-one-line.txt"));
    made.composer.edit("t1", "later");
    await made.composer.submitOther("t1", made.composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    const id = made.composer.card("t1", "working").queued[0]?.id ?? -1;
    await made.composer.sendQueuedNow("t1", id, "working", view(EARLIER));
    assert.deepEqual(made.calls, DRAFT_FOUND);
    assert.deepEqual(rows(made.composer), ["later"]);
    assert.equal(heldCard(made.composer)?.action, "Send anyway");
  });

  it("does nothing for an id that is not queued", async () => {
    const { composer, calls } = await withRow();
    composer.editQueued("t1", 9999);
    composer.removeQueued("t1", 9999);
    await composer.sendQueuedNow("t1", 9999, "working", view(EARLIER));
    assert.deepEqual(calls, []);
    assert.deepEqual(rows(composer), ["later"]);
  });
});

/** A reader of the prompt that throws the first time it is asked, and reads as `reader` does after. */
const throwsOnce = (reader: ReadPrompt): ReadPrompt => {
  let thrown = false;
  return (screen) => {
    if (!thrown) {
      thrown = true;
      throw new Error("reader broke");
    }
    return reader(screen);
  };
};

/** An `hc` whose `send` never answers and which answers every other command as `OK`. */
const sendNeverAnswers = (args: string[]): Promise<HcAnswer> =>
  args[0] === "send" ? new Promise<HcAnswer>(() => undefined) : Promise.resolve(OK);

describe("a queued message until its send is known to have landed", () => {
  /** A queue of one message, "one", behind a turn of terminal t1, and the draft "typing" in the card. */
  async function queuedOne(made: Setup): Promise<void> {
    made.composer.edit("t1", "one");
    await made.composer.submitOther("t1", made.composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    made.composer.edit("t1", "typing");
  }

  const rowIdOf = (composer: Composer): number => composer.card("t1", "idle").queued[0]?.id ?? -1;

  it("stays first in the queue, with the card enabled, when the prompt reader throws during its send, and Send now sends it once", async () => {
    const made = withPromptReading(screenOf("empty.txt"));
    made.prompt.reader = throwsOnce(readClaudeCodePrompt);
    await queuedOne(made);
    await assert.doesNotReject(turnEnds(made.composer));
    assert.deepEqual(rows(made.composer, "idle"), ["one"]);
    assert.equal(made.composer.card("t1", "idle").enabled, true);
    assert.equal(made.composer.card("t1", "idle").error, "reader broke");
    assert.equal(sendsOf(made.calls).length, 0);
    await made.composer.sendQueuedNow("t1", rowIdOf(made.composer), "idle", view(EARLIER));
    assert.deepEqual(
      sendsOf(made.calls).map((call) => call[3]),
      ["one"],
    );
    assert.deepEqual(rows(made.composer, "idle"), []);
    assert.deepEqual(texts(made.composer, "t1", view(EARLIER)), ["one"]);
  });

  it("stays first in the queue, with the card enabled, when `hc send` rejects, and Send now sends it once", async () => {
    const made = setup();
    await queuedOne(made);
    made.answer.next = async () => {
      throw new Error("socket closed");
    };
    await turnEnds(made.composer);
    assert.deepEqual(rows(made.composer, "idle"), ["one"]);
    assert.equal(made.composer.card("t1", "idle").enabled, true);
    assert.equal(made.composer.card("t1", "idle").error, "socket closed");
    made.answer.next = OK;
    await made.composer.sendQueuedNow("t1", rowIdOf(made.composer), "idle", view(EARLIER));
    assert.equal(sendsOf(made.calls).length, 2);
    assert.deepEqual(rows(made.composer, "idle"), []);
  });

  it("stays listed while its send is in flight, and is not sent a second time by the looks that come meanwhile", async () => {
    const made = setup();
    await queuedOne(made);
    const inFlight = held();
    made.answer.next = inFlight.answer;
    const ending = turnEnds(made.composer);
    await settle();
    assert.deepEqual(
      made.composer.card("t1", "idle").queued.map((row) => [row.text, row.state]),
      [["one", "sending"]],
    );
    await made.composer.observe("t1", "idle", view(EARLIER));
    await made.composer.observe("t1", "done", view(EARLIER));
    assert.equal(sendsOf(made.calls).length, 1);
    inFlight.release();
    await ending;
    assert.deepEqual(rows(made.composer, "idle"), []);
  });

  it("is listed as waiting before its turn ends, and again after a send that failed", async () => {
    const made = setup();
    await queuedOne(made);
    assert.deepEqual(
      made.composer.card("t1", "working").queued.map((row) => row.state),
      ["waiting"],
    );
    made.answer.next = { code: 1, stdout: "", stderr: "gone" };
    await turnEnds(made.composer);
    assert.deepEqual(
      made.composer.card("t1", "idle").queued.map((row) => row.state),
      ["waiting"],
    );
  });

  it("is listed as unknown once its send has not answered for 15 seconds, and is never sent again by a look", async () => {
    const made = setup();
    await queuedOne(made);
    made.answer.next = sendNeverAnswers;
    void turnEnds(made.composer);
    await settle();
    made.clock.now += 14_999;
    assert.deepEqual(
      made.composer.card("t1", "idle").queued.map((row) => row.state),
      ["sending"],
    );
    made.clock.now += 1;
    assert.deepEqual(
      made.composer.card("t1", "idle").queued.map((row) => [row.text, row.state]),
      [["one", "unknown"]],
    );
    await made.composer.observe("t1", "working", view(EARLIER));
    await made.composer.observe("t1", "idle", view(EARLIER));
    await made.composer.observe("t1", "done", view(EARLIER));
    assert.equal(sendsOf(made.calls).length, 1);
    assert.deepEqual(rows(made.composer, "idle"), ["one"]);
  });

  it("asks the view to redraw when the 15 seconds have passed, so the card can say the outcome is unknown", async () => {
    const made = setup();
    await queuedOne(made);
    made.answer.next = sendNeverAnswers;
    void turnEnds(made.composer);
    await settle();
    const before = made.changes();
    const later = made.timers.find((timer) => timer.milliseconds === 15_000);
    assert.ok(later);
    later.action();
    assert.ok(made.changes() > before);
  });

  it("leaves the queue when an unknown send answers that it landed", async () => {
    const made = setup();
    await queuedOne(made);
    const inFlight = held();
    made.answer.next = inFlight.answer;
    const ending = turnEnds(made.composer);
    await settle();
    made.clock.now += 20_000;
    inFlight.release(OK);
    await ending;
    assert.deepEqual(rows(made.composer, "idle"), []);
  });

  it("stays listed as unknown when a send that went unanswered for 20 seconds answers that it failed, and a look never sends it again", async () => {
    const made = setup();
    await queuedOne(made);
    const inFlight = held();
    made.answer.next = inFlight.answer;
    const ending = turnEnds(made.composer);
    await settle();
    made.clock.now += 20_000;
    inFlight.release({ code: 1, stdout: "", stderr: "gone" });
    await ending;
    made.answer.next = OK;
    assert.deepEqual(
      made.composer.card("t1", "idle").queued.map((row) => [row.text, row.state]),
      [["one", "unknown"]],
    );
    assert.equal(made.composer.card("t1", "idle").error, undefined);
    await turnEnds(made.composer);
    await made.composer.observe("t1", "done", view(EARLIER));
    assert.equal(sendsOf(made.calls).length, 1);
  });

  it("can be removed once its outcome is unknown, but neither removed nor edited while its send is still in flight", async () => {
    const made = setup();
    made.composer.edit("t1", "one");
    await made.composer.submitOther("t1", made.composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    made.answer.next = sendNeverAnswers;
    void turnEnds(made.composer);
    await settle();
    const id = rowIdOf(made.composer);
    made.composer.removeQueued("t1", id);
    made.composer.editQueued("t1", id);
    assert.deepEqual(rows(made.composer, "idle"), ["one"]);
    assert.equal(made.composer.draft("t1"), "");
    made.clock.now += 15_000;
    made.composer.removeQueued("t1", id);
    assert.deepEqual(rows(made.composer, "idle"), []);
  });

  it("sends once when the turn ended while nobody looked, at the first look, though the person sent a message by hand meanwhile", async () => {
    const made = setup();
    made.composer.edit("t1", "one");
    await made.composer.submitOther("t1", made.composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    made.composer.edit("t1", "mine");
    await made.composer.press("t1", made.composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    await made.composer.observe("t1", "done", view(EARLIER));
    await made.composer.observe("t1", "done", view(EARLIER));
    await made.composer.observe("t1", "idle", view(EARLIER));
    assert.deepEqual(
      sendsOf(made.calls).map((call) => call[3]),
      ["mine", "one"],
    );
    assert.deepEqual(rows(made.composer, "idle"), []);
  });
});

/** An `hc` whose `send` answers only when the test says so, with a failure or a result; the other commands answer `OK`. */
function heldSend(): {
  answer: (args: string[]) => Promise<HcAnswer>;
  release: (answer: HcAnswer) => void;
  reject: (error: Error) => void;
} {
  let release: (answer: HcAnswer) => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const waiting = new Promise<HcAnswer>((resolve, fail) => {
    release = resolve;
    reject = fail;
  });
  return { answer: (args) => (args[0] === "send" ? waiting : Promise.resolve(OK)), release, reject };
}

describe("a queued message while the terminal's prompt is read and its send is made ready", () => {
  /** A queue of one message, "one", behind a turn of terminal t1 whose `read` answers only when the test says so; the card's draft is empty. */
  async function readStalls(): Promise<Setup & { read: ReturnType<typeof held> }> {
    const made = setup();
    made.prompt.reader = readClaudeCodePrompt;
    const read = held();
    made.answer.next = (args) => (args[0] === "read" ? read.answer(args) : Promise.resolve(OK));
    made.composer.edit("t1", "one");
    await made.composer.submitOther("t1", made.composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    return { ...made, read };
  }
  const EMPTY: HcAnswer = { code: 0, stdout: screenOf("empty.txt"), stderr: "" };
  const idRow = (composer: Composer): number => composer.card("t1", "idle").queued[0]?.id ?? -1;

  it("is still sending, not unknown, when the read of the prompt stalls for 15 seconds, and is sent once the read answers", async () => {
    const made = await readStalls();
    const ending = turnEnds(made.composer);
    await settle();
    made.clock.now += 15_000;
    assert.deepEqual(
      made.composer.card("t1", "idle").queued.map((row) => row.state),
      ["sending"],
    );
    made.read.release(EMPTY);
    await ending;
    assert.deepEqual(
      sendsOf(made.calls).map((call) => call[3]),
      ["one"],
    );
    assert.deepEqual(rows(made.composer, "idle"), []);
  });

  it("sends nothing and keeps the queue empty when Remove is pressed while the prompt is read, even after 15 seconds", async () => {
    const made = await readStalls();
    const ending = turnEnds(made.composer);
    await settle();
    made.clock.now += 15_000;
    made.composer.removeQueued("t1", idRow(made.composer));
    assert.deepEqual(rows(made.composer, "idle"), []);
    made.read.release(EMPTY);
    await ending;
    assert.deepEqual(sendsOf(made.calls), []);
    assert.deepEqual(rows(made.composer, "idle"), []);
    assert.equal(made.composer.card("t1", "idle").error, undefined);
  });

  it("never sends the old text when Edit is pressed while the prompt is read", async () => {
    const made = await readStalls();
    const ending = turnEnds(made.composer);
    await settle();
    made.composer.editQueued("t1", idRow(made.composer));
    assert.equal(made.composer.draft("t1"), "one");
    made.read.release(EMPTY);
    await ending;
    assert.deepEqual(sendsOf(made.calls), []);
    assert.deepEqual(rows(made.composer, "idle"), []);
    assert.equal(made.composer.draft("t1"), "one");
  });

  it("sends nothing when Remove is pressed during the handshake of Send anyway", async () => {
    const made = withPromptReading(screenOf("draft-one-line.txt"));
    made.composer.edit("t1", "one");
    await made.composer.submitOther("t1", made.composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    await turnEnds(made.composer);
    assert.equal(heldCard(made.composer)?.action, "Send anyway");
    const keys = held();
    const before = made.answer.next;
    made.answer.next = (args) =>
      args[0] === "keys" ? keys.answer(args) : typeof before === "function" ? before(args) : Promise.resolve(OK);
    const anyway = made.composer.sendAnyway("t1", made.composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    await settle();
    made.composer.removeQueued("t1", idRow(made.composer));
    keys.release();
    await anyway;
    assert.deepEqual(sendsOf(made.calls), []);
    assert.deepEqual(rows(made.composer, "idle"), []);
  });

  it("counts the 15 seconds from the moment `hc send` was issued, not from the start of the dispatch", async () => {
    const made = await readStalls();
    const answered = heldSend();
    const before = made.answer.next;
    made.answer.next = (args) =>
      args[0] === "send" ? answered.answer(args) : typeof before === "function" ? before(args) : Promise.resolve(OK);
    void turnEnds(made.composer);
    await settle();
    made.clock.now += 10_000;
    made.read.release(EMPTY);
    await settle();
    assert.equal(sendsOf(made.calls).length, 1);
    made.clock.now += 14_999;
    assert.deepEqual(
      made.composer.card("t1", "idle").queued.map((row) => row.state),
      ["sending"],
    );
    made.clock.now += 1;
    assert.deepEqual(
      made.composer.card("t1", "idle").queued.map((row) => row.state),
      ["unknown"],
    );
  });

  it("is not sent again, and raises no notice, when a removed unknown row's send answers later", async () => {
    for (const answered of [OK, { code: 1, stdout: "", stderr: "gone" }]) {
      const made = setup();
      const send = heldSend();
      made.answer.next = send.answer;
      made.composer.edit("t1", "one");
      await made.composer.submitOther("t1", made.composer.draft("t1"), "send", "working", BANG, view(EARLIER));
      const ending = turnEnds(made.composer);
      await settle();
      made.clock.now += 15_000;
      made.composer.removeQueued("t1", idRow(made.composer));
      assert.deepEqual(rows(made.composer, "idle"), []);
      send.release(answered);
      await ending;
      await turnEnds(made.composer);
      assert.equal(sendsOf(made.calls).length, 1);
      assert.deepEqual(made.composer.card("t1", "idle").queued, []);
      assert.equal(made.composer.card("t1", "idle").error, undefined);
    }
  });
});

describe("a queued message whose send is answered with a failure", () => {
  async function issued(): Promise<Setup & { send: ReturnType<typeof heldSend>; ending: Promise<void> }> {
    const made = setup();
    const send = heldSend();
    made.answer.next = send.answer;
    made.composer.edit("t1", "one");
    await made.composer.submitOther("t1", made.composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    const ending = turnEnds(made.composer);
    await settle();
    return { ...made, send, ending };
  }
  const states = (composer: Composer): string[] => composer.card("t1", "idle").queued.map((row) => row.state);

  it("is failed, waits and is sent once at the next turn end when `hc send` rejects 14,999 ms after it was issued", async () => {
    const made = await issued();
    made.clock.now += 14_999;
    made.send.reject(new Error("socket closed"));
    await made.ending;
    assert.deepEqual(states(made.composer), ["waiting"]);
    assert.equal(made.composer.card("t1", "idle").error, "socket closed");
    made.answer.next = OK;
    await turnEnds(made.composer);
    assert.equal(sendsOf(made.calls).length, 2);
    assert.deepEqual(rows(made.composer, "idle"), []);
  });

  it("is unknown, and never sent by a look, when `hc send` rejects 15,000 ms after it was issued", async () => {
    const made = await issued();
    made.clock.now += 15_000;
    made.send.reject(new Error("cut"));
    await made.ending;
    assert.deepEqual(states(made.composer), ["unknown"]);
    assert.equal(made.composer.card("t1", "idle").error, undefined);
    made.answer.next = OK;
    await turnEnds(made.composer);
    await made.composer.observe("t1", "done", view(EARLIER));
    assert.equal(sendsOf(made.calls).length, 1);
    assert.deepEqual(states(made.composer), ["unknown"]);
  });

  it("is unknown when `hc send` exits non-zero 15,001 ms after it was issued", async () => {
    const made = await issued();
    made.clock.now += 15_001;
    made.send.release({ code: 1, stdout: "", stderr: "timed out" });
    await made.ending;
    assert.deepEqual(states(made.composer), ["unknown"]);
  });

  it("can be sent again by the person's Send now once it is unknown", async () => {
    const made = await issued();
    made.clock.now += 15_000;
    made.send.reject(new Error("cut"));
    await made.ending;
    made.answer.next = OK;
    await made.composer.sendQueuedNow(
      "t1",
      made.composer.card("t1", "idle").queued[0]?.id ?? -1,
      "idle",
      view(EARLIER),
    );
    assert.equal(sendsOf(made.calls).length, 2);
    assert.deepEqual(rows(made.composer, "idle"), []);
  });
});

describe("the buttons of a queued row", () => {
  const row = (state: "waiting" | "next" | "sending" | "unknown", issued = false) => ({
    id: 1,
    text: "one",
    files: [],
    state,
    issued,
  });

  it("keep the usual text and all three buttons while the row waits", () => {
    assert.deepEqual(queuedActions(row("waiting")), {
      note: "Queued · sends when the turn ends",
      edit: true,
      remove: true,
      sendNow: true,
    });
  });

  it("say the message goes next, with no Send now, while it follows the send in flight", () => {
    assert.deepEqual(queuedActions(row("next")), {
      note: "Queued · sends next",
      edit: true,
      remove: true,
      sendNow: false,
    });
  });

  it("read Sending… with only Remove enabled while the row is sending and `hc send` was not issued yet", () => {
    assert.deepEqual(queuedActions(row("sending")), { note: "Sending…", edit: false, remove: true, sendNow: false });
  });

  it("read Sending… with Edit, Remove and Send now disabled once `hc send` was issued and the outcome is not unknown yet", () => {
    assert.deepEqual(queuedActions(row("sending", true)), {
      note: "Sending…",
      edit: false,
      remove: false,
      sendNow: false,
    });
  });

  it("say the message may have been sent, with only Remove enabled, once the outcome is unknown", () => {
    assert.deepEqual(queuedActions(row("unknown", true)), {
      note: "May have been sent · check the terminal",
      edit: false,
      remove: true,
      sendNow: false,
    });
  });

  it("are listed as issued only from the moment `hc send` was issued", async () => {
    const made = setup();
    made.prompt.reader = readClaudeCodePrompt;
    const readAnswer = held();
    const sendAnswer = held();
    made.answer.next = (args) =>
      args[0] === "read" ? readAnswer.answer(args) : args[0] === "send" ? sendAnswer.answer(args) : Promise.resolve(OK);
    made.composer.edit("t1", "one");
    await made.composer.submitOther("t1", made.composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    const ending = turnEnds(made.composer);
    await settle();
    assert.deepEqual(
      made.composer.card("t1", "idle").queued.map((listed) => [listed.state, listed.issued]),
      [["sending", false]],
    );
    readAnswer.release({ code: 0, stdout: screenOf("empty.txt"), stderr: "" });
    await settle();
    assert.deepEqual(
      made.composer.card("t1", "idle").queued.map((listed) => [listed.state, listed.issued]),
      [["sending", true]],
    );
    sendAnswer.release();
    await ending;
  });
});

describe("a throw during a send from the card", () => {
  it("leaves the send button enabled, with the draft kept and the reason on the card, after a press", async () => {
    const made = withPromptReading(screenOf("empty.txt"));
    made.prompt.reader = throwsOnce(readClaudeCodePrompt);
    made.composer.edit("t1", "hi");
    await assert.doesNotReject(
      made.composer.press("t1", made.composer.draft("t1"), "send", "idle", BANG, view(EARLIER)),
    );
    const card = made.composer.card("t1", "idle");
    assert.equal(card.enabled, true);
    assert.equal(card.error, "reader broke");
    assert.equal(made.composer.draft("t1"), "hi");
    assert.deepEqual(drawnRows(made.composer, "t1", view(EARLIER)), []);
    assert.equal(made.composer.busy(), false);
    await made.composer.press("t1", made.composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(
      sendsOf(made.calls).map((call) => call[3]),
      ["hi"],
    );
  });

  it("leaves the send button enabled after Send anyway", async () => {
    const made = withPromptReading(screenOf("draft-one-line.txt"));
    let broken = false;
    made.prompt.reader = (screen) => {
      if (broken) throw new Error("reader broke");
      return readClaudeCodePrompt(screen);
    };
    made.composer.edit("t1", "hi");
    await made.composer.press("t1", made.composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    assert.equal(heldCard(made.composer)?.action, "Send anyway");
    broken = true;
    await assert.doesNotReject(
      made.composer.sendAnyway("t1", made.composer.draft("t1"), "send", "idle", BANG, view(EARLIER)),
    );
    assert.equal(made.composer.card("t1", "idle").enabled, true);
    assert.equal(made.composer.card("t1", "idle").error, "reader broke");
    assert.equal(sendsOf(made.calls).length, 0);
  });

  it("leaves the send button enabled after Send now, with the message still first in the queue", async () => {
    const made = withPromptReading(screenOf("empty.txt"));
    made.prompt.reader = throwsOnce(readClaudeCodePrompt);
    made.composer.edit("t1", "later");
    await made.composer.submitOther("t1", made.composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    made.composer.edit("t1", "typing");
    const id = made.composer.card("t1", "working").queued[0]?.id ?? -1;
    await assert.doesNotReject(made.composer.sendQueuedNow("t1", id, "working", view(EARLIER)));
    assert.equal(made.composer.card("t1", "working").enabled, true);
    assert.deepEqual(rows(made.composer), ["later"]);
    assert.equal(made.composer.busy(), true);
    await made.composer.sendQueuedNow("t1", id, "working", view(EARLIER));
    assert.deepEqual(
      sendsOf(made.calls).map((call) => call[3]),
      ["later"],
    );
  });

  it("leaves the send button enabled after a look at a held-back queued message whose prompt cannot be read", async () => {
    const made = withPromptReading(screenOf("draft-one-line.txt"));
    made.composer.edit("t1", "one");
    await made.composer.submitOther("t1", made.composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    await turnEnds(made.composer);
    made.prompt.reader = throwsOnce(readClaudeCodePrompt);
    made.composer.edit("t1", "typing");
    made.clock.now += 1000;
    await assert.doesNotReject(made.composer.observe("t1", "idle", view(EARLIER)));
    assert.equal(made.composer.card("t1", "idle").enabled, true);
    assert.deepEqual(rows(made.composer, "idle"), ["one"]);
  });
});

describe("forgetting the terminals that closed", () => {
  it("keeps every queue, draft and notice when the list of terminals is empty", async () => {
    const made = withPromptReading(screenOf("draft-one-line.txt"));
    made.composer.edit("t1", "one");
    await made.composer.submitOther("t1", made.composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    made.composer.edit("t1", "unsent");
    await made.composer.press("t1", made.composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    assert.ok(heldCard(made.composer) !== undefined);
    made.composer.forgetClosed(new Set());
    assert.deepEqual(rows(made.composer, "idle"), ["one"]);
    assert.equal(made.composer.draft("t1"), "unsent");
    assert.ok(heldCard(made.composer) !== undefined);
  });

  it("forgets a terminal's queue and draft when the list holds other terminals only", async () => {
    const made = setup();
    made.composer.edit("t1", "one");
    await made.composer.submitOther("t1", made.composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    made.composer.edit("t1", "unsent");
    made.composer.forgetClosed(new Set(["t2"]));
    assert.deepEqual(rows(made.composer), []);
    assert.equal(made.composer.draft("t1"), "");
  });
});

describe("the field's placeholder", () => {
  it("names the agent and the two keys while it works, swapped with the choice", () => {
    assert.equal(
      fieldPlaceholder({ queueable: true, mode: "steer" }, "Claude Code", "⌘"),
      "Message Claude Code — Enter to steer, ⌘Enter to queue",
    );
    assert.equal(
      fieldPlaceholder({ queueable: true, mode: "queue" }, "Claude Code", "Ctrl+"),
      "Message Claude Code — Enter to queue, Ctrl+Enter to steer",
    );
  });

  it("is the usual one when no message can wait", () => {
    assert.equal(
      fieldPlaceholder({ queueable: false, mode: "queue" }, "Claude Code", "⌘"),
      "Ask anything. @ files, / commands",
    );
  });
});

describe("a paste with no text in the field", () => {
  const CTRL_V = ["keys", "t1", "ctrl+v"];

  /** Queues "queued" behind the agent's turn, then pastes an image, so the message waits with the token in the prompt. */
  async function queuedBeforePaste(made: ReturnType<typeof withModel>): Promise<void> {
    made.composer.edit("t1", "queued");
    await made.composer.submitOther("t1", made.composer.draft("t1"), "send", "working", BANG, view(EARLIER));
    await made.composer.pasteWithoutText("t1");
  }

  const queuedId = (composer: Composer): number => composer.card("t1", "idle").queued[0]?.id ?? -1;

  /** The person pastes an image into the terminal's own prompt, types a new draft in the field and presses Send. */
  async function typedTokenThenPress(made: ReturnType<typeof withModel>): Promise<void> {
    made.terminal.type("[Image #2] ");
    made.composer.edit("t1", "next");
    await made.composer.press("t1", made.composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
  }

  it("sends Ctrl+V to the terminal, once, when the draft is empty", async () => {
    const { composer, calls } = setup();
    await composer.pasteWithoutText("t1");
    assert.deepEqual(calls, [CTRL_V]);
    assert.equal(composer.draft("t1"), "");
    assert.equal(composer.card("t1", "idle").error, undefined);
  });

  it("sends Ctrl+V and keeps the draft as the field's text, when the draft is held", async () => {
    const { composer, calls } = setup();
    composer.edit("t1", "hi");
    await composer.pasteWithoutText("t1");
    assert.deepEqual(calls, [CTRL_V]);
    assert.equal(composer.draft("t1"), "hi");
  });

  it("sends the draft after the image Claude Code attached, in the same submitted message", async () => {
    const made = withModel();
    made.composer.edit("t1", "describe it");
    await made.composer.pasteWithoutText("t1");
    assert.equal(made.terminal.buffer(), "[Image #1] ");
    await made.composer.press("t1", made.composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(made.terminal.submitted, ["[Image #1] \ndescribe it"]);
    assert.equal(made.composer.draft("t1"), "");
    assert.equal(heldCard(made.composer), undefined);
    assert.equal(made.composer.card("t1", "idle").error, undefined);
  });

  it("sends the draft over the text the terminal's prompt held before the paste and the image's token after it", async () => {
    const made = withModel({ draft: "see" });
    made.composer.edit("t1", "this");
    await made.composer.pasteWithoutText("t1");
    await made.composer.press("t1", made.composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(made.terminal.submitted, ["see[Image #1] \nthis"]);
  });

  it("sends the draft over the tokens of two pastes", async () => {
    const made = withModel();
    made.composer.edit("t1", "compare");
    await made.composer.pasteWithoutText("t1");
    await made.composer.pasteWithoutText("t1");
    assert.equal(made.terminal.buffer(), "[Image #1] [Image #2] ");
    await made.composer.press("t1", made.composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(made.terminal.submitted, ["[Image #1] [Image #2] \ncompare"]);
  });

  it("sends the draft over the token when the box held a suggestion before the paste, which the token replaced", async () => {
    const made = withModel({ suggestion: "run the tests" });
    made.composer.edit("t1", "describe it");
    await made.composer.pasteWithoutText("t1");
    await made.composer.press("t1", made.composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(made.terminal.submitted, ["[Image #1] \ndescribe it"]);
  });

  it("holds the draft with the unsent-text notice when the prompt gained other text after the paste, and Send anyway sends it over", async () => {
    const made = withModel({ draft: "see" });
    made.composer.edit("t1", "this");
    await made.composer.pasteWithoutText("t1");
    made.terminal.type("more");
    await made.composer.press("t1", made.composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(made.terminal.submitted, []);
    assert.equal(made.composer.draft("t1"), "this");
    assert.deepEqual(heldCard(made.composer), {
      message: "The terminal's prompt has unsent text: “see[Image #1] more”. Send or clear it there, or",
      action: "Send anyway",
    });
    await made.composer.sendAnyway("t1", made.composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(made.terminal.submitted, ["see[Image #1] more\nthis"]);
  });

  it("holds the draft when text was left in the prompt after a paste whose send went out", async () => {
    const made = withModel();
    made.composer.edit("t1", "first");
    await made.composer.pasteWithoutText("t1");
    await made.composer.press("t1", made.composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    made.terminal.type("[Image #2] ");
    made.composer.edit("t1", "second");
    await made.composer.press("t1", made.composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(made.terminal.submitted, ["[Image #1] \nfirst"]);
    assert.equal(heldCard(made.composer)?.action, "Send anyway");
  });

  it("holds the draft when text was left in the prompt after a paste whose queued message went out by Send anyway", async () => {
    const made = withModel();
    await queuedBeforePaste(made);
    await made.composer.sendQueuedNow("t1", queuedId(made.composer), "idle", view(EARLIER));
    assert.equal(heldCard(made.composer)?.action, "Send anyway");
    await made.composer.sendAnyway("t1", made.composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(made.terminal.submitted, ["[Image #1] \nqueued"]);
    await typedTokenThenPress(made);
    assert.deepEqual(made.terminal.submitted, ["[Image #1] \nqueued"]);
    assert.equal(heldCard(made.composer)?.action, "Send anyway");
  });

  it("holds the draft when text was left in the prompt after a paste whose queued message went out by Send now", async () => {
    const made = withModel();
    await queuedBeforePaste(made);
    made.terminal.clear();
    await made.composer.sendQueuedNow("t1", queuedId(made.composer), "idle", view(EARLIER));
    assert.deepEqual(made.terminal.submitted, ["queued"]);
    await typedTokenThenPress(made);
    assert.deepEqual(made.terminal.submitted, ["queued"]);
    assert.equal(heldCard(made.composer)?.action, "Send anyway");
  });

  it("holds the draft when the draft was emptied after the paste and typed again", async () => {
    const made = withModel();
    made.composer.edit("t1", "first");
    await made.composer.pasteWithoutText("t1");
    made.composer.edit("t1", "");
    made.composer.edit("t1", "second");
    await made.composer.press("t1", made.composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(made.terminal.submitted, []);
    assert.equal(heldCard(made.composer)?.action, "Send anyway");
  });

  it("holds the draft when the person deleted the token in the terminal and typed other text there", async () => {
    const made = withModel();
    made.composer.edit("t1", "this");
    await made.composer.pasteWithoutText("t1");
    made.terminal.clear();
    made.terminal.type("typed");
    await made.composer.press("t1", made.composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(made.terminal.submitted, []);
    assert.deepEqual(heldCard(made.composer), {
      message: "The terminal's prompt has unsent text: “typed”. Send or clear it there, or",
      action: "Send anyway",
    });
  });

  it("holds the draft when the prompt could not be read before the paste", async () => {
    const made = withModel();
    made.composer.edit("t1", "this");
    made.terminal.mute = "fail";
    await made.composer.pasteWithoutText("t1");
    made.terminal.mute = undefined;
    await made.composer.press("t1", made.composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(made.terminal.submitted, []);
    assert.equal(heldCard(made.composer)?.action, "Send anyway");
  });

  it("sends the draft over the tokens once the screen can be read again, after a press while it could not be", async () => {
    const made = withModel();
    made.composer.edit("t1", "this");
    await made.composer.pasteWithoutText("t1");
    made.terminal.mute = "fail";
    await made.composer.press("t1", made.composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(made.terminal.submitted, []);
    made.terminal.mute = undefined;
    await made.composer.press("t1", made.composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(made.terminal.submitted, ["[Image #1] \nthis"]);
    assert.equal(heldCard(made.composer), undefined);
  });

  it("sends the draft over the text before the paste and the token that is left, after the person removed another token", async () => {
    const made = withModel({ draft: "see" });
    made.composer.edit("t1", "this");
    await made.composer.pasteWithoutText("t1");
    await made.composer.pasteWithoutText("t1");
    made.terminal.clear();
    made.terminal.type("see[Image #2] ");
    await made.composer.press("t1", made.composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(made.terminal.submitted, ["see[Image #2] \nthis"]);
  });

  describe("with a shell command in the field and the token waiting", () => {
    const REFUSED =
      "The terminal's prompt holds an image, and a shell command typed after it would not run as one. Remove the image there, or delete the ! to send a message.";

    it("sends nothing, keeps the draft and says to remove the image or the !", async () => {
      const made = withModel();
      made.composer.edit("t1", "!ls");
      await made.composer.pasteWithoutText("t1");
      await made.composer.press("t1", made.composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
      assert.equal(made.calls.filter((call) => call[0] === "send").length, 0);
      assert.deepEqual(made.terminal.submitted, []);
      assert.equal(made.composer.draft("t1"), "!ls");
      assert.equal(made.composer.card("t1", "idle").notice, REFUSED);
      assert.equal(made.composer.card("t1", "idle").error, undefined);
    });

    it("sends nothing while the token waits, though the prompt could not be read before the paste", async () => {
      const made = withModel();
      made.composer.edit("t1", "!ls");
      made.terminal.mute = "fail";
      await made.composer.pasteWithoutText("t1");
      made.terminal.mute = undefined;
      await made.composer.press("t1", made.composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
      assert.equal(made.calls.filter((call) => call[0] === "send").length, 0);
      assert.equal(made.composer.card("t1", "idle").notice, REFUSED);
      made.terminal.clear();
      await made.composer.press("t1", made.composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
      assert.deepEqual(made.terminal.submitted, ["!ls"]);
    });

    it("sends nothing while the token waits, though the prompt held a slash command before the paste", async () => {
      const made = withModel({ draft: "/help" });
      made.composer.edit("t1", "!ls");
      await made.composer.pasteWithoutText("t1");
      await made.composer.press("t1", made.composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
      assert.equal(made.calls.filter((call) => call[0] === "send").length, 0);
      assert.equal(made.composer.card("t1", "idle").notice, REFUSED);
    });

    it("sends the command once the person removed the image in the terminal", async () => {
      const made = withModel();
      made.composer.edit("t1", "!ls");
      await made.composer.pasteWithoutText("t1");
      made.terminal.clear();
      await made.composer.press("t1", made.composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
      assert.deepEqual(made.terminal.submitted, ["!ls"]);
      assert.equal(made.composer.card("t1", "idle").notice, undefined);
    });
  });

  it("sends the draft alone when the person cleared the terminal's prompt after the paste", async () => {
    const made = withModel();
    made.composer.edit("t1", "hello");
    await made.composer.pasteWithoutText("t1");
    made.terminal.clear();
    await made.composer.press("t1", made.composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(made.terminal.submitted, ["hello"]);
  });

  it("holds a draft sent without a paste before it when the terminal's prompt holds text, as before", async () => {
    const made = withModel({ draft: "[Image #1] " });
    made.composer.edit("t1", "hello");
    await made.composer.press("t1", made.composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(made.terminal.submitted, []);
    assert.equal(heldCard(made.composer)?.action, "Send anyway");
  });

  it("sends nothing when a text paste only changed the draft", async () => {
    const { composer, calls } = setup();
    composer.edit("t1", "pasted words");
    assert.deepEqual(calls, []);
    assert.equal(composer.draft("t1"), "pasted words");
  });

  it("sends nothing when no terminal is shown", async () => {
    const { composer, calls } = setup();
    await composer.pasteWithoutText(undefined);
    assert.deepEqual(calls, []);
  });

  it("sends nothing while a send of the same terminal is in flight", async () => {
    const { composer, calls, answer } = setup();
    const waiting = held();
    answer.next = waiting.answer;
    composer.edit("t1", "hi");
    const pressed = composer.press("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    await settle();
    await composer.pasteWithoutText("t1");
    assert.deepEqual(calls, [["send", "t1", "--", "hi"]]);
    waiting.release();
    await pressed;
  });

  it("keeps the draft and says why on the card when hc fails, and the draft goes out as it was", async () => {
    const { composer, calls, answer } = setup();
    composer.edit("t1", "hi");
    answer.next = { code: 1, stdout: "", stderr: "terminal gone" };
    await composer.pasteWithoutText("t1");
    assert.equal(composer.draft("t1"), "hi");
    assert.equal(composer.card("t1", "idle").error, "terminal gone");
    answer.next = OK;
    await composer.press("t1", composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(calls.at(-1), ["send", "t1", "--", "hi"]);
  });

  it("keeps the draft and rejects nothing when hc cannot run", async () => {
    const { composer, answer } = setup();
    composer.edit("t1", "hi");
    answer.next = new Error("hc not found");
    await composer.pasteWithoutText("t1");
    assert.equal(composer.draft("t1"), "hi");
    assert.equal(composer.card("t1", "idle").error, "hc not found");
  });

  it("does not send the draft over the prompt after a paste that failed", async () => {
    const made = withModel({ draft: "typed" });
    made.composer.edit("t1", "hi");
    const run = made.answer.next;
    made.answer.next = async (args) =>
      args[0] === "keys" ? { code: 1, stdout: "", stderr: "gone" } : (run as (a: string[]) => Promise<HcAnswer>)(args);
    await made.composer.pasteWithoutText("t1");
    made.answer.next = run;
    await made.composer.press("t1", made.composer.draft("t1"), "send", "idle", BANG, view(EARLIER));
    assert.deepEqual(made.terminal.submitted, []);
    assert.equal(heldCard(made.composer)?.action, "Send anyway");
  });
});

describe("a queued message sent when the turn ends, with two chat panes open for the terminal", () => {
  const learned = (session: string, askedAt: number): Shown => ({ session, turns: EARLIER, askedAt });

  /** Queues a message, ends the turn with a pane open for each view, in that order, and counts each view's rows. */
  async function sentQueued(views: (Shown | undefined)[]): Promise<number[]> {
    const shared = new SharedComposer({
      sendMode: () => "steer",
      hc: async () => OK,
      pickFiles: async () => null,
      sizeOf: async () => 1000,
      isLocal: () => true,
      after: (_milliseconds, action) => void setImmediate(action),
      now: () => 1000,
      promptReader: () => undefined,
    });
    for (const shown of views) shared.open({ terminal: () => "t1", shown: () => shown, changed: () => undefined });
    shared.composer.edit("t1", "one");
    await shared.composer.submitOther("t1", shared.composer.draft("t1"), "send", "working", BANG, views[0]);
    await shared.watch([["t1", "working"]]);
    await shared.watch([["t1", "idle"]]);
    return views.flatMap((shown) => (shown === undefined ? [] : [shared.composer.pendingRows("t1", shown).length]));
  }

  it("is kept in the session of the pane that learned its session last, not of the one opened first", async () => {
    assert.deepEqual(await sentQueued([learned("left", 100), learned("current", 200)]), [0, 1]);
    assert.deepEqual(await sentQueued([learned("current", 200), learned("left", 100)]), [1, 0]);
  });

  it("is kept in the session of a later pane when the one opened first shows no conversation", async () => {
    assert.deepEqual(await sentQueued([undefined, learned("current", 200)]), [1]);
  });

  it("is kept in the session of the only pane", async () => {
    assert.deepEqual(await sentQueued([learned("current", 200)]), [1]);
  });

  it("is kept in the session of the pane opened first when both learned theirs at the same time", async () => {
    assert.deepEqual(await sentQueued([learned("first", 200), learned("second", 200)]), [1, 0]);
  });
});
