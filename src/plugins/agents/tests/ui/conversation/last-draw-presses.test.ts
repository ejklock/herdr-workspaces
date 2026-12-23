// The presses of the mounted chat view that are decided by what the last draw showed, or that come twice before the next
// one: a folded row's header, and Esc by the completion menu.
import { afterEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { findNode } from "@herdr-ade/view-program/testing";
import { ESC_SAME_PRESS_MS } from "#ui/composer/escape-key.ts";
import { drawn, drawnUntil, resetBench } from "./bench-mounted.ts";
import {
  argOf,
  escape,
  every,
  handlerOf,
  idOf,
  interrupts,
  keptEscape,
  openChat,
  quiet,
  type,
  type Chat,
} from "./card-driver.ts";

const { TextareaState } = await import("./bench-base.ts");

afterEach(() => {
  mock.restoreAll();
  resetBench();
});

/** The rows of a chat at rest that open and close, each with the click on its header as drawn now. */
function foldedRows(chat: Chat): { readonly row: string; readonly press: () => void }[] {
  const headers = every(
    drawn(chat.view, chat.cx),
    (node) => String(idOf(node)).endsWith("-header") && argOf(node, "on_click") !== undefined,
  );
  return headers.map((node) => {
    const handler = handlerOf(node, "on_click");
    return { row: String(idOf(node)).replace(/-header$/, ""), press: () => handler({}, chat.cx) };
  });
}

/** Whether the row's content is in sight, and whether it is drawn at all, as it is once the row was drawn open. */
function rowNow(chat: Chat, row: string): { inSight: boolean; drawn: boolean } {
  const tree = drawn(chat.view, chat.cx);
  return {
    inSight:
      argOf(
        findNode(tree, (node) => idOf(node) === `${row}-fold`),
        "opacity",
      ) === 1,
    drawn: findNode(tree, (node) => idOf(node) === `${row}-content`) !== undefined,
  };
}

const CLOSED = { inSight: false, drawn: false };
const OPEN = { inSight: true, drawn: true };

describe("a folded row pressed before the next draw", () => {
  it("is left as it was by two presses of one draw's handler, closed or open, and turned by one", async () => {
    const chat = await openChat();
    await quiet(chat);
    const [first] = foldedRows(chat);
    assert.ok(first !== undefined);
    assert.deepEqual(rowNow(chat, first.row), CLOSED);

    first.press();
    first.press();
    await quiet(chat);
    assert.deepEqual(rowNow(chat, first.row), CLOSED);

    first.press();
    await quiet(chat);
    assert.deepEqual(rowNow(chat, first.row), OPEN);

    first.press();
    first.press();
    await quiet(chat);
    assert.deepEqual(rowNow(chat, first.row), OPEN);
  });

  it("opens beside another row pressed between the same two draws", async () => {
    const chat = await openChat();
    await quiet(chat);
    const [first, second] = foldedRows(chat);
    assert.ok(first !== undefined && second !== undefined);
    assert.notEqual(first.row, second.row);

    first.press();
    second.press();
    await quiet(chat);

    assert.deepEqual([rowNow(chat, first.row), rowNow(chat, second.row)], [OPEN, OPEN]);
  });
});

const menuDrawn = (chat: Chat): boolean =>
  findNode(drawn(chat.view, chat.cx), (node) => ["chat-menu", "chat-menu-message"].includes(String(idOf(node)))) !==
  undefined;

/**
 * Has every field made from now on report its caret after its text, as typing leaves it; the bench's own says the
 * start, where no menu opens.
 */
function caretAfterTyping(): void {
  const make = TextareaState.new;
  mock.method(TextareaState, "new", (options?: { placeholder?: string }) => {
    const state = make(options);
    const end = () => state.value().length;
    return { ...state, selected_range: () => ({ start: end(), end: end() }) };
  });
}

/** A chat of a working agent with its card drawn, in whose field a slash opens the completion menu. */
async function workingWithMenu(): Promise<Chat> {
  caretAfterTyping();
  return openChat("working");
}

/** A chat of a working agent with the completion menu drawn open over the card. */
async function withMenuDrawn(): Promise<Chat> {
  const chat = await workingWithMenu();
  await quiet(chat);
  type(chat, "/");
  await drawnUntil(chat.view, chat.cx, () => menuDrawn(chat));
  await quiet(chat);
  return chat;
}

/** Makes a press on a clock that stands still at a time. */
function timedAt(time: number, press: () => void): void {
  const clock = mock.method(Date, "now", () => time);
  try {
    press();
  } finally {
    clock.mock.restore();
  }
}

describe("Esc by the completion menu", () => {
  it("closes the menu and interrupts nothing when it opened after the last draw, and the next Esc interrupts", async () => {
    const chat = await workingWithMenu();
    await quiet(chat);
    const press = keptEscape(chat);
    assert.equal(menuDrawn(chat), false);
    type(chat, "/");

    const pressedAt = Date.now();
    // Esc reaches the chat twice in one press: as the list's key and as a key down.
    timedAt(pressedAt, press);
    timedAt(pressedAt + ESC_SAME_PRESS_MS - 1, press);
    await quiet(chat);
    assert.deepEqual(interrupts(), []);
    assert.equal(menuDrawn(chat), false);

    timedAt(pressedAt + ESC_SAME_PRESS_MS, () => escape(chat));
    await drawnUntil(chat.view, chat.cx, () => interrupts().length > 0);
    assert.deepEqual(interrupts(), [["interrupt", chat.terminal]]);
    assert.equal(menuDrawn(chat), false);
  });

  it("interrupts nothing and closes no menu from the root's key while the last draw showed it open", async () => {
    const chat = await withMenuDrawn();

    escape(chat);
    await quiet(chat);

    assert.deepEqual(interrupts(), []);
    assert.equal(menuDrawn(chat), true);
  });

  it("interrupts nothing when the menu was drawn open and the text closed it since: the menu as drawn decides", async () => {
    const chat = await withMenuDrawn();
    const press = keptEscape(chat);
    type(chat, "");

    press();
    await quiet(chat);
    assert.deepEqual(interrupts(), []);
    assert.equal(menuDrawn(chat), false);

    escape(chat);
    await drawnUntil(chat.view, chat.cx, () => interrupts().length > 0);
    assert.deepEqual(interrupts(), [["interrupt", chat.terminal]]);
  });
});
