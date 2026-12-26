// What a person does to the chat's input card, driven through the mounted chat view: typing into the field, pressing
// Enter, clicking the card's buttons, pressing Esc. The helpers read the field the chat made last, so a field the chat
// remakes for another placeholder is the one a test types into next.
import assert from "node:assert/strict";
import { mock } from "node:test";
import { elementTree, findNode, type ElementNode } from "@herdr-ade/view-program/testing";
import type { RecordedField } from "./bench-base.ts";
import {
  drawn,
  drawnOnce,
  drawnUntil,
  drawnUntilStill,
  fields,
  hcCalls,
  layOut,
  listTerminals,
  start,
  transcript,
  type Cx,
  type View,
} from "./bench-mounted.ts";
import { longTranscript } from "./long-transcript.ts";

const { TextareaState } = await import("./bench-base.ts");

export type Chat = { readonly view: View; readonly cx: Cx; readonly terminal: string; readonly from: number };

let counter = 0;

/** A terminal address no other test uses, since the composer keeps what a terminal holds for as long as the process lives. */
export const freshTerminal = (): string => {
  counter += 1;
  return `card-${counter}`;
};

/** The field a chat types into: the newest one its own view made that is not the field for an answer's own words. */
export function fieldOf(chat: Chat): RecordedField {
  const field = fields
    .slice(chat.from)
    .filter(
      (candidate) =>
        candidate.owner === chat.view && !candidate.released && !candidate.placeholder.startsWith("Type your own"),
    )
    .at(-1);
  assert.ok(field !== undefined, "the chat made no field");
  return field;
}

/** The kit's events carry what the elements recorded: the handler registered for an event name, from the first element that has one. */
export function handlerOf(node: ElementNode | undefined, event: string): (payload: unknown, cx: Cx) => void {
  const handler = node?.calls.find((call) => call.name === event)?.args.at(-1);
  assert.equal(typeof handler, "function", `nothing listens to ${event}`);
  return handler as (payload: unknown, cx: Cx) => void;
}

const labelled = (label: string) => (node: ElementNode) =>
  node.calls.some((call) => call.name === "accessibility_label" && call.args[0] === label);

/** Whether a button with the label is drawn and does something when clicked. */
export const works = (tree: ElementNode, label: string): boolean =>
  findNode(tree, (node) => labelled(label)(node) && node.calls.some((call) => call.name === "on_click")) !== undefined;

/** Whether a button with the label is drawn disabled: it says so to the kit and does nothing when clicked. */
export const isDisabled = (tree: ElementNode, label: string): boolean =>
  findNode(
    tree,
    (node) =>
      labelled(label)(node) &&
      node.calls.some((call) => call.name === "disabled" && call.args[0] === true) &&
      !node.calls.some((call) => call.name === "on_click"),
  ) !== undefined;

/** Whether any element of the tree holds the text as a line of its own. */
export const says = (tree: ElementNode, text: string): boolean =>
  tree.children.some((child) => (typeof child === "string" ? child === text : says(child, text)));

/** How many buttons with the label are drawn and do something when clicked: the queue draws one "Send now" for each queued row. */
export function worksCount(tree: ElementNode, label: string): number {
  const own = labelled(label)(tree) && tree.calls.some((call) => call.name === "on_click") ? 1 : 0;
  return tree.children.reduce<number>(
    (total, child) => total + (typeof child === "string" ? 0 : worksCount(child, label)),
    own,
  );
}

/** One of the sub-agent list's keys, as the field's wrapper hears it, or the sub-agent's view in place of the pane. */
export function listKey(chat: Chat, key: "up" | "down" | "enter" | "escape"): void {
  // The field's wrapper hears the keys; in place of the pane, where no field is drawn, the sub-agent's view does.
  const wrapper = findNode(drawn(chat.view, chat.cx), (node) =>
    ["chat-field", "chat-sub-agent-pane"].includes(String(idOf(node))),
  );
  const call = wrapper?.calls.find(
    (candidate) => candidate.name === "on_action" && candidate.args[0] === `chat-sub-agent-list.${key}`,
  );
  const handler = call?.args.at(-1);
  assert.equal(typeof handler, "function", `the field listens to no list key ${key}`);
  (handler as (payload: unknown, cx: Cx) => void)({}, chat.cx);
}

/** The label of the list's entry drawn highlighted, without the mark that says so; undefined while none is. */
export function entryHighlighted(chat: Chat): string | undefined {
  const label = findNode(drawn(chat.view, chat.cx), (node) =>
    node.calls.some((call) => call.name === "accessibility_label" && String(call.args[0]).endsWith(" (highlighted)")),
  )?.calls.find((call) => call.name === "accessibility_label")?.args[0];
  return typeof label === "string" ? label.replace(/ \(highlighted\)$/, "") : undefined;
}

/** Clicks the button with the label, which must be drawn enabled. */
export function click(chat: Chat, label: string): void {
  const tree = drawn(chat.view, chat.cx);
  const button = findNode(tree, (node) => labelled(label)(node) && node.calls.some((call) => call.name === "on_click"));
  assert.ok(button !== undefined, `no enabled "${label}" button is drawn`);
  handlerOf(button, "on_click")({}, chat.cx);
}

/** What the person types: the field's text becomes `text` and the field says it changed. */
export function type(chat: Chat, text: string): void {
  const field = fieldOf(chat);
  field.text = text;
  field.handlers.get("change")?.({}, chat.cx);
}

/** The name a chip shows for a file: the last part of its path. */
const nameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/** Files dropped on the card, drawn again until every one is attached: the store reads each file's size before it adds the chip. */
export async function dropFiles(chat: Chat, paths: readonly string[]): Promise<void> {
  const body = findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "chat-card-body");
  handlerOf(body, "on_drop")({ paths }, chat.cx);
  const attached = (): boolean => paths.every((path) => works(drawn(chat.view, chat.cx), `Remove ${nameOf(path)}`));
  await drawnUntil(chat.view, chat.cx, attached);
  assert.ok(attached(), `the card drew no chip for every one of ${paths.join(", ")}`);
}

/** Dispatches the action, as the keystroke bound to it does, to the element of the tree that listens for it. */
export function dispatch(tree: ElementNode, action: string, cx: Cx): void {
  const listens = (node: ElementNode) =>
    node.calls.find((call) => call.name === "on_action" && call.args[0] === action);
  const listener = findNode(tree, (node) => listens(node) !== undefined);
  const handler = listener === undefined ? undefined : listens(listener)?.args.at(-1);
  assert.equal(typeof handler, "function", `nothing listens to ${action}`);
  (handler as (payload: unknown, cx: Cx) => void)({}, cx);
}

/** Enter in the field, with no menu and no list open that takes it. */
export const enter = (chat: Chat): void => dispatch(drawn(chat.view, chat.cx), "chat-card.send", chat.cx);

/** Cmd or Ctrl and Enter in the field. */
export const enterWithModifier = (chat: Chat): void =>
  dispatch(drawn(chat.view, chat.cx), "chat-card.send-other", chat.cx);

/** Esc as the root of the draw made now hears it, kept to be pressed later. */
export function keptEscape(chat: Chat): () => void {
  const root = findNode(drawn(chat.view, chat.cx), (node) => node.calls.some((call) => call.name === "on_key_down"));
  const handler = handlerOf(root, "on_key_down");
  return () => handler({ keystroke: "escape" }, chat.cx);
}

/** Esc, as the chat's root hears it. */
export const escape = (chat: Chat): void => keptEscape(chat)();

/** Every element of a tree the predicate accepts, in drawing order. */
export function every(tree: ElementNode | string, accepts: (node: ElementNode) => boolean): ElementNode[] {
  if (typeof tree === "string") return [];
  return [...(accepts(tree) ? [tree] : []), ...tree.children.flatMap((child) => every(child, accepts))];
}

/** The first argument of the element's first call of the name; undefined while it made none. */
export const argOf = (node: ElementNode | undefined, name: string): unknown =>
  node?.calls.find((call) => call.name === name)?.args[0];

/** The chat as a person sees it: what it draws, with what each small view mounted in it draws in the view's place. */
export function drawnWhole(chat: Chat): ElementNode {
  const filled = (node: ElementNode): ElementNode => ({
    ...node,
    children: node.children.map((held) => {
      if (typeof held !== "string") return filled(held);
      const small = chat.cx.children.find((child) => String(child.entity) === held);
      return small === undefined ? held : elementTree(small.view.render(small.cx));
    }),
  });
  return filled(drawn(chat.view, chat.cx));
}

/** Tells every box of the conversation drawn now its size, as its first layout does; until then the conversation opens. */
export function tellSizes(chat: Chat): void {
  const boxes = every(drawn(chat.view, chat.cx), (node) =>
    /^(turn|near)-|^sub-agent-prompt$/.test(String(idOf(node) ?? "")),
  );
  for (const box of boxes) handlerOf(box, "on_size_change")({ width: 700, height: 40 }, chat.cx);
}

export const sends = (): string[][] => hcCalls.filter((call) => call[0] === "send");
export const interrupts = (): string[][] => hcCalls.filter((call) => call[0] === "interrupt");

export const idOf = (node: ElementNode): unknown => node.calls.find((call) => call.name === "id")?.args[0];

/** Whether the completion menu is drawn over the card, with its rows or with what it says while it has none. */
export const menuDrawn = (chat: Chat): boolean =>
  findNode(drawn(chat.view, chat.cx), (node) => ["chat-menu", "chat-menu-message"].includes(String(idOf(node)))) !==
  undefined;

/**
 * Draws until the person could use the card: its terminal is shown, its conversation is drawn and its field holds the
 * draft. The list of sub-agents, where one is drawn, is unfolded as a person does before they press an entry, unless the
 * test asks for it as the chat draws it at first.
 */
export async function opened(chat: Chat, list: "folded" | "unfolded" = "unfolded"): Promise<Chat> {
  layOut(chat.view, chat.cx);
  await drawnUntil(
    chat.view,
    chat.cx,
    () => findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "chat-card") !== undefined,
  );
  await drawnUntil(chat.view, chat.cx, () => fieldOf(chat).sets.length > 0);
  const listed = (label: string): boolean => works(drawn(chat.view, chat.cx), label);
  if (list === "unfolded" && listed("Show sub-agents")) {
    click(chat, "Show sub-agents");
    await drawnUntil(chat.view, chat.cx, () => listed("Hide sub-agents"));
  }
  return chat;
}

/** Starts a chat pane for the terminal without drawing it. */
export function begin(terminal: string): Chat {
  const from = fields.length;
  const { view, cx } = start({ terminal });
  return { view, cx, terminal, from };
}

/** Starts a chat pane for a terminal that reports the status, and draws it until its card is usable. */
export async function openChat(status = "idle", terminal = freshTerminal()): Promise<Chat> {
  listTerminals([terminal], status);
  transcript.lines = longTranscript(2);
  return opened(begin(terminal));
}

/**
 * Draws the chat each time it asks for a draw, and only then, for the time given; answers how many times it asked. Each
 * draw runs as soon as the ask returns, before any timer: the program asks again for a draw that is 100 ms late, which a
 * busy machine would make of a draw that waited on a timer of the test's own.
 *
 * @param {Chat} chat - The chat, which should be asking for no draw.
 * @param {number} ms - How long the asks are counted for.
 * @param {() => void} [act] - What happens at the start of the count.
 * @returns {Promise<number>} How many draws the chat asked for.
 */
export async function asksOver(chat: Chat, ms: number, act: () => void = () => undefined): Promise<number> {
  const before = chat.cx.notifies;
  const { notify } = chat.cx;
  chat.cx.notify = (target) => {
    notify(target);
    // A small view asked for draws itself again; the chat is not drawn for it.
    if (target !== undefined) return;
    queueMicrotask(() => void drawnOnce(chat.view, chat.cx));
  };
  act();
  await new Promise((resolve) => setTimeout(resolve, ms));
  chat.cx.notify = notify;
  return chat.cx.notifies - before;
}

/** Draws until the draws that follow ask for nothing more, so a later ask is the action's; fails if they never stop. */
export const quiet = (chat: Chat): Promise<void> => drawnUntilStill(chat.view, chat.cx);

/**
 * Has every field made from now on report its caret after its text, as typing leaves it; the bench's own says the
 * start, where no menu opens.
 */
export function caretAfterTyping(): void {
  const make = TextareaState.new;
  mock.method(TextareaState, "new", (options?: { placeholder?: string }) => {
    const state = make(options);
    const end = () => state.value().length;
    return { ...state, selected_range: () => ({ start: end(), end: end() }) };
  });
}
