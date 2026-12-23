// A field asked to be made again, for another placeholder, around a press that gives the chat's field the keyboard: the loop
// runs the command some time after the draw that asked for it, so what was true of the keyboard at that draw may not be
// true when it runs. Driven through the mounted chat view, where a press with no await after a draw reaches the chat before
// that draw's commands do.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { findNode } from "@herdr-ade/view-program/testing";
import type { RecordedField } from "./bench-base.ts";
import { drawn, fields, holderOf, keyboard, layout, listTerminals, resetBench, transcript } from "./bench-mounted.ts";
import { begin, click, fieldOf, freshTerminal, handlerOf, idOf, opened, quiet, type Chat } from "./card-driver.ts";
import { keyboardOnView, subAgentShown } from "./sub-agent-driver.ts";
import { transcriptWithSubAgent } from "./sub-agent-transcript.ts";

const { takeKeyboard } = await import("./bench-events.ts");

afterEach(resetBench);

/** Something else of the window that takes the keyboard from the chat. */
const elsewhere = {};

/** The entry of the sub-agents' list that opens the sub-agent. */
const ENTRY = "Show reviewer: review the parser";

/** The field's placeholder while the agent works. */
const STEERING = "Message Claude Code — Enter to steer, Ctrl+Enter to queue";

/** A chat at rest whose agent works and lists a sub-agent, which the layout shows in place of the pane. */
async function atRest(): Promise<Chat> {
  layout.options = { subagents_view: "pane" };
  const terminal = freshTerminal();
  listTerminals([terminal], "working");
  transcript.lines = transcriptWithSubAgent(2);
  const chat = await opened(begin(terminal));
  await quiet(chat);
  assert.equal(fieldOf(chat).placeholder, STEERING);
  return chat;
}

/** Esc as the sub-agent's view hears it, taken from the frame drawn now. */
function escapeOfTheView(chat: Chat): () => void {
  const view = findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "chat-sub-agent-pane");
  const call = view?.calls.find(
    (candidate) => candidate.name === "on_action" && candidate.args[0] === "chat-sub-agent-list.escape",
  );
  assert.ok(call !== undefined, "the sub-agent's view listens to no Esc");
  const handler = handlerOf({ ...view!, calls: [call] }, "on_action");
  return () => handler({}, chat.cx);
}

/** A chat where the sub-agent was chosen and the press back made, with the field asked to be made again and still not. */
type Held = { readonly chat: Chat; readonly field: RecordedField };

/** The draw after the choice asks for the field made again for the viewing line, and the click comes before it runs. */
async function clickedBack(beforeThePress: (field: RecordedField) => void): Promise<Held> {
  const chat = await atRest();
  click(chat, ENTRY);
  drawn(chat.view, chat.cx);
  assert.equal(subAgentShown(chat), true, "the press on the list's entry opened no sub-agent");
  const field = fieldOf(chat);
  assert.equal(field.released, false, "the field was made again before the press");
  beforeThePress(field);
  click(chat, "Back to main");
  return { chat, field };
}

/**
 * Esc reaches the sub-agent's view, with the listeners of the frame it was last drawn in, before the draw that follows
 * the choice: what Esc asks for waits for that draw, which also asks for the field made again, and both run after it. A
 * person's Esc comes from the frame on screen; this order is the test's way to have a give and a remake run in one flush.
 */
async function escaped(beforeThePress: (field: RecordedField) => void): Promise<Held> {
  const chat = await atRest();
  click(chat, ENTRY);
  await quiet(chat);
  const escape = escapeOfTheView(chat);
  click(chat, "Back to main");
  await quiet(chat);
  assert.equal(fieldOf(chat).placeholder, STEERING);
  const field = fieldOf(chat);
  beforeThePress(field);
  click(chat, ENTRY);
  escape();
  drawn(chat.view, chat.cx);
  assert.equal(keyboardOnView(chat), true, "Esc gave the keyboard back before the draw's commands could run");
  return { chat, field };
}

/** Draws until the chat is still, once the command that was held is checked to be still waiting. */
async function runTheHeld({ chat, field }: Held): Promise<void> {
  assert.equal(field.released, false, "the field was made again before the press");
  const made = fields.length;
  await quiet(chat);
  const remade = fields[made];
  assert.ok(remade !== undefined, "no field was made after the press");
  assert.notEqual(remade.placeholder, STEERING, "the command asked while the sub-agent was viewed did not run");
}

/** Has something else take the keyboard as soon as the field says it got it. */
function takenAsItLands(field: RecordedField): void {
  const gained = field.handlers.get("focus");
  assert.ok(gained !== undefined, "the field listens to no focus");
  field.handlers.set("focus", (event, cx) => {
    gained(event, cx);
    takeKeyboard(elsewhere);
  });
}

const BACK = [
  { by: "a click on Back to main", press: clickedBack },
  { by: "an Esc heard by the view's frame of an earlier visit", press: escaped },
] as const;

describe("a field asked to be made again around a press that returns from a sub-agent in place of the pane", () => {
  for (const { by, press } of BACK) {
    it(`has the keyboard on the field the chat draws after ${by}`, async () => {
      const held = await press(() => undefined);
      await runTheHeld(held);
      assert.equal(fieldOf(held.chat).placeholder, STEERING);
      assert.equal(keyboard.holder, holderOf(fieldOf(held.chat)), "the keyboard is not on the field the chat draws");
    });

    it(`leaves the keyboard where it was taken after ${by}, before the field is made again`, async () => {
      const held = await press(takenAsItLands);
      await runTheHeld(held);
      assert.equal(fieldOf(held.chat).placeholder, STEERING);
      assert.equal(keyboard.holder, elsewhere, "the chat took the keyboard back");
    });
  }
});
