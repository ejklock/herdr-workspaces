// What the card holds from the press of a send to its end: the text and the files leave it at the press, before anything
// is asked of `hc`, and come back when the message did not go out. `hc` is the one fake: the program outside the process.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { PromptReading } from "@herdr-ade/agent-port";
import type { Shown } from "#chat-view/pending.ts";
import { Composer, SharedComposer, type ComposerDeps, type HcAnswer } from "#ui/composer/store.ts";

const OK: HcAnswer = { code: 0, stdout: "", stderr: "" };
const REFUSED: HcAnswer = { code: 1, stdout: "", stderr: "the terminal refused it" };
const BANG = "!";
const SHOWN: Shown = { session: "s1", turns: [] };
const DRAFT: PromptReading = { kind: "draft", text: "typed there", appendable: true, mayBeSuggestion: false, box: "b" };

type Answer = HcAnswer | Error;

/** What the fake `hc` was asked, and what lets each of its answers go. */
function outside(prompt?: PromptReading | (() => PromptReading), local = true) {
  const clock = { now: 1000 };
  const calls: string[][] = [];
  const waiting: ((answer: Answer) => void)[] = [];
  const discarded: string[] = [];
  const deps: Omit<ComposerDeps, "changed"> = {
    sendMode: () => "steer",
    promptReader: () => (prompt === undefined ? undefined : typeof prompt === "function" ? prompt : () => prompt),
    now: () => clock.now,
    pickFiles: async () => null,
    hc: (args) => {
      calls.push(args);
      return new Promise((resolve, reject) => {
        waiting.push((answer) => (answer instanceof Error ? reject(answer) : resolve(answer)));
      });
    },
    sizeOf: async () => 1000,
    isLocal: () => local,
    after: () => undefined,
    clipboard: {
      read: async () => ({ kind: "image", path: "/tmp/pasted.png" }),
      discard: async (path) => void discarded.push(path),
    },
  };
  const others = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
  /** Lets the oldest `hc` still waiting answer, and what follows from it run. */
  const answers = async (answer: Answer): Promise<void> => {
    await others();
    const next = waiting.shift();
    assert.ok(next !== undefined, "no hc waits for an answer");
    next(answer);
    await others();
  };
  return { calls, deps, answers, discarded, clock };
}

/** A composer of its own over the fake, with what the card and the conversation showed at each change it announced. */
function card(prompt?: PromptReading | (() => PromptReading), local = true) {
  const fake = outside(prompt, local);
  const seen: { draft: string; chips: number; pending: string[]; asked: number }[] = [];
  const composer: Composer = new Composer({
    ...fake.deps,
    changed: () =>
      void seen.push({
        draft: composer.draft("t1"),
        chips: composer.card("t1", "idle").chips.length,
        pending: composer.pendingRows("t1", SHOWN).map((message) => message.text),
        asked: fake.calls.length,
      }),
  });
  const press = (text: string): Promise<void> => composer.submit("t1", text, "send", "idle", BANG, SHOWN);
  const pending = (): string[] => composer.pendingRows("t1", SHOWN).map((message) => message.text);
  const files = (): string[] => composer.card("t1", "idle").chips.map((chip) => chip.path);
  return { ...fake, composer, seen, press, pending, files };
}

describe("the card at the press of a send", () => {
  it("is empty, and the message pending, at the first change announced, before `hc` was asked anything", async () => {
    const { composer, seen, press, answers, calls } = card({ kind: "empty", box: "" });
    await composer.attach("t1", ["/a/one.txt"]);
    composer.edit("t1", "hello");
    seen.length = 0;
    const sent = press("hello");
    assert.deepEqual(seen[0], { draft: "", chips: 0, pending: ["hello"], asked: 0 });
    assert.equal(composer.card("t1", "idle").enabled, false);
    await answers(OK);
    await answers(OK);
    await sent;
    assert.deepEqual(calls.at(-1), ["send", "t1", "--", "hello\n\n/a/one.txt"]);
    assert.equal(composer.draft("t1"), "");
  });

  it("shows no Stop that works while the send is in flight and the agent works", async () => {
    const { composer, answers } = card();
    composer.edit("t1", "hello");
    const sent = composer.submit("t1", "hello", "send", "working", BANG, SHOWN);
    assert.equal(composer.card("t1", "working").enabled, false);
    await answers(OK);
    await sent;
    assert.equal(composer.card("t1", "working").enabled, true);
  });

  it("takes shell mode with the command", async () => {
    const { composer, press, answers, calls, pending } = card();
    composer.edit("t1", "!ls");
    const sent = press("!ls");
    assert.equal(composer.draft("t1"), "");
    assert.equal(composer.card("t1", "idle").shell, false);
    assert.deepEqual(pending(), []);
    await answers(OK);
    await sent;
    assert.deepEqual(calls, [["send", "t1", "--", "!ls"]]);
  });

  it("sends nothing for a second Enter of the same text while the first is in flight, nor after it", async () => {
    const { composer, press, answers, calls } = card();
    composer.edit("t1", "hello");
    const sent = press("hello");
    await press("hello");
    await answers(OK);
    await sent;
    await press("hello");
    assert.deepEqual(calls, [["send", "t1", "--", "hello"]]);
  });

  it("keeps what is typed during a send that works, and sends it at the next press", async () => {
    const { composer, press, answers, calls } = card();
    composer.edit("t1", "hello");
    const sent = press("hello");
    composer.edit("t1", "and more");
    await answers(OK);
    await sent;
    assert.equal(composer.draft("t1"), "and more");
    const next = press("and more");
    await answers(OK);
    await next;
    assert.deepEqual(calls.at(-1), ["send", "t1", "--", "and more"]);
  });
});

describe("what is typed after Enter, before the press reaches the store", () => {
  it("stays in the card, and the text of the press goes out", async () => {
    const { composer, press, answers, calls, pending } = card();
    composer.edit("t1", "onetw");
    const sent = press("one");
    assert.equal(composer.draft("t1"), "tw");
    assert.deepEqual(pending(), ["one"]);
    await answers(OK);
    await sent;
    assert.deepEqual(calls, [["send", "t1", "--", "one"]]);
    assert.equal(composer.draft("t1"), "tw");
  });

  it("stays in the card when the press queues, and a shell command typed next is one", async () => {
    const { composer, calls } = card();
    composer.edit("t1", "one!ls");
    await composer.submitOther("t1", "one", "send", "working", BANG, SHOWN);
    assert.deepEqual(
      composer.card("t1", "working").queued.map(({ text }) => text),
      ["one"],
    );
    assert.equal(composer.draft("t1"), "!ls");
    assert.equal(composer.card("t1", "working").shell, true);
    assert.deepEqual(calls, []);
  });

  it("goes after the text of the press when that did not go out", async () => {
    const { composer, press, answers } = card();
    composer.edit("t1", "onetw");
    const sent = press("one");
    await answers(REFUSED);
    await sent;
    assert.equal(composer.draft("t1"), "one\ntw");
  });

  it("sends nothing for a press of blank text, or of a text the draft does not start with", async () => {
    const { composer, press, calls } = card();
    composer.edit("t1", "one two");
    for (const text of ["", " ", "two", "one two three"]) await press(text);
    assert.deepEqual(calls, []);
    assert.equal(composer.draft("t1"), "one two");
  });
});

describe("another message pressed while a send is in flight", () => {
  const rows = (composer: Composer) => composer.card("t1", "idle").queued.map(({ text, state }) => [text, state]);

  it("leaves the card at the press, is listed as next, and goes out as soon as the first landed", async () => {
    const { composer, press, answers, calls } = card();
    composer.edit("t1", "one");
    const first = press("one");
    composer.edit("t1", "two");
    assert.equal(composer.card("t1", "idle").enabled, true);
    await press("two");
    assert.equal(composer.draft("t1"), "");
    assert.deepEqual(rows(composer), [["two", "next"]]);
    await answers(OK);
    assert.deepEqual(rows(composer), [["two", "sending"]]);
    await answers(OK);
    await first;
    assert.deepEqual(
      calls.map((call) => call.at(-1)),
      ["one", "two"],
    );
    assert.deepEqual(rows(composer), []);
  });

  it("goes out in the order pressed, with its files, and one removed meanwhile is left out", async () => {
    const { composer, press, answers, calls } = card();
    composer.edit("t1", "one");
    const first = press("one");
    composer.edit("t1", "two");
    await press("two");
    composer.edit("t1", "three");
    await composer.attach("t1", ["/a/one.txt"]);
    await press("three");
    const [two] = composer.card("t1", "idle").queued;
    assert.ok(two !== undefined);
    composer.removeQueued("t1", two.id);
    await answers(OK);
    await answers(OK);
    await first;
    assert.deepEqual(
      calls.map((call) => call.at(-1)),
      ["one", "three\n\n/a/one.txt"],
    );
  });

  it("goes out while the agent works, when the person chose Steer", async () => {
    const { composer, answers, calls } = card();
    composer.edit("t1", "one");
    const first = composer.submit("t1", "one", "send", "working", BANG, SHOWN);
    composer.edit("t1", "two");
    await composer.submit("t1", "two", "send", "working", BANG, SHOWN);
    await answers(OK);
    await answers(OK);
    await first;
    assert.equal(calls.length, 2);
  });

  it("waits for the turn to end when the press asks to queue", async () => {
    const { composer, answers, calls } = card();
    composer.edit("t1", "one");
    const first = composer.submit("t1", "one", "send", "working", BANG, SHOWN);
    composer.edit("t1", "two");
    await composer.submitOther("t1", "two", "send", "working", BANG, SHOWN);
    await answers(OK);
    await first;
    assert.equal(calls.length, 1);
    assert.deepEqual(rows(composer), [["two", "waiting"]]);
  });

  it("comes back to the card after the first one when that did not go out", async () => {
    const { composer, press, answers, calls, files } = card();
    composer.edit("t1", "one");
    const first = press("one");
    composer.edit("t1", "two");
    await composer.attach("t1", ["/a/two.txt"]);
    await press("two");
    composer.edit("t1", "three");
    await press("three");
    composer.edit("t1", "typing");
    await answers(REFUSED);
    await first;
    assert.equal(composer.draft("t1"), "one\ntwo\nthree\ntyping");
    assert.deepEqual(files(), ["/a/two.txt"]);
    assert.deepEqual(rows(composer), []);
    assert.equal(calls.length, 1);
  });

  it("follows a queued message that is being sent, and stays behind it when that did not go out", async () => {
    for (const [answer, sent] of [
      [OK, 2],
      [REFUSED, 1],
    ] as const) {
      const { composer, press, answers, calls } = card();
      composer.edit("t1", "queued");
      await composer.submitOther("t1", "queued", "send", "working", BANG, SHOWN);
      const looked = composer.observe("t1", "idle", SHOWN);
      composer.edit("t1", "two");
      await press("two");
      await answers(answer);
      if (sent === 2) await answers(OK);
      await looked;
      assert.equal(calls.length, sent);
      assert.deepEqual(
        rows(composer).map(([text]) => text),
        sent === 2 ? [] : ["queued", "two"],
      );
    }
  });

  it("is refused in shell mode, while the agent waits for the person, and while a paste or a stop is in flight", async () => {
    const shell = card();
    shell.composer.edit("t1", "one");
    const first = shell.press("one");
    shell.composer.edit("t1", "!ls");
    await shell.press("!ls");
    assert.equal(shell.composer.draft("t1"), "!ls");
    shell.composer.edit("t1", "two");
    await shell.composer.submit("t1", "two", "send", "blocked", BANG, SHOWN);
    assert.equal(shell.composer.draft("t1"), "two");
    await shell.answers(OK);
    await first;

    const pasting = card();
    pasting.composer.edit("t1", "look");
    const pasted = pasting.composer.pasteWithoutText("t1");
    await pasting.press("look");
    assert.equal(pasting.composer.draft("t1"), "look");
    await pasting.answers(OK);
    await pasted;

    const stopping = card();
    stopping.composer.edit("t1", "go on");
    const stopped = stopping.composer.interrupt("t1", "working");
    await stopping.composer.submit("t1", "go on", "send", "working", BANG, SHOWN);
    assert.equal(stopping.composer.draft("t1"), "go on");
    await stopping.answers(OK);
    await stopped;
  });
});

describe("a message that follows a send, when something goes wrong", () => {
  const rows = (composer: Composer) => composer.card("t1", "idle").queued.map(({ text, state }) => [text, state]);
  const sends = (calls: readonly string[][]) => calls.filter(([verb]) => verb === "send").map((call) => call.at(-1));

  /** A card with the messages pressed one after the other, the first one's send in flight. */
  function pressed(texts: readonly string[], status: "idle" | "working", prompt?: () => PromptReading) {
    const made = card(prompt);
    const presses = texts.map((text) => {
      made.composer.edit("t1", text);
      return made.composer.submit("t1", text, "send", status, BANG, SHOWN);
    });
    return { ...made, ended: Promise.all(presses) };
  }

  it("is not sent again by itself at a look at the idle agent once its own send was refused", async () => {
    const { composer, answers, calls, ended } = pressed(["one", "two", "three"], "idle");
    await answers(OK);
    await answers(REFUSED);
    await ended;
    await composer.observe("t1", "idle", SHOWN);
    assert.deepEqual(sends(calls), ["one", "two"]);
    assert.deepEqual(rows(composer), [
      ["two", "waiting"],
      ["three", "waiting"],
    ]);
    assert.equal(composer.card("t1", "idle").error, "the terminal refused it");
  });

  it("goes out at the end of the turn when the agent asked something meanwhile", async () => {
    const { composer, answers, calls, ended } = pressed(["one", "two"], "working");
    await answers(OK);
    await composer.observe("t1", "blocked", SHOWN);
    await answers(REFUSED);
    await ended;
    await composer.observe("t1", "blocked", SHOWN);
    assert.deepEqual(rows(composer), [["two", "waiting"]]);
    await composer.observe("t1", "working", SHOWN);
    const looked = composer.observe("t1", "idle", SHOWN);
    await answers(OK);
    await looked;
    assert.deepEqual(sends(calls), ["one", "two", "two"]);
    assert.deepEqual(rows(composer), []);
  });

  it("waits, with the one behind it, for a prompt that got text meanwhile, and both go in order", async () => {
    let prompt: PromptReading = { kind: "empty", box: "" };
    const { composer, answers, calls, clock, ended } = pressed(["one", "two", "three"], "idle", () => prompt);
    await answers(OK);
    await answers(OK);
    prompt = DRAFT;
    await answers(OK);
    await ended;
    assert.deepEqual(sends(calls), ["one"]);
    assert.deepEqual(rows(composer), [
      ["two", "waiting"],
      ["three", "waiting"],
    ]);
    prompt = { kind: "empty", box: "" };
    clock.now += 1100;
    const again = composer.observe("t1", "idle", SHOWN);
    for (let answer = 0; answer < 3; answer += 1) await answers(OK);
    await again;
    assert.deepEqual(sends(calls), ["one", "two"]);
    await composer.observe("t1", "working", SHOWN);
    const last = composer.observe("t1", "idle", SHOWN);
    await answers(OK);
    await answers(OK);
    await last;
    assert.deepEqual(sends(calls), ["one", "two", "three"]);
  });

  it("holds the one behind it while it may have landed, and lets it go once it is removed", async () => {
    for (const answered of [true, false]) {
      const { composer, answers, calls, clock, ended } = pressed(["one", "two", "three"], "idle");
      await answers(OK);
      clock.now += 16_000;
      if (answered) await answers(REFUSED);
      assert.deepEqual(rows(composer).at(0), ["two", "unknown"]);
      await composer.observe("t1", "idle", SHOWN);
      assert.deepEqual(sends(calls), ["one", "two"]);
      const [two] = composer.card("t1", "idle").queued;
      assert.ok(two !== undefined);
      composer.removeQueued("t1", two.id);
      if (!answered) await answers(REFUSED);
      await ended;
      const looked = composer.observe("t1", "idle", SHOWN);
      await answers(OK);
      await looked;
      assert.deepEqual(sends(calls), ["one", "two", "three"]);
      assert.deepEqual(rows(composer), []);
    }
  });

  it("goes with its terminal when that closed", async () => {
    const { composer, answers, calls, ended } = pressed(["one", "two"], "idle");
    composer.forgetClosed(new Set(["t2"]));
    await answers(OK);
    await ended;
    assert.deepEqual(sends(calls), ["one"]);
    assert.equal(composer.draft("t1"), "");
    assert.equal(composer.busy(), false);
  });
});

describe("a shell command and what is typed around it", () => {
  it("sends nothing for a lone mark whose command is still being typed", async () => {
    for (const status of ["idle", "working"] as const) {
      const { composer, calls } = card();
      composer.edit("t1", "!ls");
      await composer.submit("t1", "!", "send", status, BANG, SHOWN);
      assert.deepEqual(calls, []);
      assert.equal(composer.draft("t1"), "!ls");
    }
  });

  it("comes back after the message pressed or typed during it, which never becomes part of a command", async () => {
    for (const again of [true, false]) {
      const { composer, press, answers } = card();
      composer.edit("t1", "!ls");
      const command = press("!ls");
      composer.edit("t1", "delete the old notes");
      if (again) await press("delete the old notes");
      await answers(REFUSED);
      await command;
      assert.equal(composer.draft("t1"), "delete the old notes\n!ls");
      assert.equal(composer.card("t1", "idle").shell, false);
    }
  });
});

describe("a paste with no text while a send is in flight", () => {
  it("attaches the picture of this computer's clipboard for a terminal of another machine, and Enter waits for it", async () => {
    const { composer, press, answers, calls, files } = card(undefined, false);
    composer.edit("t1", "one");
    const first = press("one");
    composer.edit("t1", "look at this");
    const pasted = composer.pasteWithoutText("t1");
    await press("look at this");
    assert.equal(composer.draft("t1"), "look at this");
    await pasted;
    assert.deepEqual(files(), ["/tmp/pasted.png"]);
    await press("look at this");
    assert.deepEqual(files(), []);
    await answers(OK);
    await answers({ ...OK, stdout: JSON.stringify({ path: "/far/pasted.png" }) });
    await answers(OK);
    await first;
    assert.deepEqual(calls, [
      ["send", "t1", "--", "one"],
      ["put", "--json", "t1", "/tmp/pasted.png"],
      ["send", "t1", "--", "look at this\n\n/far/pasted.png"],
    ]);
  });

  it("says to paste again for a terminal of this computer, whose send the key would cut into", async () => {
    const { composer, press, answers, calls } = card();
    composer.edit("t1", "one");
    const first = press("one");
    await composer.pasteWithoutText("t1");
    assert.match(composer.card("t1", "idle").notice ?? "", /paste again/);
    await answers(OK);
    await first;
    assert.deepEqual(calls, [["send", "t1", "--", "one"]]);
  });
});

describe("a send that did not go out", () => {
  const endings: {
    title: string;
    prompt?: PromptReading;
    local?: boolean;
    answer: Answer;
    error: string | undefined;
  }[] = [
    { title: "held by a draft in the prompt", prompt: DRAFT, answer: OK, error: undefined },
    { title: "refused by hc send", answer: REFUSED, error: "the terminal refused it" },
    { title: "whose hc threw", answer: new Error("no hc"), error: "no hc" },
    {
      title: "whose file could not be copied",
      local: false,
      answer: REFUSED,
      error: "one.txt could not be copied to the terminal's machine: the terminal refused it",
    },
  ];
  for (const { title, prompt, local, answer, error } of endings) {
    it(`${title} gives the text and the files back, and takes the pending message away`, async () => {
      const { composer, press, answers, pending, files } = card(prompt, local);
      await composer.attach("t1", ["/a/one.txt"]);
      composer.edit("t1", "hello");
      const sent = press("hello");
      assert.equal(composer.draft("t1"), "");
      await answers(answer);
      await sent;
      assert.equal(composer.draft("t1"), "hello");
      assert.deepEqual(files(), ["/a/one.txt"]);
      assert.deepEqual(pending(), []);
      assert.equal(composer.card("t1", "idle").error, error);
      assert.equal(composer.card("t1", "idle").held !== undefined, prompt !== undefined);
    });

    it(`${title} puts what was typed and attached meanwhile after what comes back`, async () => {
      const { composer, press, answers, files } = card(prompt, local);
      await composer.attach("t1", ["/a/one.txt"]);
      composer.edit("t1", "hello");
      const sent = press("hello");
      composer.edit("t1", "and more");
      await composer.attach("t1", ["/a/two.txt", "/a/one.txt"]);
      await answers(answer);
      await sent;
      assert.equal(composer.draft("t1"), "hello\nand more");
      assert.deepEqual(files(), ["/a/one.txt", "/a/two.txt"]);
    });
  }

  it("of files alone puts what was typed since back with no empty line before it", async () => {
    const { composer, press, answers, files } = card();
    await composer.attach("t1", ["/a/one.txt"]);
    const sent = press("");
    composer.edit("t1", "more");
    await answers(REFUSED);
    await sent;
    assert.equal(composer.draft("t1"), "more");
    assert.deepEqual(files(), ["/a/one.txt"]);
  });

  it("goes out once when it is pressed again", async () => {
    const { composer, press, answers, calls } = card();
    composer.edit("t1", "hello");
    const refused = press("hello");
    await answers(REFUSED);
    await refused;
    const again = press("hello");
    await answers(OK);
    await again;
    assert.equal(calls.length, 2);
    assert.equal(composer.draft("t1"), "");
  });

  it("gives a shell command back in shell mode", async () => {
    const { composer, press, answers } = card();
    composer.edit("t1", "!ls");
    const sent = press("!ls");
    await answers(REFUSED);
    await sent;
    assert.equal(composer.draft("t1"), "!ls");
    assert.equal(composer.card("t1", "idle").shell, true);
  });

  it("gives the text back when a view throws at the change of the press", async () => {
    const { deps } = outside();
    let throws = false;
    const composer = new Composer({
      ...deps,
      changed: () => {
        if (!throws) return;
        throws = false;
        throw new Error("a view that is gone");
      },
    });
    composer.edit("t1", "hello");
    throws = true;
    await composer.submit("t1", "hello", "send", "idle", BANG, SHOWN);
    assert.equal(composer.draft("t1"), "hello");
    assert.deepEqual(composer.pendingRows("t1", SHOWN), []);
  });

  it("removes a pasted picture whose terminal closed meanwhile, and keeps no draft for it", async () => {
    const { composer, press, answers, discarded } = card(undefined, false);
    await composer.pasteWithoutText("t1");
    composer.edit("t1", "look");
    const sent = press("look");
    composer.forgetClosed(new Set(["t2"]));
    await answers(REFUSED);
    await sent;
    assert.deepEqual(discarded, ["/tmp/pasted.png"]);
    assert.equal(composer.draft("t1"), "");
  });
});

describe("Send anyway", () => {
  it("empties the card at the press and sends the held message", async () => {
    const { composer, press, answers, calls } = card(DRAFT);
    composer.edit("t1", "hello");
    const held = press("hello");
    await answers(OK);
    await held;
    const sent = composer.sendAnyway("t1", "hello", "send", "idle", BANG, SHOWN);
    assert.equal(composer.draft("t1"), "");
    assert.equal(composer.card("t1", "idle").held, undefined);
    assert.deepEqual(calls.at(-1), ["read", "t1"]);
    await answers(REFUSED);
    await answers(OK);
    await sent;
    assert.deepEqual(calls.at(-1), ["send", "t1", "--", "hello"]);
  });
});

describe("two panes on one terminal", () => {
  it("both see the card empty at the press and the text back when the send failed", async () => {
    const { deps, answers, calls } = outside();
    const store = new SharedComposer(deps);
    const drafts: [string[], string[]] = [[], []];
    for (const seen of drafts)
      store.open({
        terminal: () => "t1",
        shown: () => SHOWN,
        changed: () => void seen.push(store.composer.draft("t1")),
      });
    store.composer.edit("t1", "hello");
    const first = store.composer.submit("t1", "hello", "send", "idle", BANG, SHOWN);
    assert.deepEqual(drafts, [[""], [""]]);
    await store.composer.submit("t1", "hello", "send", "idle", BANG, SHOWN);
    await answers(REFUSED);
    await first;
    assert.equal(calls.length, 1);
    assert.deepEqual(
      drafts.map((seen) => seen.at(-1)),
      ["hello", "hello"],
    );
  });
});
