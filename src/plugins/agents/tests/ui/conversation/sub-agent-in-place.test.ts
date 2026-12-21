// A sub-agent's conversation shown in place of the chat pane, driven through the mounted chat view: no input card, the
// list at the foot, and Esc giving the main conversation and its card back, as it does for the conversation shown in the
// chat.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { findNode } from "@herdr-ade/view-program/testing";
import { drawn, drawnUntil, keyboard, layout, listTerminals, resetBench, transcript } from "./bench-mounted.ts";
import { begin, escape, freshTerminal, idOf, listKey, opened, works, type Chat } from "./card-driver.ts";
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

/** A chat whose agent works and has started a sub-agent, with that sub-agent's conversation opened where the layout says. */
async function withSubAgentOpen(place: Place): Promise<Chat> {
  layout.options = { subagents_view: place };
  const terminal = freshTerminal();
  listTerminals([terminal], "working");
  transcript.lines = transcriptWithSubAgent(2);
  const chat = await opened(begin(terminal));
  listKey(chat, "down");
  listKey(chat, "enter");
  await drawnUntil(chat.view, chat.cx, () => subAgentShown(chat));
  assert.equal(subAgentShown(chat), true, "Enter on the highlighted entry opened no sub-agent");
  return chat;
}

describe("Esc in a sub-agent's conversation", () => {
  it("shown in the chat gives the main conversation back", async () => {
    const chat = await withSubAgentOpen("chat");
    assert.equal(hasCard(chat), true);
    escape(chat);
    await drawnUntil(chat.view, chat.cx, () => !subAgentShown(chat));
    assert.equal(subAgentShown(chat), false);
  });

  it("shown in place of the pane gives the main conversation and its card back", async () => {
    const chat = await withSubAgentOpen("pane");
    assert.equal(hasCard(chat), false, "the sub-agent's view kept the input card");
    await drawnUntil(chat.view, chat.cx, () => false, 10);
    assert.equal(keyboardOnView(chat), true, "the keyboard is not on the sub-agent's view, so Esc never reaches it");
    listKey(chat, "escape");
    await drawnUntil(chat.view, chat.cx, () => !subAgentShown(chat));
    assert.equal(subAgentShown(chat), false);
    assert.equal(hasCard(chat), true);
  });
});
