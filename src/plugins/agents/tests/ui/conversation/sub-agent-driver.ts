// What a test reads of a sub-agent's conversation shown by the mounted chat view, and how it opens one from the list.
import assert from "node:assert/strict";
import { findNode } from "@herdr-ade/view-program/testing";
import { drawn, drawnUntil, keyboard, layout, listTerminals, transcript } from "./bench-mounted.ts";
import { begin, freshTerminal, idOf, listKey, opened, quiet, says, works, type Chat } from "./card-driver.ts";
import { transcriptWithSubAgent } from "./sub-agent-transcript.ts";

export type Place = "chat" | "pane";

/** Whether the chat draws the input card. */
export const hasCard = (chat: Chat): boolean =>
  findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "chat-card") !== undefined;

/** Whether the chat shows a sub-agent's conversation, which has the way back to the main one in its header. */
export const subAgentShown = (chat: Chat): boolean => works(drawn(chat.view, chat.cx), "Back to main");

/** Whether the keyboard is on the sub-agent's view in place of the pane, whose keys are the only way back there: no field is drawn. */
export const keyboardOnView = (chat: Chat): boolean => {
  const view = findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "chat-sub-agent-pane");
  return view?.calls.some((call) => call.name === "track_focus" && call.args[0] === keyboard.holder) === true;
};

/** The type of the sub-agent whose conversation is shown, read from the header of its view; undefined while none is. */
export function shownType(chat: Chat): string | undefined {
  const header = findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "sub-agent-header");
  return header === undefined ? undefined : ["reviewer", "writer"].find((type) => says(header, type));
}

/** A chat whose agent works and has started sub-agents, with the last one's conversation opened where the layout says. */
export async function withSubAgentOpen(place: Place, subAgents: 1 | 2 = 1): Promise<Chat> {
  layout.options = { subagents_view: place };
  const terminal = freshTerminal();
  listTerminals([terminal], "working");
  transcript.lines = transcriptWithSubAgent(2, subAgents);
  const chat = await opened(begin(terminal));
  // The chat has given its field the keyboard before the list's keys are pressed, as it has once a person clicked there.
  await quiet(chat);
  assert.equal(
    typeof keyboard.holder?.gained === "function" && hasCard(chat),
    true,
    "the card's field does not hold the keyboard before the sub-agent opens",
  );
  listKey(chat, "down");
  listKey(chat, "enter");
  await drawnUntil(chat.view, chat.cx, () => subAgentShown(chat));
  assert.equal(subAgentShown(chat), true, "Enter on the highlighted entry opened no sub-agent");
  return chat;
}
