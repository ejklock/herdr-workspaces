// What the chat's input card does, driven through the mounted chat view the way a person does: typing into the field,
// pressing Enter, clicking the card's buttons, dropping files, pressing Esc. The shared composer behind it is the real
// one; the host's `hc` is the stand-in, which a test can hold so that a send does not answer.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { findNode, type ElementNode } from "@herdr-ade/view-program/testing";
import type { RecordedField } from "./bench-base.ts";
import {
  afterTest,
  drawn,
  drawnUntil,
  fields,
  files,
  hcCalls,
  holdSends,
  layOut,
  listedPanes,
  listTerminals,
  notices,
  resetBench,
  start,
  transcript,
  type Cx,
  type View,
} from "./bench-mounted.ts";
import { longTranscript } from "./long-transcript.ts";

afterEach(resetBench);

type Chat = { readonly view: View; readonly cx: Cx; readonly terminal: string; readonly from: number };

let counter = 0;

/** A terminal address no other test uses, since the composer keeps what a terminal holds for as long as the process lives. */
const freshTerminal = (): string => {
  counter += 1;
  return `card-${counter}`;
};

/** The field a chat types into: the newest one it made that is not the field for an answer's own words. */
function fieldOf(chat: Chat): RecordedField {
  const field = fields
    .slice(chat.from)
    .filter((candidate) => !candidate.released && !candidate.placeholder.startsWith("Type your own"))
    .at(-1);
  assert.ok(field !== undefined, "the chat made no field");
  return field;
}

/** The kit's events carry what the elements recorded: the handler registered for an event name, from the first element that has one. */
function handlerOf(node: ElementNode | undefined, event: string): (payload: unknown, cx: Cx) => void {
  const handler = node?.calls.find((call) => call.name === event)?.args.at(-1);
  assert.equal(typeof handler, "function", `nothing listens to ${event}`);
  return handler as (payload: unknown, cx: Cx) => void;
}

const labelled = (label: string) => (node: ElementNode) =>
  node.calls.some((call) => call.name === "accessibility_label" && call.args[0] === label);

/** Whether a button with the label is drawn and does something when clicked. */
const works = (tree: ElementNode, label: string): boolean =>
  findNode(tree, (node) => labelled(label)(node) && node.calls.some((call) => call.name === "on_click")) !== undefined;

/** Clicks the button with the label, which must be drawn enabled. */
function click(chat: Chat, label: string): void {
  const tree = drawn(chat.view, chat.cx);
  const button = findNode(tree, (node) => labelled(label)(node) && node.calls.some((call) => call.name === "on_click"));
  assert.ok(button !== undefined, `no enabled "${label}" button is drawn`);
  handlerOf(button, "on_click")({}, chat.cx);
}

/** What the person types: the field's text becomes `text` and the field says it changed. */
function type(chat: Chat, text: string): void {
  const field = fieldOf(chat);
  field.text = text;
  field.handlers.get("change")?.({}, chat.cx);
}

/** Enter in the field. */
function enter(chat: Chat): void {
  fieldOf(chat).handlers.get("submit")?.({ shift: false }, chat.cx);
}

/** Cmd or Ctrl and Enter in the field: the element that listens for that action is the one with one action and a key context. */
function enterWithModifier(chat: Chat): void {
  const tree = drawn(chat.view, chat.cx);
  const listener = findNode(
    tree,
    (node) =>
      node.calls.some((call) => call.name === "key_context") &&
      node.calls.filter((call) => call.name === "on_action").length === 1,
  );
  handlerOf(listener, "on_action")({}, chat.cx);
}

/** Esc, as the chat's root hears it. */
function escape(chat: Chat): void {
  handlerOf(
    findNode(drawn(chat.view, chat.cx), (node) => node.calls.some((call) => call.name === "on_key_down")),
    "on_key_down",
  )({ keystroke: "escape" }, chat.cx);
}

const sends = (): string[][] => hcCalls.filter((call) => call[0] === "send");
const interrupts = (): string[][] => hcCalls.filter((call) => call[0] === "interrupt");

/** Draws until the person could use the card: its terminal is shown, its conversation is drawn and its field holds the draft. */
async function opened(chat: Chat): Promise<Chat> {
  layOut(chat.view, chat.cx);
  await drawnUntil(
    chat.view,
    chat.cx,
    () => findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "chat-card") !== undefined,
  );
  await drawnUntil(chat.view, chat.cx, () => fieldOf(chat).sets.length > 0);
  return chat;
}

const idOf = (node: ElementNode): unknown => node.calls.find((call) => call.name === "id")?.args[0];

/** Starts a chat pane for a terminal that reports the status, and draws it until its card is usable. */
async function openChat(status = "idle", terminal = freshTerminal()): Promise<Chat> {
  listTerminals([terminal], status);
  transcript.lines = longTranscript(2);
  return opened(begin(terminal));
}

/** Starts a chat pane for the terminal without drawing it. */
function begin(terminal: string): Chat {
  const from = fields.length;
  const { view, cx } = start({ terminal });
  return { view, cx, terminal, from };
}

/** Draws until the draws that follow ask for nothing more, so a later ask is the action's. */
async function quiet(chat: Chat): Promise<void> {
  let stillFor = 0;
  let asked = chat.cx.notifies;
  while (stillFor < 4) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each draw must settle before the next is compared
    await drawnUntil(chat.view, chat.cx, () => false, 2);
    stillFor = chat.cx.notifies === asked ? stillFor + 1 : 0;
    asked = chat.cx.notifies;
  }
}

describe("the actions of the input card", () => {
  it("sends the draft to the shown terminal on Enter", async () => {
    const chat = await openChat();
    type(chat, "hello");
    enter(chat);
    await drawnUntil(chat.view, chat.cx, () => sends().length > 0);
    assert.deepEqual(sends(), [["send", chat.terminal, "--", "hello"]]);
  });

  it("sends the draft on the Send button", async () => {
    const chat = await openChat();
    type(chat, "hello");
    click(chat, "Send");
    await drawnUntil(chat.view, chat.cx, () => sends().length > 0);
    assert.deepEqual(sends(), [["send", chat.terminal, "--", "hello"]]);
  });

  it("sends once for two Enters in the same flush", async () => {
    const chat = await openChat();
    type(chat, "hello");
    enter(chat);
    enter(chat);
    await drawnUntil(chat.view, chat.cx, () => sends().length > 1, 20);
    assert.equal(sends().length, 1);
  });

  it("stops the turn on the Stop button and on Esc, with nothing typed", async () => {
    const chat = await openChat("working");
    click(chat, "Stop");
    await drawnUntil(chat.view, chat.cx, () => hcCalls.some((call) => call[0] === "interrupt"));
    assert.deepEqual(
      hcCalls.filter((call) => call[0] === "interrupt"),
      [["interrupt", chat.terminal]],
    );
    await drawnUntil(chat.view, chat.cx, () => false, 3);
    escape(chat);
    await drawnUntil(chat.view, chat.cx, () => hcCalls.filter((call) => call[0] === "interrupt").length > 1);
    assert.equal(hcCalls.filter((call) => call[0] === "interrupt").length, 2);
  });

  it("queues the draft on Cmd or Ctrl and Enter while the agent works, and sends it at once on Send now", async () => {
    const chat = await openChat("working");
    type(chat, "later");
    enterWithModifier(chat);
    await drawnUntil(chat.view, chat.cx, () => works(drawn(chat.view, chat.cx), "Send now"));
    assert.deepEqual(sends(), []);
    click(chat, "Send now");
    await drawnUntil(chat.view, chat.cx, () => sends().length > 0);
    assert.deepEqual(sends(), [["send", chat.terminal, "--", "later"]]);
  });

  it("puts a queued message back in the field on Edit and drops one on Remove", async () => {
    const chat = await openChat("working");
    type(chat, "first");
    enterWithModifier(chat);
    await drawnUntil(chat.view, chat.cx, () => works(drawn(chat.view, chat.cx), "Edit"));
    click(chat, "Edit");
    await drawnUntil(chat.view, chat.cx, () => fieldOf(chat).text === "first");
    assert.equal(fieldOf(chat).text, "first");
    enterWithModifier(chat);
    await drawnUntil(chat.view, chat.cx, () => works(drawn(chat.view, chat.cx), "Remove"));
    click(chat, "Remove");
    await drawnUntil(chat.view, chat.cx, () => !works(drawn(chat.view, chat.cx), "Remove"));
    assert.equal(works(drawn(chat.view, chat.cx), "Remove"), false);
    assert.deepEqual(sends(), []);
  });

  it("attaches the files dropped on the card, and takes a chip off with its x", async () => {
    const chat = await openChat();
    const body = findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "chat-card-body");
    handlerOf(body, "on_drop")({ paths: ["/work/notes.txt"] }, chat.cx);
    await drawnUntil(chat.view, chat.cx, () => works(drawn(chat.view, chat.cx), "Remove notes.txt"));
    click(chat, "Remove notes.txt");
    await drawnUntil(chat.view, chat.cx, () => !works(drawn(chat.view, chat.cx), "Remove notes.txt"));
    assert.equal(works(drawn(chat.view, chat.cx), "Remove notes.txt"), false);
  });

  it("forwards a paste that held no text to the terminal as keys", async () => {
    const chat = await openChat();
    fieldOf(chat).handlers.get("paste_other")?.({}, chat.cx);
    await drawnUntil(chat.view, chat.cx, () => hcCalls.some((call) => call[0] === "keys"));
    assert.equal(hcCalls.find((call) => call[0] === "keys")?.[1], chat.terminal);
  });
});

describe("a draw the store never asks for", () => {
  it("follows a click on the Steer and Queue switch, which changes nothing the store reports", async () => {
    const chat = await openChat("working");
    await quiet(chat);
    const before = chat.cx.notifies;
    click(chat, "Queue");
    await drawnUntil(chat.view, chat.cx, () => chat.cx.notifies > before);
    assert.ok(chat.cx.notifies > before, "the click asked for no draw");
  });

  it("follows a click on a chip's x", async () => {
    const chat = await openChat();
    const body = findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "chat-card-body");
    handlerOf(body, "on_drop")({ paths: ["/work/notes.txt"] }, chat.cx);
    await drawnUntil(chat.view, chat.cx, () => works(drawn(chat.view, chat.cx), "Remove notes.txt"));
    await quiet(chat);
    const before = chat.cx.notifies;
    click(chat, "Remove notes.txt");
    await drawnUntil(chat.view, chat.cx, () => chat.cx.notifies > before);
    assert.ok(chat.cx.notifies > before, "the click asked for no draw");
  });
});

describe("the guards of the card's actions", () => {
  /** A second pane on a terminal whose draft the first pane holds, still before its session reported a conversation. */
  async function paneWithoutConversation(): Promise<Chat> {
    const first = await openChat("working");
    type(first, "hello");
    const second = begin(first.terminal);
    layOut(second.view, second.cx);
    return second;
  }

  it("sends nothing on Enter or a paste while the pane has no conversation", async () => {
    const pane = await paneWithoutConversation();
    enter(pane);
    fieldOf(pane).handlers.get("paste_other")?.({}, pane.cx);
    await drawnUntil(pane.view, pane.cx, () => sends().length > 0, 10);
    assert.deepEqual(sends(), []);
    assert.equal(
      hcCalls.some((call) => call[0] === "keys"),
      false,
    );
    // The same Enter, once the conversation is drawn, does send: the refusal above was the missing conversation's.
    await opened(pane);
    enter(pane);
    await drawnUntil(pane.view, pane.cx, () => sends().length > 0);
    assert.deepEqual(sends(), [["send", pane.terminal, "--", "hello"]]);
  });

  it("still stops the turn on Esc while the pane has no conversation", async () => {
    const pane = await paneWithoutConversation();
    escape(pane);
    await drawnUntil(pane.view, pane.cx, () => interrupts().length > 0);
    assert.deepEqual(interrupts(), [["interrupt", pane.terminal]]);
  });
});

describe("the terminal an action acts on", () => {
  it("is the field's terminal once the field holds a draft, though the card no longer shows that terminal", async () => {
    const chat = await openChat("working");
    // The terminal leaves the app's list, yet a pane still reports it working: only the field remembers its address.
    listTerminals([]);
    listedPanes.push({
      pane: "p1",
      terminal: chat.terminal,
      tab: "tab",
      focused: false,
      status: "working",
      mod: "other",
    });
    drawn(chat.view, chat.cx);
    escape(chat);
    await drawnUntil(chat.view, chat.cx, () => interrupts().length > 0);
    assert.deepEqual(interrupts(), [["interrupt", chat.terminal]]);
  });

  it("is the card's terminal before the field has taken a draft", async () => {
    const terminal = freshTerminal();
    listTerminals([terminal], "working");
    const chat = begin(terminal);
    layOut(chat.view, chat.cx);
    escape(chat);
    await drawnUntil(chat.view, chat.cx, () => interrupts().length > 0);
    assert.deepEqual(interrupts(), [["interrupt", terminal]]);
  });
});

describe("the field after a send", () => {
  it("is emptied once the send worked", async () => {
    const chat = await openChat();
    type(chat, "hello");
    enter(chat);
    await drawnUntil(chat.view, chat.cx, () => fieldOf(chat).text === "");
    assert.equal(fieldOf(chat).text, "");
    assert.equal(fieldOf(chat).sets.at(-1), "");
  });

  it("keeps what was typed while the send was on its way", async () => {
    const chat = await openChat();
    const release = holdSends();
    afterTest(release);
    type(chat, "hello");
    enter(chat);
    await drawnUntil(chat.view, chat.cx, () => sends().length > 0);
    type(chat, "hello and more");
    const setsBefore = fieldOf(chat).sets.length;
    release();
    await drawnUntil(chat.view, chat.cx, () => false, 10);
    assert.equal(sends().length, 1);
    assert.equal(fieldOf(chat).text, "hello and more");
    assert.equal(fieldOf(chat).sets.length, setsBefore);
  });
});

describe("a send that does not answer", () => {
  it("keeps the card disabled with no notice and no log line, however long the draws go on", async () => {
    const chat = await openChat();
    afterTest(holdSends());
    type(chat, "hello");
    click(chat, "Send");
    await drawnUntil(chat.view, chat.cx, () => false, 40);
    assert.equal(sends().length, 1);
    assert.equal(works(drawn(chat.view, chat.cx), "Send"), false);
    assert.deepEqual(notices, []);
    assert.equal(files.size, 0);
  });

  it("settles in another pane when the pane that pressed closed first", async () => {
    const first = await openChat();
    type(first, "hello");
    const second = await opened(begin(first.terminal));
    const release = holdSends({ code: 1, stdout: "", stderr: "the terminal refused it" });
    afterTest(release);
    enter(first);
    await drawnUntil(second.view, second.cx, () => !works(drawn(second.view, second.cx), "Send"));
    assert.equal(works(drawn(second.view, second.cx), "Send"), false, "the other pane shows the send in flight");
    first.view.close(first.cx);
    release();
    await drawnUntil(second.view, second.cx, () => works(drawn(second.view, second.cx), "Send"));
    assert.equal(works(drawn(second.view, second.cx), "Send"), true, "the other pane stays disabled for ever");
  });
});
