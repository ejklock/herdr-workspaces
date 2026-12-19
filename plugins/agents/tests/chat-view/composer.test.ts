import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readClaudeCodePrompt } from "../../src/adapters/claude-code/prompt.ts";
import { Composer, PROMPT_POLL_MS, PROMPT_POLL_READS, type Card, type HcAnswer } from "../../src/chat-view/composer.ts";
import type { Shown } from "../../src/chat-view/pending.ts";
import type { Status } from "../../src/chat-view/state.ts";
import type { Turn } from "../../src/port/conversation.ts";
import type { ReadPrompt } from "../../src/port/prompt.ts";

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
  const composer = new Composer({
    promptReader: () => prompt.reader,
    now: () => clock.now,
    pickFiles: async () => {
      if (picker.next instanceof Error) throw picker.next;
      return picker.next;
    },
    hc: async args => {
      calls.push(args);
      const next = answer.next;
      if (next instanceof Error) throw next;
      return typeof next === "function" ? next(args) : next;
    },
    sizeOf: async path => (sizes.has(path) ? sizes.get(path) : 1000),
    isLocal: () => place.local,
    after: (milliseconds, action) => {
      timers.push({ milliseconds, action });
      if (runTimers) setImmediate(action);
    },
    changed: () => void (changed += 1),
  });
  return { composer, calls, changes: () => changed, answer, sizes, place, timers, picker, clock, prompt };
}

/** An `hc` that copies each file to `/landed/<name>` and accepts any send, as it does for a terminal of another machine. */
const copiesBeside =
  (landing = "/landed"): ((args: string[]) => Promise<HcAnswer>) =>
  async args => {
    if (args[0] !== "put") return OK;
    const file = args[3] ?? "";
    return { code: 0, stdout: JSON.stringify({ path: `${landing}/${file.slice(file.lastIndexOf("/") + 1)}`, bytes: 1 }), stderr: "" };
  };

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

const MEGABYTE = 1024 * 1024;
const names = (composer: Composer, terminal: string): string[] => composer.card(terminal, "idle").chips.map(chip => chip.name);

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
    await composer.attach("t1", Array.from({ length: 11 }, (_, index) => `/f/${index}.txt`));
    assert.equal(composer.card("t1", "idle").chips.length, 10);
    assert.equal(composer.card("t1", "idle").notice, "At most 10 files can be attached");
  });

  it("takes the notice off after a few seconds, and not before", async () => {
    const { composer, timers } = setup();
    await composer.attach("t1", ["/f/a.txt", "/f/a.txt"]);
    assert.equal(composer.card("t1", "idle").notice, "a.txt is already attached");
    assert.equal(timers.length, 1);
    assert.ok((timers[0]?.milliseconds ?? 0) >= 2000 && (timers[0]?.milliseconds ?? 0) <= 10_000, `${timers[0]?.milliseconds} ms`);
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
    await composer.press("t1", "idle", BANG);
    await composer.attach("t1", ["/f/a.txt"]);
    assert.equal(composer.card("t1", "idle").error, undefined);
    await composer.press("t1", "idle", BANG);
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
    await composer.press("t1", "blocked", BANG);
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
    await composer.press("t1", "idle", BANG);
    assert.deepEqual(calls, [["send", "t1", "--", "/home/me/a.png\n/home/me/b.txt"]]);
  });

  it("sends the draft, a blank line and each path for text and two files", async () => {
    const { composer, calls } = setup();
    composer.edit("t1", "Compare these");
    await composer.attach("t1", ["/home/me/a.png", "/home/me/b.txt"]);
    await composer.submit("t1", "idle", BANG);
    assert.deepEqual(calls, [["send", "t1", "--", "Compare these\n\n/home/me/a.png\n/home/me/b.txt"]]);
  });

  describe("while shell mode is on", () => {
    const REASON = "Shell mode sends a command; turn it off to send files";

    async function shellWithFile(): Promise<Setup> {
      const test = setup();
      test.composer.edit("t1", "cat");
      test.composer.toggleShell("t1");
      await test.composer.attach("t1", ["/home/me/a.txt"]);
      return test;
    }

    it("disables Send and says why, for a draft with a file and for a file alone", async () => {
      const { composer } = await shellWithFile();
      for (const draft of ["cat", ""]) {
        composer.edit("t1", draft);
        const card = composer.card("t1", "idle");
        assert.equal(card.button, "send");
        assert.equal(card.enabled, false);
        assert.equal(card.hint, REASON);
      }
    });

    it("sends nothing on a press or on Enter, and keeps the draft, the file and shell mode", async () => {
      const { composer, calls } = await shellWithFile();
      await composer.press("t1", "idle", BANG);
      await composer.submit("t1", "idle", BANG);
      assert.deepEqual(calls, []);
      assert.equal(composer.draft("t1"), "cat");
      assert.deepEqual(names(composer, "t1"), ["a.txt"]);
      assert.equal(composer.card("t1", "idle").shell, true);
    });

    it("sends the draft and the file again once shell mode is turned off", async () => {
      const { composer, calls } = await shellWithFile();
      composer.toggleShell("t1");
      const card = composer.card("t1", "idle");
      assert.equal(card.enabled, true);
      assert.equal(card.hint, undefined);
      await composer.press("t1", "idle", BANG);
      assert.deepEqual(calls, [["send", "t1", "--", "cat\n\n/home/me/a.txt"]]);
    });

    it("sends the shell command again once the last file is removed", async () => {
      const { composer, calls } = await shellWithFile();
      composer.detach("t1", "/home/me/a.txt");
      const card = composer.card("t1", "idle");
      assert.equal(card.enabled, true);
      assert.equal(card.hint, undefined);
      await composer.press("t1", "idle", BANG);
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
      composer.edit("t1", "ls");
      composer.toggleShell("t1");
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
    await composer.press("box/t1", "idle", BANG);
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
    const sending = composer.press("t1", "idle", BANG);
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
    const first = composer.press("box/t1", "idle", BANG);
    await composer.press("box/t1", "idle", BANG);
    assert.equal(calls.length, 1);
    answer.next = copiesBeside();
    pending.release({ code: 0, stdout: JSON.stringify({ path: "/landed/a.txt" }), stderr: "" });
    await first;
  });

  describe("when a copy fails", () => {
    const FAILURES: { title: string; answer: HcAnswer | Error; error: string }[] = [
      { title: "hc put refuses", answer: { code: 1, stdout: "", stderr: "box is unreachable\nmore" }, error: "b.txt could not be copied to the terminal's machine: box is unreachable" },
      { title: "hc put refuses without a word", answer: { code: 4, stdout: "", stderr: "" }, error: "b.txt could not be copied to the terminal's machine: hc exited with code 4" },
      { title: "hc cannot run", answer: new Error("spawn hc ENOENT"), error: "b.txt could not be copied to the terminal's machine: spawn hc ENOENT" },
      { title: "hc put names a path that is not absolute", answer: { code: 0, stdout: JSON.stringify({ path: "b.txt" }), stderr: "" }, error: "hc put did not say where b.txt landed" },
      { title: "hc put names no path", answer: { code: 0, stdout: "{}", stderr: "" }, error: "hc put did not say where b.txt landed" },
      { title: "hc put prints no JSON", answer: { code: 0, stdout: "copied", stderr: "" }, error: "hc put did not say where b.txt landed" },
    ];
    for (const { title, answer: failure, error } of FAILURES) {
      it(`sends nothing, keeps the draft and the chips, and shows why when ${title}`, async () => {
        const { composer, calls, answer, place } = setup();
        place.local = false;
        answer.next = async args => {
          if (args[0] === "put" && args[3] === "/f/b.txt") {
            if (failure instanceof Error) throw failure;
            return failure;
          }
          return copiesBeside()(args);
        };
        composer.edit("box/t1", "Look");
        await composer.attach("box/t1", ["/f/a.txt", "/f/b.txt", "/f/c.txt"]);
        await composer.press("box/t1", "idle", BANG);
        assert.deepEqual(calls, [["put", "--json", "box/t1", "/f/a.txt"], ["put", "--json", "box/t1", "/f/b.txt"]]);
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
      await composer.press("box/t1", "idle", BANG);
      answer.next = copiesBeside();
      await composer.press("box/t1", "idle", BANG);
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
    await composer.press("t1", "idle", BANG);
    assert.deepEqual(calls, []);
    assert.equal(composer.draft("t1"), "Look");
    assert.deepEqual(names(composer, "t1"), ["a.txt"]);
    assert.equal(composer.card("t1", "idle").error, "it is not known whether the terminal runs on this computer");
  });

  it("does not ask where the terminal runs for a message with no files", async () => {
    const { composer, calls, place } = setup();
    place.local = undefined;
    composer.edit("t1", "hi");
    await composer.press("t1", "idle", BANG);
    assert.deepEqual(calls, [["send", "t1", "--", "hi"]]);
  });

  it("keeps the files when the send itself fails", async () => {
    const { composer, answer } = setup();
    answer.next = { code: 1, stdout: "", stderr: "terminal gone" };
    composer.edit("t1", "hi");
    await composer.attach("t1", ["/f/a.txt"]);
    await composer.press("t1", "idle", BANG);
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
const texts = (composer: Composer, terminal: string, shown: Shown): string[] => composer.pending(terminal, shown).map(message => message.text);

describe("the messages shown as pending after a press", () => {
  it("are the text and the file names of the press, from the press, with the newest transcript time as the baseline", async () => {
    const { composer, answer, clock } = setup();
    const inFlight = held();
    answer.next = inFlight.answer;
    composer.edit("t1", "Compare these");
    await composer.attach("t1", ["/home/me/a.png", "/home/me/b.txt"]);
    clock.now = 4000;
    const press = composer.press("t1", "idle", BANG, view(EARLIER));
    const [message] = composer.pending("t1", view(EARLIER));
    assert.deepEqual({ text: message?.text, files: message?.files, at: message?.at, baseline: message?.baseline }, { text: "Compare these", files: ["a.png", "b.txt"], at: 4000, baseline: 100 });
    inFlight.release();
    await press;
    assert.equal(composer.pending("t1", view(EARLIER)).length, 1);
  });

  it("have no line break or space at their end, as the transcript holds the message the agent received", async () => {
    const { composer } = setup();
    composer.edit("t1", "first\nsecond\n");
    await composer.press("t1", "idle", BANG, view(EARLIER));
    assert.deepEqual(texts(composer, "t1", view(EARLIER)), ["first\nsecond"]);
  });

  it("have no baseline when the conversation held no turn with a time at the press", async () => {
    const { composer } = setup();
    composer.edit("t1", "hi");
    await composer.submit("t1", "idle", BANG, view([]));
    assert.equal(composer.pending("t1", view([]))[0]?.baseline, undefined);
  });

  it("are gone once the transcript holds a turn that starts after the press with the same text", async () => {
    const { composer } = setup();
    composer.edit("t1", "hi");
    await composer.press("t1", "idle", BANG, view(EARLIER));
    const landed = [...EARLIER, said("t2", "hi", 300)];
    assert.deepEqual(composer.pending("t1", view(landed)), []);
    assert.deepEqual(composer.pending("t1", view(EARLIER)), []);
  });

  it("stay when a message with other text arrives, as one typed in the terminal", async () => {
    const { composer } = setup();
    composer.edit("t1", "hi");
    await composer.press("t1", "idle", BANG, view(EARLIER));
    assert.deepEqual(texts(composer, "t1", view([...EARLIER, said("t2", "typed in the terminal", 300)])), ["hi"]);
  });

  it("keep the second message when the first lands while the second is being sent, with other text", async () => {
    const { composer, answer } = setup();
    composer.edit("t1", "m1");
    await composer.press("t1", "idle", BANG, view(EARLIER));
    const second = held();
    answer.next = second.answer;
    composer.edit("t1", "m2");
    const press = composer.press("t1", "working", BANG, view(EARLIER));
    const m1Landed = view([...EARLIER, said("t2", "m1", 300)]);
    assert.deepEqual(texts(composer, "t1", m1Landed), ["m2"]);
    second.release();
    await press;
    assert.deepEqual(texts(composer, "t1", m1Landed), ["m2"]);
  });

  it("keep the second message when the first lands while the second is being sent, with the same text", async () => {
    const { composer, answer } = setup();
    composer.edit("t1", "ok");
    await composer.press("t1", "idle", BANG, view(EARLIER));
    const second = held();
    answer.next = second.answer;
    composer.edit("t1", "ok");
    const press = composer.press("t1", "working", BANG, view(EARLIER));
    const oneLanded = view([...EARLIER, said("t2", "ok", 300)]);
    for (let look = 0; look < 3; look += 1) assert.equal(composer.pending("t1", oneLanded).length, 1);
    second.release();
    await press;
    assert.equal(composer.pending("t1", oneLanded).length, 1);
    assert.deepEqual(composer.pending("t1", view([...EARLIER, said("t2", "ok", 300), said("t3", "ok", 400)])), []);
  });

  it("are dropped 30 s after each press by the local clock", async () => {
    const { composer, clock } = setup();
    composer.edit("t1", "hi");
    await composer.press("t1", "idle", BANG, view(EARLIER));
    clock.now = 1000 + 29_900;
    assert.equal(composer.pending("t1", view(EARLIER)).length, 1);
    clock.now = 1000 + 30_000;
    assert.deepEqual(composer.pending("t1", view(EARLIER)), []);
  });

  it("are judged at the time the view gives, so two looks at one moment agree", async () => {
    const { composer, clock } = setup();
    composer.edit("t1", "hi");
    await composer.press("t1", "idle", BANG, view(EARLIER));
    clock.now = 1000 + 31_000;
    assert.equal(composer.pending("t1", view(EARLIER), 1000 + 29_900).length, 1);
    assert.deepEqual(composer.pending("t1", view(EARLIER), 1000 + 30_000), []);
  });

  it("are dropped, all of them, when the session changes", async () => {
    const { composer } = setup();
    composer.edit("t1", "hi");
    await composer.press("t1", "idle", BANG, view(EARLIER));
    assert.deepEqual(composer.pending("t1", view(EARLIER, "after /clear")), []);
    assert.deepEqual(composer.pending("t1", view(EARLIER)), []);
  });

  it("are gone for a send that failed, and the draft stays with its error", async () => {
    const { composer, answer } = setup();
    answer.next = { code: 1, stdout: "", stderr: "terminal gone" };
    composer.edit("t1", "hi");
    await composer.press("t1", "idle", BANG, view(EARLIER));
    assert.deepEqual(composer.pending("t1", view(EARLIER)), []);
    assert.equal(composer.draft("t1"), "hi");
    assert.equal(composer.card("t1", "idle").error, "terminal gone");
  });

  it("are gone for a send whose files could not be copied", async () => {
    const { composer, place } = setup();
    place.local = undefined;
    composer.edit("t1", "Look");
    await composer.attach("t1", ["/f/a.txt"]);
    await composer.press("t1", "idle", BANG, view(EARLIER));
    assert.deepEqual(composer.pending("t1", view(EARLIER)), []);
  });

  it("leave an earlier message in place when a later one fails", async () => {
    const { composer, answer } = setup();
    composer.edit("t1", "m1");
    await composer.press("t1", "idle", BANG, view(EARLIER));
    answer.next = { code: 1, stdout: "", stderr: "terminal gone" };
    composer.edit("t1", "m2");
    await composer.press("t1", "working", BANG, view(EARLIER));
    assert.deepEqual(texts(composer, "t1", view(EARLIER)), ["m1"]);
  });

  it("are none for a Stop press", async () => {
    const { composer } = setup();
    await composer.press("t1", "working", BANG, view(EARLIER));
    assert.deepEqual(composer.pending("t1", view(EARLIER)), []);
  });

  it("are none for a shell-mode send, which is a command and not a message", async () => {
    const { composer, calls } = setup();
    composer.edit("t1", "ls");
    composer.toggleShell("t1");
    await composer.press("t1", "idle", BANG, view(EARLIER));
    assert.deepEqual(calls, [["send", "t1", "--", "!ls"]]);
    assert.deepEqual(composer.pending("t1", view(EARLIER)), []);
  });

  it("are kept for each terminal apart, and forgotten for a terminal that closed", async () => {
    const { composer } = setup();
    composer.edit("t1", "one");
    composer.edit("t2", "two");
    await composer.press("t1", "idle", BANG, view(EARLIER));
    await composer.press("t2", "idle", BANG, view(EARLIER));
    assert.deepEqual(texts(composer, "t1", view(EARLIER)), ["one"]);
    assert.deepEqual(texts(composer, "t2", view(EARLIER)), ["two"]);
    composer.forgetClosed(new Set(["t2"]));
    assert.deepEqual(composer.pending("t1", view(EARLIER)), []);
    assert.deepEqual(texts(composer, "t2", view(EARLIER)), ["two"]);
  });
});

const SCREENS = join(dirname(fileURLToPath(import.meta.url)), "..", "adapters", "claude-code", "fixtures");
const screenOf = (name: string): string => readFileSync(join(SCREENS, name), "utf8");

/** An `hc` that answers `read` with the screen the test sets, and accepts every other command. */
function showing(first: string): { answer: (args: string[]) => Promise<HcAnswer>; screen: { text: string } } {
  const screen = { text: first };
  return { screen, answer: async args => (args[0] === "read" ? { code: 0, stdout: screen.text, stderr: "" } : OK) };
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
  made.answer.next = async args =>
    args[0] === command && (key === undefined || args.includes(key)) ? replacement : typeof before === "function" ? before(args) : OK;
}

const HELD_MESSAGE = "The terminal's prompt has unsent text: “hello”. Send or clear it there, or";
const heldCard = (composer: Composer): Card["held"] => composer.card("t1", "idle").held;
/** The keys that delete the line the caret is on, which tells Herdr the draft was cleared, and the key that pastes it back. */
const CUT = ["keys", "t1", "ctrl+e", "ctrl+u"];
const PASTE = ["keys", "t1", "ctrl+y"];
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
 * the ones the composer sends: ctrl+e goes to the end of the line, ctrl+u deletes to the start of the line (at the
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
  private held: boolean;
  private stale = 0;
  private shown: string;
  private reads = 0;
  private readonly hooks: { call: number; when: "before" | "after"; action: () => void }[] = [];

  constructor(options: { draft?: string; caret?: Caret; kill?: string; suggestion?: string; lag?: number; width?: number } = {}) {
    const draft = options.draft ?? "";
    this.lines = draft.split("\n");
    this.row = options.caret?.row ?? this.lines.length - 1;
    this.col = options.caret?.col ?? (this.lines[this.row]?.length ?? 0);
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
    if (this.mute === "fail") return { code: 1, stdout: "", stderr: "terminal gone" };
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
  }

  private run(when: "before" | "after"): void {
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
    const rows = this.lines.flatMap(line => this.wrapped(line));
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
const withoutReads = (calls: string[][]): string[][] => calls.filter(call => call[0] !== "read");

describe("a send over text already in the terminal's prompt", () => {
  it("reads the screen once and then sends, when the prompt is empty", async () => {
    const { composer, calls } = withPromptReading(screenOf("empty.txt"));
    composer.edit("t1", "hi");
    await composer.press("t1", "idle", BANG);
    assert.deepEqual(calls, [["read", "t1"], ["send", "t1", "--", "hi"]]);
    assert.equal(composer.draft("t1"), "");
    assert.equal(heldCard(composer), undefined);
  });

  it("shows the pending message as soon as the screen was read, without waiting for the send to end", async () => {
    const made = withPromptReading(screenOf("empty.txt"));
    const { composer, changes } = made;
    const inFlight = held();
    const before = made.answer.next;
    made.answer.next = args => (args[0] === "send" ? inFlight.answer(args) : typeof before === "function" ? before(args) : Promise.resolve(OK));
    composer.edit("t1", "hi");
    const press = composer.press("t1", "idle", BANG, view(EARLIER));
    await settle();
    assert.deepEqual(texts(composer, "t1", view(EARLIER)), ["hi"]);
    assert.equal(changes(), 2);
    inFlight.release();
    await press;
  });

  it("reads the screen and sends nothing, when the prompt holds a draft, and names the draft on the card", async () => {
    const { composer, calls } = withPromptReading(screenOf("draft-one-line.txt"));
    composer.edit("t1", "hi");
    await composer.press("t1", "idle", BANG, view(EARLIER));
    assert.deepEqual(calls, [["read", "t1"]]);
    assert.deepEqual(heldCard(composer), { message: HELD_MESSAGE, action: "Send anyway" });
    assert.equal(composer.card("t1", "idle").error, undefined);
  });

  it("keeps the draft and the files, copies nothing and records no pending message", async () => {
    const { composer, calls, place } = withPromptReading(screenOf("draft-one-line.txt"));
    place.local = false;
    composer.edit("t1", "hi");
    await composer.attach("t1", ["/f/a.txt"]);
    await composer.press("t1", "idle", BANG, view(EARLIER));
    assert.deepEqual(calls, [["read", "t1"]]);
    assert.equal(composer.draft("t1"), "hi");
    assert.deepEqual(names(composer, "t1"), ["a.txt"]);
    assert.deepEqual(composer.pending("t1", view(EARLIER)), []);
  });

  it("shows a long draft on one line, cut at 60 characters", async () => {
    const { composer } = withPromptReading(screenOf("draft-wrapped.txt"));
    composer.edit("t1", "hi");
    await composer.press("t1", "idle", BANG);
    assert.equal(
      heldCard(composer)?.message,
      "The terminal's prompt has unsent text: “x the quick brown fox jumps over the lazy dog the quick bro…”. Send or clear it there, or",
    );
  });

  it("shows a draft of several lines on one line", async () => {
    const { composer } = withPromptReading(screenOf("draft-two-lines.txt"));
    composer.edit("t1", "hi");
    await composer.press("t1", "idle", BANG);
    assert.equal(heldCard(composer)?.message, "The terminal's prompt has unsent text: “hello second line”. Send or clear it there, or");
  });

  it("takes the notice off when the draft is edited", async () => {
    const { composer } = withPromptReading(screenOf("draft-one-line.txt"));
    composer.edit("t1", "hi");
    await composer.press("t1", "idle", BANG);
    composer.edit("t1", "hi there");
    assert.equal(heldCard(composer), undefined);
  });

  it("takes the notice off when a later press finds the prompt empty, and sends", async () => {
    const { composer, calls, screen } = withPromptReading(screenOf("draft-one-line.txt"));
    composer.edit("t1", "hi");
    await composer.press("t1", "idle", BANG);
    screen.text = screenOf("empty.txt");
    await composer.press("t1", "idle", BANG);
    assert.equal(heldCard(composer), undefined);
    assert.deepEqual(calls, [["read", "t1"], ["read", "t1"], ["send", "t1", "--", "hi"]]);
  });

  it("keeps the notice when a later press still finds the draft", async () => {
    const { composer, calls } = withPromptReading(screenOf("draft-one-line.txt"));
    composer.edit("t1", "hi");
    await composer.press("t1", "idle", BANG);
    await composer.submit("t1", "idle", BANG);
    assert.deepEqual(calls, [["read", "t1"], ["read", "t1"]]);
    assert.equal(heldCard(composer)?.message, HELD_MESSAGE);
  });

  it("keeps the notice for its own terminal only", async () => {
    const { composer } = withPromptReading(screenOf("draft-one-line.txt"));
    composer.edit("t1", "hi");
    await composer.press("t1", "idle", BANG);
    assert.equal(composer.card("t2", "idle").held, undefined);
  });

  it("drops the notice of a terminal that closed", async () => {
    const { composer } = withPromptReading(screenOf("draft-one-line.txt"));
    composer.edit("t1", "hi");
    await composer.press("t1", "idle", BANG);
    composer.forgetClosed(new Set());
    assert.equal(heldCard(composer), undefined);
  });

  describe("when the reading cannot tell, or the screen cannot be read", () => {
    const cases: { title: string; screen: string | undefined; hc: HcAnswer | Error }[] = [
      { title: "the screen is a permission dialog", screen: "permission-dialog.txt", hc: OK },
      { title: "the screen is the theme picker", screen: "theme-overlay.txt", hc: OK },
      { title: "`hc read` exits with an error", screen: undefined, hc: { code: 1, stdout: "", stderr: "terminal gone" } },
      { title: "`hc read` cannot run", screen: undefined, hc: new Error("hc not found") },
    ];
    for (const { title, screen, hc } of cases) {
      it(`sends as it does with no reading when ${title}`, async () => {
        const { composer, calls, answer, prompt } = setup();
        prompt.reader = readClaudeCodePrompt;
        answer.next = async args => {
          if (args[0] !== "read") return OK;
          if (hc instanceof Error) throw hc;
          return screen === undefined ? hc : { code: 0, stdout: screenOf(screen), stderr: "" };
        };
        composer.edit("t1", "hi");
        await composer.press("t1", "idle", BANG);
        assert.deepEqual(calls, [["read", "t1"], ["send", "t1", "--", "hi"]]);
        assert.equal(composer.draft("t1"), "");
        assert.equal(heldCard(composer), undefined);
      });
    }
  });

  it("reads nothing for a terminal whose program has no prompt reading", async () => {
    const { composer, calls } = setup();
    composer.edit("t1", "hi");
    await composer.press("t1", "idle", BANG);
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
        await composer.press("t1", "idle", BANG, view(EARLIER));
        assert.deepEqual(heldCard(composer), heldWithoutAction(quoted));
        await composer.sendAnyway("t1", "idle", BANG, view(EARLIER));
        assert.deepEqual(calls, [["read", "t1"]]);
        assert.equal(composer.draft("t1"), "hi");
        assert.deepEqual(composer.pending("t1", view(EARLIER)), []);
      });
    }
  });

  it("reads nothing for a shell command, which a draft in the prompt does not change", async () => {
    const { composer, calls } = withPromptReading(screenOf("draft-one-line.txt"));
    composer.edit("t1", "ls");
    composer.toggleShell("t1");
    await composer.press("t1", "idle", BANG);
    assert.deepEqual(calls, [["send", "t1", "--", "!ls"]]);
  });

  it("reads nothing for Stop", async () => {
    const { composer, calls } = withPromptReading(screenOf("draft-one-line.txt"));
    await composer.press("t1", "working", BANG);
    assert.deepEqual(calls, [["interrupt", "t1"]]);
  });

  it("reads nothing for a press the card refuses", async () => {
    const { composer, calls } = withPromptReading(screenOf("draft-one-line.txt"));
    composer.edit("t1", "hi");
    await composer.press("t1", "blocked", BANG);
    assert.deepEqual(calls, []);
  });

  describe("Send anyway", () => {
    it("does nothing while the card holds no notice", async () => {
      const { composer, calls } = withPromptReading(screenOf("draft-one-line.txt"));
      composer.edit("t1", "hi");
      await composer.sendAnyway("t1", "idle", BANG);
      assert.deepEqual(calls, []);
      assert.equal(composer.draft("t1"), "hi");
    });

    it("releases the hold with the keys that clear the line and put it back, sends the message after the draft, and counts as sent", async () => {
      const { composer, calls, terminal } = withModel({ draft: "hello" });
      composer.edit("t1", "hi");
      await composer.press("t1", "idle", BANG, view(EARLIER));
      calls.length = 0;
      await composer.sendAnyway("t1", "idle", BANG, view(EARLIER));
      assert.deepEqual(withoutReads(calls), [CUT, PASTE, ["send", "t1", "--", "\nhi"]]);
      assert.deepEqual(terminal.submitted, ["hello\nhi"]);
      assert.equal(terminal.buffer(), "");
      assert.equal(composer.draft("t1"), "");
      assert.equal(heldCard(composer), undefined);
      assert.equal(composer.card("t1", "idle").error, undefined);
      assert.deepEqual(texts(composer, "t1", view(EARLIER)), ["hi"]);
    });

    it("sends the files with the message, and clears them once sent", async () => {
      const { composer, terminal } = withModel({ draft: "hello" });
      composer.edit("t1", "Look");
      await composer.attach("t1", ["/f/a.txt"]);
      await composer.press("t1", "idle", BANG);
      await composer.sendAnyway("t1", "idle", BANG);
      assert.deepEqual(terminal.submitted, ["hello\nLook\n\n/f/a.txt"]);
      assert.deepEqual(names(composer, "t1"), []);
    });

    it("sends the message alone when the person cleared the prompt in the meantime", async () => {
      const { composer, calls, terminal } = withModel({ draft: "hello" });
      composer.edit("t1", "hi");
      await composer.press("t1", "idle", BANG);
      terminal.clear();
      calls.length = 0;
      await composer.sendAnyway("t1", "idle", BANG);
      assert.deepEqual(calls, [["read", "t1"], ["send", "t1", "--", "hi"]]);
      assert.deepEqual(terminal.submitted, ["hi"]);
      assert.equal(composer.draft("t1"), "");
    });

    it("keeps the draft, takes the pending message back and says why when the keys fail, sending nothing", async () => {
      const made = withModel({ draft: "hello" });
      const { composer, calls, terminal } = made;
      composer.edit("t1", "hi");
      await composer.press("t1", "idle", BANG, view(EARLIER));
      failing(made, "keys", { code: 1, stdout: "", stderr: "terminal gone" });
      calls.length = 0;
      await composer.sendAnyway("t1", "idle", BANG, view(EARLIER));
      assert.deepEqual(withoutReads(calls), [CUT]);
      assert.equal(composer.draft("t1"), "hi");
      assert.equal(composer.card("t1", "idle").error, "terminal gone");
      assert.deepEqual(composer.pending("t1", view(EARLIER)), []);
      assert.deepEqual(terminal.submitted, []);
      assert.equal(terminal.buffer(), "hello");
    });

    it("keeps the draft and says why when putting the deleted line back fails, sending nothing", async () => {
      const made = withModel({ draft: "hello" });
      const { composer, calls, terminal } = made;
      composer.edit("t1", "hi");
      await composer.press("t1", "idle", BANG, view(EARLIER));
      failing(made, "keys", { code: 1, stdout: "", stderr: "terminal gone" }, "ctrl+y");
      calls.length = 0;
      await composer.sendAnyway("t1", "idle", BANG, view(EARLIER));
      assert.deepEqual(withoutReads(calls), [CUT, PASTE]);
      assert.equal(composer.draft("t1"), "hi");
      assert.equal(composer.card("t1", "idle").error, "terminal gone");
      assert.deepEqual(composer.pending("t1", view(EARLIER)), []);
      assert.deepEqual(terminal.submitted, []);
    });

    it("sends nothing, and says why, when the prompt now holds a draft that more text would change", async () => {
      const { composer, calls, screen } = withPromptReading(screenOf("draft-one-line.txt"));
      composer.edit("t1", "hi");
      await composer.press("t1", "idle", BANG, view(EARLIER));
      screen.text = screenOf("draft-shell-command.txt");
      calls.length = 0;
      await composer.sendAnyway("t1", "idle", BANG, view(EARLIER));
      assert.deepEqual(calls, [["read", "t1"]]);
      assert.equal(composer.draft("t1"), "hi");
      assert.equal(composer.card("t1", "idle").error, "The terminal's prompt now holds text that a message added to it would change. Send or clear it there.");
      assert.deepEqual(composer.pending("t1", view(EARLIER)), []);
    });

    it("keeps the draft, takes the pending message back and says why when the send fails", async () => {
      const made = withModel({ draft: "hello" });
      const { composer, terminal } = made;
      composer.edit("t1", "hi");
      await composer.press("t1", "idle", BANG, view(EARLIER));
      failing(made, "send", { code: 1, stdout: "", stderr: "terminal gone" });
      await composer.sendAnyway("t1", "idle", BANG, view(EARLIER));
      assert.equal(composer.draft("t1"), "hi");
      assert.equal(composer.card("t1", "idle").error, "terminal gone");
      assert.deepEqual(composer.pending("t1", view(EARLIER)), []);
      assert.deepEqual(terminal.submitted, []);
      assert.equal(terminal.buffer(), "hello");
    });

    it("is refused while the agent waits for the person", async () => {
      const { composer, calls } = withPromptReading(screenOf("draft-one-line.txt"));
      composer.edit("t1", "hi");
      await composer.press("t1", "idle", BANG);
      calls.length = 0;
      await composer.sendAnyway("t1", "blocked", BANG);
      assert.deepEqual(calls, []);
    });

    it("goes away with the notice when shell mode is switched, as a shell command is sent as it is and would wait on the draft", async () => {
      const { composer, calls } = withPromptReading(screenOf("draft-one-line.txt"));
      composer.edit("t1", "ls");
      await composer.press("t1", "idle", BANG);
      composer.toggleShell("t1");
      assert.equal(heldCard(composer), undefined);
      calls.length = 0;
      await composer.sendAnyway("t1", "idle", BANG);
      assert.deepEqual(calls, []);
      assert.equal(composer.draft("t1"), "ls");
    });

    it("is refused while a send is in flight", async () => {
      const made = withModel({ draft: "hello" });
      const { composer, calls } = made;
      composer.edit("t1", "hi");
      await composer.press("t1", "idle", BANG);
      const before = made.answer.next;
      const inFlight = held();
      const through = (args: string[]): Promise<HcAnswer> => (typeof before === "function" ? before(args) : Promise.resolve(OK));
      made.answer.next = args => (args[0] === "keys" ? inFlight.answer(args).then(() => through(args)) : through(args));
      calls.length = 0;
      const first = composer.sendAnyway("t1", "idle", BANG);
      await settle();
      await composer.sendAnyway("t1", "idle", BANG);
      inFlight.release();
      await first;
      assert.deepEqual(calls.filter(call => call[0] === "send"), [["send", "t1", "--", "\nhi"]]);
    });
  });
});

describe("Send anyway against a model of Claude Code's prompt", () => {
  const NOT_RESTORED = "The terminal's prompt did not come back as it was after the keys were sent, and the message was not sent. Check what it holds in the terminal.";
  const UNREADABLE = "The terminal's prompt could not be read after the keys were sent, so the message was not sent. Check what it holds in the terminal.";
  /** The most screens Send anyway reads: the one before the keys, then the bound for the cut and the bound for the paste. */
  const MOST_READS = 1 + 2 * PROMPT_POLL_READS;
  const readsOf = (calls: string[][]): number => calls.filter(call => call[0] === "read").length;

  /** Presses Send over the model's draft, which shows the notice, then Send anyway; the commands of Send anyway are in `calls`. */
  async function sendAnywayOver(made: Setup & { terminal: ModelTerminal }, message = "hi"): Promise<void> {
    made.composer.edit("t1", message);
    await made.composer.press("t1", "idle", BANG, view(EARLIER));
    assert.equal(heldCard(made.composer)?.action, "Send anyway");
    made.calls.length = 0;
    await made.composer.sendAnyway("t1", "idle", BANG, view(EARLIER));
  }

  /** Nothing was sent: the card keeps the message and says only `why`. */
  function keptWithError(made: Setup, why: string): void {
    assert.equal(made.composer.draft("t1"), "hi");
    assert.equal(made.composer.card("t1", "idle").error, why);
    assert.deepEqual(made.composer.pending("t1", view(EARLIER)), []);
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
    const polls = made.timers.filter(timer => timer.milliseconds === PROMPT_POLL_MS);
    assert.equal(polls.length, readsOf(made.calls) - 1);
  });

  it("sends the message alone when the cut is never drawn within the bound, and the cut line stays in the kill ring", async () => {
    const made = withModel({ draft: "hello", lag: PROMPT_POLL_READS });
    await sendAnywayOver(made);
    assert.deepEqual(made.terminal.submitted, ["hi"]);
    assert.equal(made.terminal.kill, "hello");
    assert.deepEqual(withoutReads(made.calls), [CUT, ["send", "t1", "--", "hi"]]);
    assert.equal(readsOf(made.calls), 1 + PROMPT_POLL_READS);
    assert.equal(made.timers.filter(timer => timer.milliseconds === PROMPT_POLL_MS).length, PROMPT_POLL_READS);
    assert.equal(made.composer.draft("t1"), "");
  });

  it("puts a draft that ends in an empty line back as it was, and never submits its text joined to the message", async () => {
    const made = withModel({ draft: "hello\n" });
    await sendAnywayOver(made);
    assert.deepEqual(made.terminal.submitted, ["hello\n\nhi"]);
    assert.ok(!made.terminal.submitted.includes("hellohi"));
  });

  it("sends the message alone, without pasting, when a suggestion fills the box and an older deletion is in the kill ring", async () => {
    const made = withModel({ suggestion: "run the tests", kill: "old" });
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
    made.composer.edit("t1", "hi");
    await made.composer.attach("t1", ["/f/a.txt"]);
    await made.composer.press("t1", "idle", BANG, view(EARLIER));
    made.calls.length = 0;
    await made.composer.sendAnyway("t1", "idle", BANG, view(EARLIER));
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
});
