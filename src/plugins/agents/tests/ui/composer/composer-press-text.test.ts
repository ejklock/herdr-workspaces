// What a press carries: the text the caller saw in the field and the button the card showed. The store acts on it only
// while that text is the terminal's draft and its own card shows that button, so a text that was already sent or queued, was
// typed over, or belongs to another pane is never sent again, and a press of a button the card no longer shows does nothing,
// whoever presses and however late the press arrives. `hc` is the one fake: the program outside the process.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { SendMode } from "#kernel/options.ts";
import { Composer, type HcAnswer } from "#ui/composer/store.ts";
import type { Status } from "#chat-view/state.ts";

const OK: HcAnswer = { code: 0, stdout: "", stderr: "" };
const REFUSED: HcAnswer = { code: 1, stdout: "", stderr: "the terminal refused it" };
const BANG = "!";

type Producer = "press" | "submit" | "submitOther";
const PRODUCERS: readonly Producer[] = ["press", "submit", "submitOther"];

/** A composer whose `hc` records its calls and answers what the test sets, at once or when the test lets a held send go. */
function setup() {
  const calls: string[][] = [];
  const answers: { next: (args: string[]) => Promise<HcAnswer> } = { next: async () => OK };
  const announced = { count: 0 };
  const chosen: { mode: SendMode } = { mode: "steer" };
  const composer = new Composer({
    sendMode: () => chosen.mode,
    promptReader: () => undefined,
    now: () => 1000,
    pickFiles: async () => null,
    hc: async (args) => {
      calls.push(args);
      return answers.next(args);
    },
    sizeOf: async () => 1000,
    isLocal: () => true,
    after: () => undefined,
    changed: () => {
      announced.count += 1;
    },
  });
  /** Makes every `hc` answer wait until the returned function is called. */
  const hold = (): (() => void) => {
    let release: () => void = () => undefined;
    const waiting = new Promise<HcAnswer>((resolve) => {
      release = () => resolve(OK);
    });
    answers.next = () => waiting;
    return release;
  };
  return { composer, calls, answers, hold, announced, chosen };
}

type Made = ReturnType<typeof setup>;

const sendsOf = (calls: string[][]): string[][] => calls.filter((call) => call[0] === "send");
const interruptsOf = (calls: string[][]): string[][] => calls.filter((call) => call[0] === "interrupt");
const queuedTexts = (composer: Composer, status: Status = "working"): string[] =>
  composer.card("t1", status).queued.map((row) => row.text);

/** One press of the producer on a card that showed Send, as the chat makes it: the text it saw, then the store's method. */
function pressed(
  { composer }: Made,
  producer: Producer,
  text: string,
  status: Status,
  shellPrefix: string = BANG,
): Promise<void> {
  return composer[producer]("t1", text, "send", status, shellPrefix);
}

/** One press of the card's Stop button, which only `press` makes. */
function stopped({ composer }: Made, text: string, status: Status): Promise<void> {
  return composer.press("t1", text, "stop", status, BANG);
}

describe("a press the store has already answered", () => {
  for (const producer of PRODUCERS) {
    it(`${producer} of a text sent while the agent is idle, pressed again after the send settled, sends nothing`, async () => {
      const made = setup();
      made.composer.edit("t1", "hello");
      await pressed(made, producer, "hello", "idle");
      await pressed(made, producer, "hello", "idle");
      assert.deepEqual(sendsOf(made.calls), [["send", "t1", "--", "hello"]]);
      assert.equal(made.composer.draft("t1"), "");
    });
  }

  const working: { mode: SendMode; producer: Producer; effect: "queue" | "send" }[] = [
    { mode: "steer", producer: "press", effect: "send" },
    { mode: "steer", producer: "submit", effect: "send" },
    { mode: "steer", producer: "submitOther", effect: "queue" },
    { mode: "queue", producer: "press", effect: "queue" },
    { mode: "queue", producer: "submit", effect: "queue" },
    { mode: "queue", producer: "submitOther", effect: "send" },
  ];
  for (const { mode, producer, effect } of working) {
    it(`${producer} of a text ${effect === "queue" ? "queued" : "sent"} while the agent works on ${mode}, pressed again, ${effect === "queue" ? "queues" : "sends"} nothing more and stops nothing`, async () => {
      const made = setup();
      made.chosen.mode = mode;
      made.composer.edit("t1", "later");
      await pressed(made, producer, "later", "working");
      await pressed(made, producer, "later", "working");
      assert.deepEqual(queuedTexts(made.composer), effect === "queue" ? ["later"] : []);
      assert.deepEqual(sendsOf(made.calls), effect === "send" ? [["send", "t1", "--", "later"]] : []);
      assert.deepEqual(interruptsOf(made.calls), []);
      assert.equal(made.composer.draft("t1"), "");
    });
  }

  it("a press that arrives after the send it started was refused sends the text again", async () => {
    const made = setup();
    made.answers.next = async () => REFUSED;
    made.composer.edit("t1", "hello");
    await pressed(made, "press", "hello", "idle");
    assert.equal(made.composer.card("t1", "idle").error, "the terminal refused it");
    assert.equal(made.composer.draft("t1"), "hello");
    made.answers.next = async () => OK;
    await pressed(made, "press", "hello", "idle");
    assert.deepEqual(sendsOf(made.calls), [
      ["send", "t1", "--", "hello"],
      ["send", "t1", "--", "hello"],
    ]);
    assert.equal(made.composer.draft("t1"), "");
  });

  it("the same text typed again after a send goes out again", async () => {
    const made = setup();
    made.composer.edit("t1", "hello");
    await pressed(made, "submit", "hello", "idle");
    made.composer.edit("t1", "hello");
    await pressed(made, "submit", "hello", "idle");
    assert.deepEqual(sendsOf(made.calls), [
      ["send", "t1", "--", "hello"],
      ["send", "t1", "--", "hello"],
    ]);
  });
});

describe("a press whose text is no longer the whole draft", () => {
  for (const producer of PRODUCERS) {
    it(`${producer} sends its text when more was typed after it, keeps the rest, and a press with the rest sends that once`, async () => {
      const made = setup();
      made.composer.edit("t1", "hello");
      made.composer.edit("t1", "hello and more");
      await pressed(made, producer, "hello", "idle");
      assert.deepEqual(sendsOf(made.calls), [["send", "t1", "--", "hello"]]);
      assert.equal(made.composer.draft("t1"), " and more");
      assert.equal(made.composer.card("t1", "idle").enabled, true);
      await pressed(made, producer, " and more", "idle");
      assert.deepEqual(sendsOf(made.calls).slice(1), [["send", "t1", "--", " and more"]]);
      assert.equal(made.composer.draft("t1"), "");
    });

    it(`${producer} queues its text, or steers with it, when more was typed after it while the agent works, and keeps the rest`, async () => {
      const made = setup();
      made.chosen.mode = "queue";
      made.composer.edit("t1", "later and more");
      await pressed(made, producer, "later", "working");
      const steers = producer === "submitOther";
      assert.equal(made.composer.draft("t1"), " and more");
      assert.equal(made.composer.card("t1", "working").enabled, true);
      assert.deepEqual(queuedTexts(made.composer), steers ? [] : ["later"]);
      assert.deepEqual(sendsOf(made.calls), steers ? [["send", "t1", "--", "later"]] : []);
    });
  }

  it("a press of the Stop button stops nothing once a text was typed after it", async () => {
    const made = setup();
    made.composer.edit("t1", "typed after");
    await stopped(made, "", "working");
    assert.deepEqual(made.calls, []);
    assert.equal(made.composer.draft("t1"), "typed after");
    assert.equal(made.composer.card("t1", "working").enabled, true);
  });

  it("a press of the Stop button stops the turn while the draft is still empty", async () => {
    const made = setup();
    await stopped(made, "", "working");
    assert.deepEqual(made.calls, [["interrupt", "t1"]]);
  });

  it("a second press of the Stop button after the turn ended does nothing", async () => {
    const made = setup();
    await stopped(made, "", "working");
    await stopped(made, "", "idle");
    assert.deepEqual(made.calls, [["interrupt", "t1"]]);
  });

  it("a text that belongs to another pane's field sends nothing", async () => {
    const made = setup();
    made.composer.edit("t1", "mine");
    await pressed(made, "press", "theirs", "idle");
    await pressed(made, "submit", "theirs", "idle");
    await pressed(made, "submitOther", "theirs", "idle");
    assert.deepEqual(made.calls, []);
    assert.equal(made.composer.draft("t1"), "mine");
  });

  it("an empty text sends nothing while the draft holds some", async () => {
    const made = setup();
    made.composer.edit("t1", "typed after");
    await pressed(made, "press", "", "idle");
    await pressed(made, "press", "  \n ", "idle");
    assert.deepEqual(made.calls, []);
    assert.equal(made.composer.draft("t1"), "typed after");
  });

  it("the text typed while the send is on its way stays in the draft", async () => {
    const made = setup();
    const release = made.hold();
    made.composer.edit("t1", "hello");
    const sending = pressed(made, "press", "hello", "idle");
    made.composer.edit("t1", "hello and more");
    release();
    await sending;
    assert.deepEqual(sendsOf(made.calls), [["send", "t1", "--", "hello"]]);
    assert.equal(made.composer.draft("t1"), "hello and more");
  });

  it("a press with the text of a draft that was edited back sends it", async () => {
    const made = setup();
    made.composer.edit("t1", "hello");
    made.composer.edit("t1", "hello!");
    made.composer.edit("t1", "hello");
    await pressed(made, "press", "hello", "idle");
    assert.deepEqual(sendsOf(made.calls), [["send", "t1", "--", "hello"]]);
  });
});

describe("a press of the button the card no longer shows", () => {
  const working: { mode: SendMode; effect: "queue" | "send" }[] = [
    { mode: "steer", effect: "send" },
    { mode: "queue", effect: "queue" },
  ];
  for (const { mode, effect } of working) {
    it(`the second press of Send, carrying the emptied draft, ${effect === "queue" ? "queues" : "sends"} nothing more and stops nothing, the agent working on ${mode}`, async () => {
      const made = setup();
      made.chosen.mode = mode;
      made.composer.edit("t1", "later");
      await pressed(made, "press", "later", "working");
      await pressed(made, "press", "", "working");
      assert.deepEqual(queuedTexts(made.composer), effect === "queue" ? ["later"] : []);
      assert.deepEqual(sendsOf(made.calls), effect === "send" ? [["send", "t1", "--", "later"]] : []);
      assert.deepEqual(interruptsOf(made.calls), []);
    });

    it(`the second press of Send for attached files alone ${effect === "queue" ? "queues" : "sends"} nothing more and stops nothing, the agent working on ${mode}`, async () => {
      const made = setup();
      made.chosen.mode = mode;
      await made.composer.attach("t1", ["/f/a.txt"]);
      await pressed(made, "press", "", "working");
      await pressed(made, "press", "", "working");
      assert.deepEqual(sendsOf(made.calls), effect === "send" ? [["send", "t1", "--", "/f/a.txt"]] : []);
      assert.equal(queuedTexts(made.composer).length, effect === "queue" ? 1 : 0);
      assert.deepEqual(interruptsOf(made.calls), []);
    });
  }

  it("a press of Send whose card switched to Stop before it arrived does nothing, and the store announces the draft", async () => {
    const made = setup();
    const before = made.announced.count;
    await pressed(made, "press", "", "working");
    assert.deepEqual(made.calls, []);
    assert.equal(made.announced.count, before + 1);
  });

  it("a press of Stop whose card switched to Send before it arrived stops nothing", async () => {
    const made = setup();
    made.composer.edit("t1", "typed");
    await stopped(made, "typed", "working");
    assert.deepEqual(made.calls, []);
    assert.equal(made.composer.draft("t1"), "typed");
  });

  for (const producer of ["submit", "submitOther"] as const) {
    it(`${producer} carrying Stop does nothing`, async () => {
      const made = setup();
      made.composer.edit("t1", "hello");
      await made.composer[producer]("t1", "hello", "stop", "idle", BANG);
      assert.deepEqual(made.calls, []);
      assert.equal(made.composer.draft("t1"), "hello");
    });
  }
});

describe("Enter while the card shows Stop", () => {
  for (const producer of ["submit", "submitOther"] as const) {
    it(`${producer} carrying Stop stops nothing while the agent works and the draft is empty`, async () => {
      const made = setup();
      assert.equal(made.composer.card("t1", "working").button, "stop");
      const before = made.announced.count;
      await made.composer[producer]("t1", "", "stop", "working", BANG);
      assert.deepEqual(made.calls, []);
      assert.equal(made.announced.count, before + 1);
    });
  }
});

describe("the Stop button pressed more than once", () => {
  it("stops the turn once for one press", async () => {
    const made = setup();
    await stopped(made, "", "working");
    assert.deepEqual(interruptsOf(made.calls), [["interrupt", "t1"]]);
  });

  it("stops the turn once for two presses while the first stop is in flight", async () => {
    const made = setup();
    const release = made.hold();
    const first = stopped(made, "", "working");
    await stopped(made, "", "working");
    release();
    await first;
    assert.deepEqual(interruptsOf(made.calls), [["interrupt", "t1"]]);
  });

  it("stops the turn once for two presses when the first stop was answered and the agent still works", async () => {
    const made = setup();
    await stopped(made, "", "working");
    await stopped(made, "", "working");
    assert.deepEqual(interruptsOf(made.calls), [["interrupt", "t1"]]);
  });

  it("announces the store's change for the press it refuses", async () => {
    const made = setup();
    await stopped(made, "", "working");
    const before = made.announced.count;
    await stopped(made, "", "working");
    assert.equal(made.announced.count, before + 1);
  });

  it("stops the turn again once the agent was seen idle and works again", async () => {
    const made = setup();
    await stopped(made, "", "working");
    await made.composer.observe("t1", "working");
    await made.composer.observe("t1", "idle");
    await made.composer.observe("t1", "working");
    await stopped(made, "", "working");
    assert.deepEqual(interruptsOf(made.calls), [
      ["interrupt", "t1"],
      ["interrupt", "t1"],
    ]);
  });

  it("stops the turn again after a stop that failed", async () => {
    const made = setup();
    made.answers.next = async () => REFUSED;
    await stopped(made, "", "working");
    made.answers.next = async () => OK;
    await stopped(made, "", "working");
    assert.deepEqual(interruptsOf(made.calls), [
      ["interrupt", "t1"],
      ["interrupt", "t1"],
    ]);
  });

  it("asks for a look at the agents while a stop waits for the status to change, and no longer once it changed", async () => {
    const made = setup();
    assert.equal(made.composer.busy(), false);
    await stopped(made, "", "working");
    assert.equal(made.composer.busy(), true);
    await made.composer.observe("t1", "working");
    assert.equal(made.composer.busy(), true);
    await made.composer.observe("t1", "idle");
    assert.equal(made.composer.busy(), false);
  });

  it("stops the turn again for a terminal that closed and came back", async () => {
    const made = setup();
    await stopped(made, "", "working");
    made.composer.forgetClosed(new Set(["t2"]));
    assert.equal(made.composer.busy(), false);
    await stopped(made, "", "working");
    assert.deepEqual(interruptsOf(made.calls), [
      ["interrupt", "t1"],
      ["interrupt", "t1"],
    ]);
  });

  it("keeps the stop of one terminal from refusing the stop of another", async () => {
    const made = setup();
    await stopped(made, "", "working");
    await made.composer.press("t2", "", "stop", "working", BANG);
    assert.deepEqual(interruptsOf(made.calls), [
      ["interrupt", "t1"],
      ["interrupt", "t2"],
    ]);
  });
});

describe("a press the store refuses", () => {
  for (const producer of PRODUCERS) {
    it(`${producer} of a text that is not the draft announces the store's change`, async () => {
      const made = setup();
      made.composer.edit("t1", "mine");
      const before = made.announced.count;
      await pressed(made, producer, "theirs", "idle");
      assert.equal(made.announced.count, before + 1);
    });
  }
});

describe("a press that arrives after Edit put a queued message in the draft", () => {
  it("stops nothing and sends nothing, and a second Edit is refused", async () => {
    const made = setup();
    for (const text of ["one", "two"]) {
      made.composer.edit("t1", text);
      // oxlint-disable-next-line eslint/no-await-in-loop -- each message is queued before the next is typed
      await pressed(made, "submitOther", text, "working");
    }
    const [first, second] = made.composer.card("t1", "working").queued;
    assert.ok(first !== undefined && second !== undefined);
    // The Stop button is on the card while the draft is empty: this press was made then.
    made.composer.editQueued("t1", first.id);
    await stopped(made, "", "working");
    assert.deepEqual(made.calls, []);
    assert.equal(made.composer.draft("t1"), "one");
    made.composer.editQueued("t1", second.id);
    assert.equal(made.composer.card("t1", "working").notice, "Send or clear the draft before editing a queued message");
    assert.deepEqual(queuedTexts(made.composer), ["two"]);
    assert.equal(made.composer.draft("t1"), "one");
  });
});

describe("a press with files or a shell command", () => {
  it("sends the attached files alone for the empty text of a draft that holds none", async () => {
    const made = setup();
    await made.composer.attach("t1", ["/f/a.txt"]);
    await pressed(made, "press", "", "idle");
    await pressed(made, "press", "", "idle");
    assert.deepEqual(sendsOf(made.calls), [["send", "t1", "--", "/f/a.txt"]]);
    assert.deepEqual(made.composer.card("t1", "idle").chips, []);
  });

  it("sends the text of a draft that starts with the shell mark as a command of the agent's shell", async () => {
    const made = setup();
    made.composer.edit("t1", "!ls");
    await pressed(made, "press", "!ls", "idle", "$ ");
    assert.deepEqual(sendsOf(made.calls), [["send", "t1", "--", "$ ls"]]);
    assert.equal(made.composer.draft("t1"), "");
  });

  it("sends a shell command once for a press that arrives after the first was sent", async () => {
    const made = setup();
    made.composer.edit("t1", "!ls");
    await pressed(made, "submit", "!ls", "idle", "$ ");
    await pressed(made, "submit", "!ls", "idle", "$ ");
    assert.deepEqual(sendsOf(made.calls), [["send", "t1", "--", "$ ls"]]);
  });

  it("sends nothing for the text of a shell command when the draft is plain words", async () => {
    const made = setup();
    made.composer.edit("t1", "plain words");
    await pressed(made, "press", "!ls", "idle", "$ ");
    assert.deepEqual(made.calls, []);
    assert.equal(made.composer.draft("t1"), "plain words");
  });
});
