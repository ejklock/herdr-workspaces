// A field made again for another placeholder, which is given the keyboard before a draw attaches it. Herdr may paint a
// frame of the window in between, with the chat as last drawn, and then takes the keyboard from the field with no word.
// The draw that attaches the field gives it the keyboard again. Through the mounted chat view, with the focus events a
// draw late, as they are for what is not drawn yet.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { drawnUntil, fields, holderOf, keyboard, listTerminals, resetBench } from "./bench-mounted.ts";
import { fieldOf, listKey, openChat, quiet, type Chat } from "./card-driver.ts";
import { keyboardOnView, withSubAgentOpen } from "./sub-agent-driver.ts";

const { loseUntold, takeKeyboard } = await import("./bench-events.ts");

afterEach(resetBench);

const fieldHasKeyboard = (chat: Chat): boolean => keyboard.holder === holderOf(fieldOf(chat));

/** Runs `then` right after the chat makes its field again for the agent's next status, before the draw that shows the new one. */
async function atRemake(chat: Chat, then: () => void, status = "working"): Promise<void> {
  const before = fields.length;
  const { notify } = chat.cx;
  chat.cx.notify = () => {
    if (fields.length > before) {
      chat.cx.notify = notify;
      then();
    }
    notify();
  };
  listTerminals([chat.terminal], status);
  await drawnUntil(chat.view, chat.cx, () => fields.length > before);
  await quiet(chat);
  assert.equal(chat.cx.notify, notify, "the field was not made again");
}

/** A chat at rest whose field has the keyboard, with each focus event a draw late from then on. */
async function typing(): Promise<Chat> {
  const chat = await openChat();
  await quiet(chat);
  assert.ok(fieldHasKeyboard(chat));
  keyboard.focusIsLate = true;
  return chat;
}

describe("a frame of the window painted before the chat draws the field it made again", () => {
  it("leaves the keyboard on a field made again", async () => {
    const chat = await typing();
    await atRemake(chat, () => void loseUntold());
    assert.ok(fieldHasKeyboard(chat), "the field made again does not have the keyboard");
  });

  it("gives no keyboard to a field made again without it", async () => {
    const elsewhere = {};
    const chat = await typing();
    takeKeyboard(elsewhere);
    await quiet(chat);
    await atRemake(chat, () => undefined);
    assert.equal(keyboard.holder, elsewhere);
  });

  it("leaves the keyboard on a sub-agent's view opened in place of the pane before the field was drawn", async () => {
    const chat = await withSubAgentOpen("pane");
    listKey(chat, "escape");
    await quiet(chat);
    assert.ok(fieldHasKeyboard(chat));
    keyboard.focusIsLate = true;
    await atRemake(
      chat,
      () => {
        loseUntold();
        listKey(chat, "down");
        listKey(chat, "enter");
      },
      "idle",
    );
    assert.ok(keyboardOnView(chat), "the field made again took the keyboard from the view");
  });
});
