import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Composer, type HcAnswer } from "../../src/chat-view/composer.ts";
import type { Shown } from "../../src/chat-view/pending.ts";
import type { Status } from "../../src/chat-view/state.ts";
import type { Turn } from "../../src/port/conversation.ts";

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
};

function setup(): Setup {
  const calls: string[][] = [];
  let changed = 0;
  const answer: Setup["answer"] = { next: OK };
  const sizes: Setup["sizes"] = new Map();
  const place: Setup["place"] = { local: true };
  const timers: Setup["timers"] = [];
  const picker: Setup["picker"] = { next: null };
  const clock: Setup["clock"] = { now: 1000 };
  const composer = new Composer({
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
    after: (milliseconds, action) => void timers.push({ milliseconds, action }),
    changed: () => void (changed += 1),
  });
  return { composer, calls, changes: () => changed, answer, sizes, place, timers, picker, clock };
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
