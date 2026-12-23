// A field made again for another placeholder, which is given the keyboard before a draw attaches it. Herdr may paint a
// frame of the window in between, with the chat as last drawn, and then takes the keyboard from the field with no word.
// The draw that attaches the field gives it the keyboard again. Through the mounted chat view, with the focus events a
// draw late, as they are for what is not drawn yet.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  drawnOnce,
  drawnUntil,
  fields,
  focus,
  holderOf,
  keyboard,
  listedPanes,
  listTerminals,
  resetBench,
} from "./bench-mounted.ts";
import { fieldOf, listKey, openChat, quiet, type Chat } from "./card-driver.ts";
import { keyboardOnView, withSubAgentOpen } from "./sub-agent-driver.ts";

const { loseUntold, takeKeyboard } = await import("./bench-events.ts");

afterEach(resetBench);

/** Something else of the window that takes the keyboard from the chat. */
const elsewhere = {};

/** Has the chat opened next find its own pane, which has the focus. */
function inOwnPane(): void {
  listedPanes.push({ pane: "p1", terminal: null, tab: "tab", mod: "chat-view", branch: null });
  focus.pane = "p1";
}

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

/** A chat at rest in the pane `p1` whose field has the keyboard, with each focus event a draw late from then on. */
async function typing(): Promise<Chat> {
  inOwnPane();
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

  it("leaves the keyboard on the last of two fields made again one draw after the other", async () => {
    const chat = await typing();
    for (const status of ["working", "idle"]) {
      const before = fieldOf(chat);
      listTerminals([chat.terminal], status);
      // oxlint-disable-next-line eslint/no-await-in-loop -- the second is made while the first still waits for its settling
      await drawnOnce(chat.view, chat.cx, () => fieldOf(chat) !== before);
    }
    loseUntold();
    await quiet(chat);
    assert.ok(fieldHasKeyboard(chat), "the last field made does not have the keyboard");
  });

  it("leaves the keyboard where the person took it, in another pane, before the field was drawn", async () => {
    const chat = await typing();
    await atRemake(chat, () => {
      loseUntold();
      focus.pane = "p2";
      takeKeyboard(elsewhere);
    });
    assert.equal(keyboard.holder, elsewhere);
  });

  it("leaves the keyboard where the person took it, when the chat does not know its pane", async () => {
    const chat = await openChat();
    await quiet(chat);
    assert.ok(fieldHasKeyboard(chat));
    await atRemake(chat, () => {
      loseUntold();
      takeKeyboard(elsewhere);
    });
    assert.equal(keyboard.holder, elsewhere);
  });

  it("gives no keyboard to a field made again without it", async () => {
    const chat = await typing();
    takeKeyboard(elsewhere);
    await quiet(chat);
    await atRemake(chat, () => undefined);
    assert.equal(keyboard.holder, elsewhere);
  });

  it("leaves the keyboard on a sub-agent's view opened in place of the pane before the field was drawn", async () => {
    inOwnPane();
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
