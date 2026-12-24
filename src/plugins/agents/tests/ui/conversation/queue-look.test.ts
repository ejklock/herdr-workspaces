// The look at the agents' queues that each copy of the chat view runs, driven through the mounted view: when it is
// started and cancelled, and what a queued message does meanwhile.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { LOOK_MS } from "#chat-view/looks.ts";
import { drawn, drawnUntil, listTerminals, looks, resetBench, start, TERMINAL, waitUntil } from "./bench-mounted.ts";
import { begin, enterWithModifier, openChat, sends, type, works, type Chat } from "./card-driver.ts";

afterEach(resetBench);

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

  it("sends nothing once the chat pane's copy that looked is closed", async () => {
    const { terminal } = await queuedThenClosed();
    const chat = begin(terminal);
    chat.view.close(chat.cx);
    listTerminals([terminal], "idle");
    await wait(SEVERAL_LOOKS_MS);
    assert.deepEqual(sends(), []);
  });

  it("is on a timer of its own for the hidden copy alone, started as it starts and cancelled as it closes", () => {
    const { view, cx } = start({ role: "host" });
    assert.deepEqual(cancelsOfEach(), [0]);

    view.close(cx);
    assert.deepEqual(cancelsOfEach(), [1]);
  });

  it("wakes the app no more for a chat pane's copy, whose program looks at each of its ticks", () => {
    start({ terminal: TERMINAL });
    assert.deepEqual(cancelsOfEach(), []);
  });
});
