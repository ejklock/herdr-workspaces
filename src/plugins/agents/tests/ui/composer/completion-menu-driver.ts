// What a person does to the chat's completion menu, and what the app answers it, driven through the mounted chat view: the
// text and the caret of the field, the menu's keys, a click on a row, and the lists the agent and the folder give. The menu
// is read from what the chat draws, never from the chat's own fields.
import assert from "node:assert/strict";
import type { CommandsAnswer, FilesAnswer } from "@herdr-ade/agent-port";
import { findNode, type ElementNode } from "@herdr-ade/view-program/testing";
import { afterTest, drawn, drawnUntil, fields } from "../conversation/bench-mounted.ts";
import type { RecordedField } from "../conversation/bench-base.ts";
import { fieldOf, handlerOf, idOf, type Chat } from "../conversation/card-driver.ts";
import { ChatSession } from "#chat-view/session.ts";

// The bench's stand-in for the kit loads once the bench registered its hooks, which the static imports above did not wait for.
const { TextareaState } = await import("../conversation/bench-base.ts");

/** Where the caret of each field the chat made is, as the kit's field would say it; the bench's own field has none. */
const carets = new WeakMap<RecordedField, { start: number; end: number }>();

const madeBefore = TextareaState.new;
Object.assign(TextareaState, {
  new: (options?: { placeholder?: string }) => {
    const state = madeBefore(options);
    const field = fields.at(-1);
    assert.ok(field !== undefined, "the bench recorded no field");
    carets.set(field, { start: 0, end: 0 });
    return {
      ...state,
      selected_range: () => ({ ...carets.get(field) }),
      set_selected_range: (range: { start: number; end: number }) => void carets.set(field, { ...range }),
    };
  },
});

/**
 * The caret the chat's field has: the same offset twice when there is no selection.
 *
 * @param {Chat} chat - The chat whose field is read.
 * @returns {{ start: number; end: number }} The selected range.
 * @throws {assert.AssertionError} When the field was made without a caret, which is a field the driver did not wrap.
 */
export function caretOf(chat: Chat): { start: number; end: number } {
  const caret = carets.get(fieldOf(chat));
  assert.ok(
    caret !== undefined,
    "the chat's field has no caret: it was not made by the driver's wrapped TextareaState",
  );
  return { ...caret };
}

/** The person puts the caret at an offset, or selects a range, with no change of the text. */
export function placeCaret(chat: Chat, start: number, end = start): void {
  carets.set(fieldOf(chat), { start, end });
}

/** The person types: the field holds the text, the caret is at `caret` (the end by default), and the field says it changed. */
export function typeWithCaret(chat: Chat, text: string, caret = text.length): void {
  const field = fieldOf(chat);
  carets.set(field, { start: caret, end: caret });
  field.text = text;
  field.handlers.get("change")?.({}, chat.cx);
}

/** What the agent and the folder answer when the chat reads a list, and the reads it made, in order. */
export type Lists = {
  /** What a read of the commands answers from now on. */
  commands: CommandsAnswer;
  /** What a read of the files answers from now on. */
  files: FilesAnswer;
  /** The reads the chat asked for, in order. */
  readonly reads: ("command" | "file")[];
  /** Makes every read from now on wait; the returned function lets those that wait, and the ones after, answer. */
  hold(): () => void;
};

/** A promise that stays pending until `open` is called. */
function latch(): { promise: Promise<void>; open: () => void } {
  let resolveIt: (() => void) | undefined;
  const promise = new Promise<void>((resolve) => {
    resolveIt = resolve;
  });
  return { promise, open: () => resolveIt?.() };
}

/**
 * Puts the lists the chat reads in the person's hands until the test ends. The session is the one the chat reads
 * through, so the menu gets its answers the way it does in the app.
 *
 * @param {Partial<Pick<Lists, "commands" | "files">>} [answers] - What the reads answer first.
 * @returns {Lists} What the reads answer, and the reads made.
 */
export function answerLists(answers: Partial<Pick<Lists, "commands" | "files">> = {}): Lists {
  let gate: Promise<void> | undefined;
  const lists: Lists = {
    commands: answers.commands ?? { kind: "commands", commands: [] },
    files: answers.files ?? { kind: "files", paths: [], cut: false },
    reads: [],
    hold: () => {
      const held = latch();
      gate = held.promise;
      return () => {
        gate = undefined;
        held.open();
      };
    },
  };
  const { commands, files } = ChatSession.prototype;
  ChatSession.prototype.commands = async function (): Promise<CommandsAnswer> {
    lists.reads.push("command");
    const answer = lists.commands;
    await gate;
    return answer;
  };
  ChatSession.prototype.files = async function (): Promise<FilesAnswer> {
    lists.reads.push("file");
    const answer = lists.files;
    await gate;
    return answer;
  };
  afterTest(() => {
    ChatSession.prototype.commands = commands;
    ChatSession.prototype.files = files;
  });
  return lists;
}

/** What the chat draws of the completion menu: nothing, one line, or the rows in view with the highlighted one's place. */
export type MenuDrawn =
  | { kind: "closed" }
  | { kind: "message"; text: string }
  | { kind: "rows"; rows: string[]; highlighted: number | undefined };

/** Every node of the tree, the node itself first, that the test holds. */
function nodesWhere(node: ElementNode, held: (node: ElementNode) => boolean): ElementNode[] {
  const own = held(node) ? [node] : [];
  return [...own, ...node.children.flatMap((child) => (typeof child === "string" ? [] : nodesWhere(child, held)))];
}

const callOf = (node: ElementNode, name: string) => node.calls.find((call) => call.name === name);

/** What the menu above the card draws now: a row is named for a screen reader by the command or the path it picks. */
export function menuOf(chat: Chat): MenuDrawn {
  const box = findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "chat-menu");
  if (box === undefined) return { kind: "closed" };
  const message = findNode(box, (node) => idOf(node) === "chat-menu-message");
  if (message !== undefined) return { kind: "message", text: message.children.join("") };
  const rows = nodesWhere(
    box,
    (node) => callOf(node, "accessibility_label") !== undefined && callOf(node, "on_click") !== undefined,
  );
  const labels = rows.map((row) => String(callOf(row, "accessibility_label")?.args[0]));
  const at = rows.findIndex((row) => callOf(row, "selected")?.args[0] === true);
  return { kind: "rows", rows: labels, highlighted: at < 0 ? undefined : at };
}

/** The rows the menu draws, or none while it is closed or says a line. */
export const rowsOf = (chat: Chat): string[] => {
  const menu = menuOf(chat);
  return menu.kind === "rows" ? menu.rows : [];
};

/** A key of the open menu, as the field's wrapper hears it: the keys are live only while the wrapper has the menu's context. */
export function menuKey(chat: Chat, key: "up" | "down" | "tab" | "escape" | "enter"): void {
  const wrapper = findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "chat-field");
  assert.ok(wrapper !== undefined, "the chat draws no field");
  assert.ok(
    wrapper.calls.some((call) => call.name === "key_context" && call.args[0] === "ChatCompletionMenu"),
    `the field's wrapper has no menu context for ${key}: the menu's keys would not reach the menu`,
  );
  const action = wrapper.calls.find(
    (call) => call.name === "on_action" && call.args[0] === `chat-completion-menu.${key}`,
  );
  const handler = action?.args.at(-1);
  assert.equal(typeof handler, "function", `the field listens to no menu key ${key}`);
  (handler as (payload: unknown, cx: Chat["cx"]) => void)({}, chat.cx);
}

/** ↑ in the empty field, as the field's wrapper hears it: it brings back the message sent last. */
export function recallSent(chat: Chat): void {
  const wrapper = findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "chat-field");
  const action = wrapper?.calls.find((call) => call.name === "on_action" && call.args[0] === "chat-input-history.up");
  const handler = action?.args.at(-1);
  assert.equal(typeof handler, "function", "the field listens to no sent-message key");
  (handler as (payload: unknown, cx: Chat["cx"]) => void)({}, chat.cx);
}

/**
 * Draws the chat, as Herdr does as things change, for as long as the milliseconds say: for a gap between two presses or
 * two changes of the app's list that lasts for the chat's own timer, which shows nothing of what it does (a second Esc a
 * person makes comes well after the first; the chat forgets a terminal the list lost on one of its polls). Never
 * before an assertion about what the gap let happen.
 */
export async function drawFor(chat: Chat, ms: number): Promise<void> {
  const until = Date.now() + ms;
  await drawnUntil(chat.view, chat.cx, () => Date.now() >= until, 10_000);
}

/** A click on the row drawn at the index among the rows in view. */
export function clickRow(chat: Chat, index: number): void {
  const box = findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "chat-menu");
  assert.ok(box !== undefined, "the menu is not drawn");
  const rows = nodesWhere(
    box,
    (node) => callOf(node, "accessibility_label") !== undefined && callOf(node, "on_click") !== undefined,
  );
  handlerOf(rows[index], "on_click")({}, chat.cx);
}
