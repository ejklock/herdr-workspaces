// A sub-agent's conversation shown in place of the chat pane, driven through the mounted chat view: no input card, the
// list at the foot, and Esc giving the main conversation and its card back, as it does for the conversation shown in the
// chat.
//
// The bench models Herdr's keyboard only in part: a focus handle takes the keyboard only while an element drawn in the
// latest draw tracks it (`bench-context.ts`), and Esc below reaches the chat only from the element that holds the keyboard
// (`escapeFromKeyboard`). It does not model Herdr's focus events (a blur of an element that left the tree), key bindings
// or the order of the window's frames, so the real app's Esc is proved in the Docker harness's `herdr` mode.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { findNode } from "@herdr-ade/view-program/testing";
import { drawn, drawnUntil, keyboard, layout, listTerminals, resetBench, transcript } from "./bench-mounted.ts";
import {
  begin,
  entryHighlighted,
  escape,
  freshTerminal,
  idOf,
  listKey,
  opened,
  quiet,
  says,
  works,
  type Chat,
} from "./card-driver.ts";
import { transcriptWithSubAgent } from "./sub-agent-transcript.ts";

afterEach(resetBench);

type Place = "chat" | "pane";

/** Whether the chat draws the input card. */
const hasCard = (chat: Chat): boolean =>
  findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "chat-card") !== undefined;

/** Whether the chat shows a sub-agent's conversation, which has the way back to the main one in its header. */
const subAgentShown = (chat: Chat): boolean => works(drawn(chat.view, chat.cx), "Back to main");

/** Whether the keyboard is on the sub-agent's view in place of the pane, whose keys are the only way back there: no field is drawn. */
const keyboardOnView = (chat: Chat): boolean => {
  const view = findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "chat-sub-agent-pane");
  return view?.calls.some((call) => call.name === "track_focus" && call.args[0] === keyboard.holder) === true;
};

/** Whether the keyboard is on the card's field and the field is drawn, which is where the keyboard reaches the chat's own Esc. */
const keyboardOnDrawnField = (chat: Chat): boolean => typeof keyboard.holder?.gained === "function" && hasCard(chat);

/** Esc from the element that holds the keyboard: the sub-agent's view takes it as the list's key, the card's field as a key down; the keyboard on nothing drawn reaches no handler. */
function escapeFromKeyboard(chat: Chat): void {
  if (keyboardOnView(chat)) listKey(chat, "escape");
  else if (keyboardOnDrawnField(chat)) escape(chat);
}

/** A chat whose agent works and has started sub-agents, with the last one's conversation opened where the layout says. */
async function withSubAgentOpen(place: Place, subAgents: 1 | 2 = 1): Promise<Chat> {
  layout.options = { subagents_view: place };
  const terminal = freshTerminal();
  listTerminals([terminal], "working");
  transcript.lines = transcriptWithSubAgent(2, subAgents);
  const chat = await opened(begin(terminal));
  // The chat has given its field the keyboard before the list's keys are pressed, as it has once a person clicked there.
  await quiet(chat);
  assert.equal(
    keyboardOnDrawnField(chat),
    true,
    "the card's field does not hold the keyboard before the sub-agent opens",
  );
  listKey(chat, "down");
  listKey(chat, "enter");
  await drawnUntil(chat.view, chat.cx, () => subAgentShown(chat));
  assert.equal(subAgentShown(chat), true, "Enter on the highlighted entry opened no sub-agent");
  return chat;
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

/** The type of the sub-agent whose conversation is shown, read from the header of its view; undefined while none is. */
function shownType(chat: Chat): string | undefined {
  const header = findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "sub-agent-header");
  return header === undefined ? undefined : ["reviewer", "writer"].find((type) => says(header, type));
}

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
