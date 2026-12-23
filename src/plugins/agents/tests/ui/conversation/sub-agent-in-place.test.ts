// A sub-agent's conversation shown in place of the chat pane, driven through the mounted chat view: no input card, the
// list at the foot, and Esc giving the main conversation and its card back, as it does for the conversation shown in the
// chat.
//
// The bench models Herdr's keyboard only in part: a focus handle takes the keyboard only while an element drawn in the
// latest draw tracks it (`bench-context.ts`), and Esc below reaches the chat only from the element that holds the keyboard
// (`escapeFromKeyboard`). It does not model Herdr's focus events (a blur of an element that left the tree), key bindings
// or the order of the window's frames, so the real app's Esc is proved in the Docker harness's `herdr` mode.
import { afterEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { drawnUntil, keyboard, resetBench } from "./bench-mounted.ts";
import {
  caretAfterTyping,
  click,
  entryHighlighted,
  escape,
  interrupts,
  listKey,
  menuDrawn,
  quiet,
  type,
  type Chat,
} from "./card-driver.ts";
import { hasCard, keyboardOnView, shownType, subAgentShown, withSubAgentOpen } from "./sub-agent-driver.ts";

afterEach(() => {
  mock.restoreAll();
  resetBench();
});

/** Whether the keyboard is on the card's field and the field is drawn, which is where the keyboard reaches the chat's own Esc. */
const keyboardOnDrawnField = (chat: Chat): boolean => typeof keyboard.holder?.gained === "function" && hasCard(chat);

/** Esc from the element that holds the keyboard: the sub-agent's view takes it as the list's key, the card's field as a key down; the keyboard on nothing drawn reaches no handler. */
function escapeFromKeyboard(chat: Chat): void {
  if (keyboardOnView(chat)) listKey(chat, "escape");
  else if (keyboardOnDrawnField(chat)) escape(chat);
}

describe("Esc from the keyboard's holder in a sub-agent's conversation", () => {
  it("shown in the chat gives the main conversation back", async () => {
    const chat = await withSubAgentOpen("chat");
    assert.equal(hasCard(chat), true);
    escapeFromKeyboard(chat);
    await drawnUntil(chat.view, chat.cx, () => !subAgentShown(chat));
    await quiet(chat);
    assert.equal(subAgentShown(chat), false);
  });

  it("shown in place of the pane finds the keyboard on the sub-agent's view, since no field is drawn", async () => {
    const chat = await withSubAgentOpen("pane");
    await quiet(chat);
    assert.equal(hasCard(chat), false, "the sub-agent's view kept the input card");
    await drawnUntil(chat.view, chat.cx, () => keyboardOnView(chat));
    assert.equal(keyboardOnView(chat), true, "the keyboard is not on the sub-agent's view, so Esc never reaches it");
  });

  it("shown in place of the pane gives the main conversation and its card back, and the card's field the keyboard", async () => {
    const chat = await withSubAgentOpen("pane");
    escapeFromKeyboard(chat);
    await drawnUntil(chat.view, chat.cx, () => !subAgentShown(chat) && keyboardOnDrawnField(chat));
    await quiet(chat);
    assert.equal(subAgentShown(chat), false, "Esc left the sub-agent's conversation shown");
    assert.equal(hasCard(chat), true);
    assert.equal(keyboardOnDrawnField(chat), true, "the card's field has no keyboard after Esc");
  });

  it("shown in place of the pane twice in a row keeps Esc working", async () => {
    const chat = await withSubAgentOpen("pane");
    escapeFromKeyboard(chat);
    await drawnUntil(chat.view, chat.cx, () => !subAgentShown(chat) && keyboardOnDrawnField(chat));
    assert.equal(subAgentShown(chat), false, "the first Esc left the sub-agent's conversation shown");
    await quiet(chat);
    listKey(chat, "down");
    listKey(chat, "enter");
    await drawnUntil(chat.view, chat.cx, () => subAgentShown(chat));
    assert.equal(subAgentShown(chat), true, "the second opening showed no sub-agent");
    // A person's second Esc comes well after the first; one that comes within a fraction of a second is the same press.
    await new Promise((resolve) => setTimeout(resolve, 200));
    escapeFromKeyboard(chat);
    await drawnUntil(chat.view, chat.cx, () => !subAgentShown(chat));
    await quiet(chat);
    assert.equal(subAgentShown(chat), false, "the second Esc left the sub-agent's conversation shown");
    assert.equal(hasCard(chat), true);
  });
});

describe("Esc in a sub-agent's view opened over the card's open completion menu", () => {
  /** The chat with a slash typed and its menu drawn, and then the sub-agent's entry clicked. */
  async function openedOverMenu(place: "chat" | "pane"): Promise<Chat> {
    caretAfterTyping();
    const chat = await withSubAgentOpen(place);
    escapeFromKeyboard(chat);
    await drawnUntil(chat.view, chat.cx, () => !subAgentShown(chat) && keyboardOnDrawnField(chat));
    type(chat, "/");
    await drawnUntil(chat.view, chat.cx, () => menuDrawn(chat));
    click(chat, "Show reviewer: review the parser");
    await drawnUntil(chat.view, chat.cx, () => subAgentShown(chat));
    await quiet(chat);
    // The Esc that gave the main conversation back came before; one within a fraction of a second is the same press.
    await new Promise((resolve) => setTimeout(resolve, 200));
    return chat;
  }

  for (const [route, press] of [
    ["the list's key", (chat: Chat) => listKey(chat, "escape")],
    ["the root's key", escape],
  ] as const)
    it(`in place of the pane gives the main conversation back at once by ${route}, since no menu is drawn`, async () => {
      const chat = await openedOverMenu("pane");
      assert.equal(menuDrawn(chat), false);
      press(chat);
      await quiet(chat);
      assert.equal(subAgentShown(chat), false, "the first Esc left the sub-agent's conversation shown");
      assert.deepEqual(interrupts(), []);
    });

  it("above the card leaves the sub-agent shown, since the menu is drawn and its own key closes it", async () => {
    const chat = await openedOverMenu("chat");
    assert.equal(menuDrawn(chat), true);
    escape(chat);
    await quiet(chat);
    assert.equal(subAgentShown(chat), true);
  });
});

describe("the list's keys in a sub-agent's view in place of the pane, with two sub-agents listed", () => {
  it("move the highlight onto the sub-agents' entries and open the one highlighted", async () => {
    const chat = await withSubAgentOpen("pane", 2);
    assert.equal(shownType(chat), "writer");
    await quiet(chat);
    listKey(chat, "up");
    await quiet(chat);
    assert.equal(entryHighlighted(chat), "Show writer: write the parser's tests");
    listKey(chat, "up");
    await quiet(chat);
    assert.equal(entryHighlighted(chat), "Show reviewer: review the parser");
    listKey(chat, "enter");
    await drawnUntil(chat.view, chat.cx, () => shownType(chat) === "reviewer");
    assert.equal(shownType(chat), "reviewer");
  });
});
