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
function outside(prompt?: PromptReading, local = true) {
  const calls: string[][] = [];
  const waiting: ((answer: Answer) => void)[] = [];
  const discarded: string[] = [];
  const deps: Omit<ComposerDeps, "changed"> = {
    promptReader: () => (prompt === undefined ? undefined : () => prompt),
    now: () => 1000,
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
  return { calls, deps, answers, discarded };
}

/** A composer of its own over the fake, with what the card and the conversation showed at each change it announced. */
function card(prompt?: PromptReading, local = true) {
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
