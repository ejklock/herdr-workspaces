// The look at the agents' queues that each copy of the chat view runs, driven through the mounted view: when it is
// started and cancelled, and what a queued message does meanwhile.
import { afterEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { LOOK_MS } from "#chat-view/looks.ts";
import {
  drawn,
  drawnUntil,
  links,
  listTerminals,
  looks,
  resetBench,
  start,
  TERMINAL,
  waitUntil,
} from "./bench-mounted.ts";
import { begin, enterWithModifier, openChat, sends, type, works, type Chat } from "./card-driver.ts";

const { ScrollHandle } = await import("./bench-base.ts");

afterEach(() => {
  mock.restoreAll();
  resetBench();
});

/** The props of the two copies of the chat view: a chat pane's, and the hidden one's of the layout. */
const COPIES = [
  { copy: "a chat pane's copy", props: { terminal: TERMINAL } },
  { copy: "the hidden copy", props: { role: "host" } },
];

/** Long enough for a look that still runs to tick several times. */
const SEVERAL_LOOKS_MS = 5 * LOOK_MS;

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** How many times each look the views started was cancelled. */
const cancelsOfEach = (): number[] => looks.map((look) => look.cancels.length);

/** A message queued behind a working agent's turn, from a chat pane closed since. */
async function queuedThenClosed(): Promise<Chat> {
  const chat = await openChat("working");
  type(chat, "later");
  enterWithModifier(chat);
  await drawnUntil(chat.view, chat.cx, () => works(drawn(chat.view, chat.cx), "Send now"));
  chat.view.close(chat.cx);
  return chat;
}

describe("the look at the agents' queues", () => {
  it("sends a queued message from a chat pane's copy that was never drawn", async () => {
    const { terminal } = await queuedThenClosed();
    begin(terminal);
    listTerminals([terminal], "idle");
    await waitUntil(() => sends().length > 0, 2000);
    assert.deepEqual(sends(), [["send", terminal, "--", "later"]]);
  });

  it("sends nothing once every copy is closed, and the message still waits for the next one", async () => {
    const { terminal } = await queuedThenClosed();
    const hidden = start({ role: "host" });
    hidden.view.close(hidden.cx);
    listTerminals([terminal], "idle");
    await wait(SEVERAL_LOOKS_MS);
    assert.deepEqual(sends(), []);

    start({ role: "host" });
    await waitUntil(() => sends().length > 0, 2000);
    assert.deepEqual(sends(), [["send", terminal, "--", "later"]]);
  });

  for (const { copy, props } of COPIES) {
    it(`is one for ${copy}, started as it starts and cancelled as it closes`, () => {
      const { view, cx } = start(props);
      assert.deepEqual(cancelsOfEach(), [0]);

      view.close(cx);
      assert.deepEqual(cancelsOfEach(), [1]);
    });
  }

  it("is cancelled after the program of a chat pane's copy stopped listening and before its screen is released", () => {
    const { view, cx } = start({ terminal: TERMINAL });
    view.close(cx);
    assert.deepEqual(looks[0]?.cancels[0], ["source stopped"]);
  });

  it("is cancelled also when releasing the screen of a chat pane's copy throws", () => {
    const { view, cx } = start({ terminal: TERMINAL });
    const [link] = links;
    assert.ok(link !== undefined);
    mock.method(link.session, "hide", () => {
      throw new Error("the screen could not be released");
    });
    assert.throws(() => view.close(cx), /could not be released/);
    assert.deepEqual(cancelsOfEach(), [1]);
  });

  it("is not started by a chat pane's copy that fails while building its screen", () => {
    mock.method(ScrollHandle, "new", () => {
      throw new Error("no scroll handle");
    });
    assert.throws(() => start({ terminal: TERMINAL }), /no scroll handle/);
    assert.deepEqual(cancelsOfEach(), []);
  });
});
