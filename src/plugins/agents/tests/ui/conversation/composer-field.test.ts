// The input card's text field on the mounted chat view: what it holds when a terminal is shown, what it says while empty,
// what Enter does in it, and what a press followed by typing does. The field is the bench's recording field, so a test
// reads the text it was set to, the keyboard it was given and whether it was let go.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { findNode, type ElementNode } from "@herdr-ade/view-program/testing";
import type { RecordedField } from "./bench-base.ts";
import {
  drawn,
  drawnOnce,
  drawnUntil,
  fields,
  holderOf,
  keyboard,
  listTerminals,
  resetBench,
} from "./bench-mounted.ts";
import {
  begin,
  click,
  enter,
  enterWithModifier,
  fieldOf,
  openChat,
  opened,
  quiet,
  sends,
  type,
  drawnWhole,
  says,
  works,
  type Chat,
  idOf,
} from "./card-driver.ts";
import { boundKeys } from "./bench-context.ts";

const { listedAgents, terminals } = await import("./bench-herdr.ts");

afterEach(resetBench);

const IDLE_PLACEHOLDER = "Ask anything. @ files, / commands";
const WORKING_PLACEHOLDER = "Message Claude Code — Enter to steer, Ctrl+Enter to queue";

/** Makes the app report the status for the chat's terminal and draws until the field says `placeholder`. */
async function becomes(chat: Chat, status: string, placeholder: string): Promise<void> {
  listTerminals([chat.terminal], status);
  await drawnUntil(chat.view, chat.cx, () => fieldOf(chat).placeholder === placeholder);
  assert.equal(fieldOf(chat).placeholder, placeholder);
}

/** Whether the card's status line says the agent works, whatever the field holds. */
const showsWorking = (tree: ElementNode): boolean =>
  findNode(tree, (node) => idOf(node) === "chat-card-status-working") !== undefined;

/** Makes the app report the status for the chat's terminal, draws once, and answers the field the chat made for it. */
async function remadeFor(chat: Chat, status: string): Promise<RecordedField> {
  const before = fieldOf(chat);
  listTerminals([chat.terminal], status);
  await drawnOnce(chat.view, chat.cx, () => fieldOf(chat) !== before);
  const made = fieldOf(chat);
  assert.notEqual(made, before, `the draw for ${status} did not make the field again`);
  return made;
}

describe("what the field holds when a terminal is shown", () => {
  it("is the draft the terminal keeps, typed in another pane before this one showed it", async () => {
    const first = await openChat();
    type(first, "kept for later");
    const second = await opened(begin(first.terminal));
    assert.equal(fieldOf(second).text, "kept for later");
  });

  it("is empty for a terminal nothing was typed for", async () => {
    const chat = await openChat();
    await quiet(chat);
    assert.equal(fieldOf(chat).text, "");
    assert.deepEqual(fieldOf(chat).sets, [""]);
  });
});

describe("what the field says while empty", () => {
  it("is the idle line while the agent is idle, and the steer line once the agent works", async () => {
    const chat = await openChat("idle");
    assert.equal(fieldOf(chat).placeholder, IDLE_PLACEHOLDER);
    await becomes(chat, "working", WORKING_PLACEHOLDER);
  });

  it("names the program the terminal runs now from the one draw that finds it changed", async () => {
    const chat = await openChat("working");
    await becomes(chat, "working", WORKING_PLACEHOLDER);
    const [row] = terminals();
    assert.ok(row !== undefined);
    row.program = { ...row.program, name: "Codex" };
    const named = "Message Codex — Enter to steer, Ctrl+Enter to queue";
    await drawnOnce(chat.view, chat.cx, () => fieldOf(chat).placeholder === named);
    assert.equal(fieldOf(chat).placeholder, named);
  });

  it("stays, in the same field, while the terminal is out of the app's list and its agent still reports a status", async () => {
    const chat = await openChat("working");
    listedAgents.push({ address: chat.terminal, status: "working", program: { name: "Claude Code" } } as never);
    await quiet(chat);
    const kept = fieldOf(chat);
    listTerminals([]);
    await quiet(chat);
    assert.equal(fieldOf(chat), kept);
    listTerminals([chat.terminal], "working");
    await quiet(chat);
    assert.equal(fieldOf(chat), kept);
  });

  it("is made again for a new line, and lets go of the field it replaces", async () => {
    const chat = await openChat("idle");
    const old = fieldOf(chat);
    await becomes(chat, "working", WORKING_PLACEHOLDER);
    assert.equal(old.released, true);
    assert.notEqual(fieldOf(chat), old);
  });

  it("gives the new field the keyboard when the old one had it", async () => {
    const chat = await openChat("idle");
    fieldOf(chat).handlers.get("focus")?.({}, chat.cx);
    await becomes(chat, "working", WORKING_PLACEHOLDER);
    assert.ok(fieldOf(chat).focuses >= 1, "the field that replaced the focused one has no keyboard");
  });

  it("leaves the new field without the keyboard when the old one had lost it", async () => {
    const chat = await openChat("idle");
    // The chat gives the field the keyboard once its conversation is drawn; the keyboard is lost after that.
    await drawnUntil(chat.view, chat.cx, () => fieldOf(chat).focuses > 0);
    fieldOf(chat).handlers.get("blur")?.({}, chat.cx);
    await becomes(chat, "working", WORKING_PLACEHOLDER);
    await quiet(chat);
    assert.equal(fieldOf(chat).focuses, 0);
  });

  it("leaves the new field without the keyboard when it went elsewhere between the draw that read the new line and the field being made again", async () => {
    const chat = await openChat("idle");
    await drawnUntil(chat.view, chat.cx, () => fieldOf(chat).focuses > 0);
    const old = fieldOf(chat);
    // Herdr moves the keyboard after that draw and tells the old field it lost it; the chat's own record of the field's
    // keyboard still says it has it when the field is made again.
    const elsewhere = { focus: () => undefined };
    listTerminals([chat.terminal], "working");
    chat.view.render(chat.cx);
    keyboard.holder = elsewhere;
    old.handlers.get("blur")?.({}, chat.cx);
    await drawnUntil(chat.view, chat.cx, () => fieldOf(chat).placeholder === WORKING_PLACEHOLDER);
    assert.equal(fieldOf(chat).placeholder, WORKING_PLACEHOLDER);
    await quiet(chat);
    assert.equal(fieldOf(chat).focuses, 0, "the field made again took the keyboard from what holds it");
    assert.equal(keyboard.holder, elsewhere);
  });

  it("keeps the keyboard through two remakes that come before the focus event of the first new field", async () => {
    const chat = await openChat("idle");
    await drawnUntil(chat.view, chat.cx, () => fieldOf(chat).focuses > 0);
    keyboard.focusIsLate = true;
    const second = await remadeFor(chat, "working");
    const third = await remadeFor(chat, "idle");
    assert.equal(second.focuses, 1, "the first remake did not give its field the keyboard");
    assert.equal(third.focuses, 1, "the second remake did not give its field the keyboard");
    assert.equal(keyboard.holder, holderOf(third));
  });

  it("takes the keyboard for neither of two remakes that come before the focus event, once it went elsewhere", async () => {
    const chat = await openChat("idle");
    await drawnUntil(chat.view, chat.cx, () => fieldOf(chat).focuses > 0);
    keyboard.focusIsLate = true;
    const first = fieldOf(chat);
    const elsewhere = { focus: () => undefined };
    listTerminals([chat.terminal], "working");
    chat.view.render(chat.cx);
    keyboard.holder = elsewhere;
    first.handlers.get("blur")?.({}, chat.cx);
    await drawnUntil(chat.view, chat.cx, () => fieldOf(chat).placeholder === WORKING_PLACEHOLDER);
    const second = fieldOf(chat);
    const third = await remadeFor(chat, "idle");
    assert.notEqual(third, second);
    await quiet(chat);
    assert.equal(second.focuses + third.focuses, 0, "a field made again took the keyboard from what holds it");
    assert.equal(keyboard.holder, elsewhere);
  });

  it("ignores a blur that a field already replaced delivers, so the field in use keeps the keyboard through the next remake", async () => {
    const chat = await openChat("idle");
    await drawnUntil(chat.view, chat.cx, () => fieldOf(chat).focuses > 0);
    const first = fieldOf(chat);
    const second = await remadeFor(chat, "working");
    first.handlers.get("blur")?.({}, chat.cx);
    const third = await remadeFor(chat, "idle");
    assert.equal(second.focuses, 1);
    assert.equal(third.focuses, 1, "a blur from a field already replaced took the keyboard from the next remake");
    assert.equal(keyboard.holder, holderOf(third));
  });

  it("ignores a focus that a field already replaced delivers, so the next remake still leaves the keyboard where it went", async () => {
    const chat = await openChat("idle");
    await drawnUntil(chat.view, chat.cx, () => fieldOf(chat).focuses > 0);
    const first = fieldOf(chat);
    const elsewhere = { focus: () => undefined };
    keyboard.holder = elsewhere;
    first.handlers.get("blur")?.({}, chat.cx);
    const second = await remadeFor(chat, "working");
    first.handlers.get("focus")?.({}, chat.cx);
    const third = await remadeFor(chat, "idle");
    await quiet(chat);
    assert.equal(
      second.focuses + third.focuses,
      0,
      "a focus from a field already replaced gave the next remake the keyboard",
    );
    assert.equal(keyboard.holder, elsewhere);
  });

  it("follows the blur and the focus of the field in use", async () => {
    const chat = await openChat("idle");
    await drawnUntil(chat.view, chat.cx, () => fieldOf(chat).focuses > 0);
    const lost = await remadeFor(chat, "working");
    lost.handlers.get("blur")?.({}, chat.cx);
    const afterBlur = await remadeFor(chat, "idle");
    await quiet(chat);
    assert.equal(afterBlur.focuses, 0, "the blur of the field in use did not count");
    afterBlur.handlers.get("focus")?.({}, chat.cx);
    const afterFocus = await remadeFor(chat, "working");
    assert.equal(afterFocus.focuses, 1, "the focus of the field in use did not count");
  });

  it("keeps the field that holds text, and makes the new line once it is emptied", async () => {
    const chat = await openChat("idle");
    type(chat, "half a thought");
    const kept = fieldOf(chat);
    listTerminals([chat.terminal], "working");
    await drawnUntil(chat.view, chat.cx, () => showsWorking(drawn(chat.view, chat.cx)));
    await quiet(chat);
    assert.equal(fieldOf(chat), kept);
    assert.equal(kept.released, false);
    assert.equal(kept.placeholder, IDLE_PLACEHOLDER);
    type(chat, "");
    await drawnUntil(chat.view, chat.cx, () => fieldOf(chat).placeholder === WORKING_PLACEHOLDER);
    assert.equal(fieldOf(chat).placeholder, WORKING_PLACEHOLDER);
  });
});

describe("Enter in the field", () => {
  it("is the card's before it is the field's, so no line break is put in, and Shift and Enter stays the field's", () => {
    const enters = boundKeys.filter(
      ({ context, keystroke }) => context.endsWith("> Input") && keystroke.endsWith("enter"),
    );
    assert.deepEqual(
      enters.filter(({ context }) => context.startsWith("ChatCardField")).map(({ keystroke }) => keystroke),
      ["enter", "ctrl-enter"],
    );
    // The later of two live bindings of one key wins, so an open menu or list takes Enter before the card.
    assert.equal(enters[0]?.context, "ChatCardField > Input");
  });

  it("empties the field and shows the message before the send ends", async () => {
    const chat = await openChat();
    type(chat, "hello");
    enter(chat);
    await drawnUntil(chat.view, chat.cx, () => fieldOf(chat).text === "");
    assert.equal(fieldOf(chat).text, "");
    assert.ok(says(drawnWhole(chat), "hello"), "the message is not in the conversation");
    await drawnUntil(chat.view, chat.cx, () => sends().length > 0);
    await quiet(chat);
    assert.deepEqual(sends(), [["send", chat.terminal, "--", "hello"]]);
  });
});

describe("a press followed by typing before its command runs", () => {
  it("sends the text of the Enter, leaves what was typed since in the field, and sends that on the next Enter", async () => {
    const chat = await openChat();
    type(chat, "hello");
    enter(chat);
    type(chat, "hello and more");
    await quiet(chat);
    assert.deepEqual(sends(), [["send", chat.terminal, "--", "hello"]]);
    assert.equal(fieldOf(chat).text, " and more");
    assert.equal(works(drawn(chat.view, chat.cx), "Send"), true);
    enter(chat);
    await drawnUntil(chat.view, chat.cx, () => sends().length > 1);
    await quiet(chat);
    assert.deepEqual(sends().slice(1), [["send", chat.terminal, "--", " and more"]]);
  });

  it("sends the text of the Send button's press, leaves what was typed since in the field, and keeps the button working", async () => {
    const chat = await openChat();
    type(chat, "hello");
    click(chat, "Send");
    type(chat, "hello and more");
    await quiet(chat);
    assert.deepEqual(sends(), [["send", chat.terminal, "--", "hello"]]);
    assert.equal(fieldOf(chat).text, " and more");
    assert.equal(works(drawn(chat.view, chat.cx), "Send"), true);
  });

  it("queues the text of Cmd or Ctrl and Enter while the agent works, and leaves what was typed since in the field", async () => {
    const chat = await openChat("working");
    type(chat, "later");
    enterWithModifier(chat);
    type(chat, "later and more");
    await quiet(chat);
    assert.equal(works(drawn(chat.view, chat.cx), "Send now"), true);
    assert.deepEqual(sends(), []);
    assert.equal(fieldOf(chat).text, " and more");
  });

  it("switches the card's Send off from the press, before the store has started the send", async () => {
    const chat = await openChat();
    type(chat, "hello");
    click(chat, "Send");
    assert.equal(works(drawn(chat.view, chat.cx), "Send"), false);
  });
});

describe("the fields the chat made", () => {
  it("are all let go of but the one in use after the chat remade its field", async () => {
    const chat = await openChat("idle");
    await becomes(chat, "working", WORKING_PLACEHOLDER);
    await quiet(chat);
    const live = fields
      .slice(chat.from)
      .filter((field) => !field.released && !field.placeholder.startsWith("Type your own"));
    assert.equal(live.length, 1);
  });
});
