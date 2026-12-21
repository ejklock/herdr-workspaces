// What a send carries: the text the caller names at the press, which the store sends whatever the draft became by the time
// the send ran, so that what was typed after the press stays in the draft. `hc` is the one fake: the program outside the process.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Composer, type HcAnswer } from "../../src/chat-view/composer.ts";

const OK: HcAnswer = { code: 0, stdout: "", stderr: "" };
const BANG = "!";

/** A composer whose `hc` records its calls and answers at once, or when the test lets it go. */
function setup(hold = false) {
  const calls: string[][] = [];
  let release: (answer: HcAnswer) => void = () => undefined;
  const waiting = new Promise<HcAnswer>((resolve) => {
    release = resolve;
  });
  const composer = new Composer({
    promptReader: () => undefined,
    now: () => 1000,
    pickFiles: async () => null,
    hc: async (args) => {
      calls.push(args);
      return hold ? waiting : OK;
    },
    sizeOf: async () => 1000,
    isLocal: () => true,
    after: () => undefined,
    changed: () => undefined,
  });
  return { composer, calls, release: () => release(OK) };
}

const sendsOf = (calls: string[][]): string[][] => calls.filter((call) => call[0] === "send");

describe("a press that names its text", () => {
  it("sends that text and leaves what was typed since in the draft", async () => {
    const { composer, calls } = setup();
    composer.edit("t1", "hello and more");
    await composer.press("t1", "hello", "idle", BANG);
    assert.deepEqual(sendsOf(calls), [["send", "t1", "--", "hello"]]);
    assert.equal(composer.draft("t1"), "hello and more");
  });

  it("clears the draft when nothing was typed since", async () => {
    const { composer } = setup();
    composer.edit("t1", "hello");
    await composer.press("t1", "hello", "idle", BANG);
    assert.equal(composer.draft("t1"), "");
  });

  it("keeps what is typed while the send is on its way", async () => {
    const { composer, calls, release } = setup(true);
    composer.edit("t1", "hello");
    const sending = composer.press("t1", "hello", "idle", BANG);
    composer.edit("t1", "hello and more");
    release();
    await sending;
    assert.deepEqual(sendsOf(calls), [["send", "t1", "--", "hello"]]);
    assert.equal(composer.draft("t1"), "hello and more");
  });

  it("refuses an empty text although the draft holds some", async () => {
    const { composer, calls } = setup();
    composer.edit("t1", "typed after");
    await composer.press("t1", "", "idle", BANG);
    await composer.press("t1", "  \n ", "idle", BANG);
    assert.deepEqual(calls, []);
    assert.equal(composer.draft("t1"), "typed after");
  });

  it("sends a text with a shell mark as a command of the agent's shell, whatever the draft is", async () => {
    const { composer, calls } = setup();
    composer.edit("t1", "plain words");
    await composer.press("t1", "!ls", "idle", "$ ");
    assert.deepEqual(sendsOf(calls), [["send", "t1", "--", "$ ls"]]);
    assert.equal(composer.draft("t1"), "plain words");
  });

  it("stops the turn for Stop when the text is empty, whatever the draft holds", async () => {
    const { composer, calls } = setup();
    composer.edit("t1", "typed after");
    await composer.press("t1", "", "working", BANG);
    assert.deepEqual(calls, [["interrupt", "t1"]]);
    assert.equal(composer.draft("t1"), "typed after");
  });
});

describe("Enter that names its text", () => {
  it("sends that text and leaves what was typed since in the draft", async () => {
    const { composer, calls } = setup();
    composer.edit("t1", "hello and more");
    await composer.submit("t1", "hello", "idle", BANG);
    assert.deepEqual(sendsOf(calls), [["send", "t1", "--", "hello"]]);
    assert.equal(composer.draft("t1"), "hello and more");
  });

  it("never stops the agent: an empty text while it works runs nothing, whatever the draft holds", async () => {
    const { composer, calls } = setup();
    composer.edit("t1", "typed after");
    await composer.submit("t1", "", "working", BANG);
    assert.deepEqual(calls, []);
  });
});

describe("the other Enter that names its text", () => {
  it("queues that text while the agent works, and leaves what was typed since in the draft", async () => {
    const { composer, calls } = setup();
    composer.edit("t1", "later and more");
    await composer.submitOther("t1", "later", "working", BANG);
    assert.deepEqual(
      composer.card("t1", "working").queued.map((row) => row.text),
      ["later"],
    );
    assert.equal(composer.draft("t1"), "later and more");
    assert.deepEqual(calls, []);
  });

  it("sends that text at once while the agent is idle", async () => {
    const { composer, calls } = setup();
    composer.edit("t1", "hello and more");
    await composer.submitOther("t1", "hello", "idle", BANG);
    assert.deepEqual(sendsOf(calls), [["send", "t1", "--", "hello"]]);
    assert.equal(composer.draft("t1"), "hello and more");
  });
});

describe("a queued message", () => {
  it("is queued with the text of the press, and the draft is cleared only when it is that text", async () => {
    const { composer } = setup();
    composer.edit("t1", "later");
    composer.setMode("t1", "queue");
    await composer.press("t1", "later", "working", BANG);
    assert.equal(composer.draft("t1"), "");
    composer.edit("t1", "second and more");
    await composer.press("t1", "second", "working", BANG);
    assert.deepEqual(
      composer.card("t1", "working").queued.map((row) => row.text),
      ["later", "second"],
    );
    assert.equal(composer.draft("t1"), "second and more");
  });
});
