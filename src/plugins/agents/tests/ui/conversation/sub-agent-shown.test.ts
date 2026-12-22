// Which sub-agent the mounted chat view shows and what that asks of it: choosing one, choosing it again, leaving it, a
// pane opened for one alone, the view following the sub-agent's newest row, and the draws each of these takes.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { findNode, type ElementNode } from "@herdr-ade/view-program/testing";
import {
  drawn,
  drawnFor,
  drawnUntil,
  earlier,
  fields,
  holderOf,
  keyboard,
  layOut,
  listTerminals,
  resetBench,
  start,
  subAgentTranscript,
  transcript,
} from "./bench-mounted.ts";
import { takeKeyboard } from "./bench-events.ts";
import { asksOver, click, escape, fieldOf, freshTerminal, idOf, quiet, says, works, type Chat } from "./card-driver.ts";
import { longTranscript } from "./long-transcript.ts";
import { hasCard, keyboardOnView, shownType, subAgentShown, withSubAgentOpen, type Place } from "./sub-agent-driver.ts";
import { transcriptWithSubAgent } from "./sub-agent-transcript.ts";

afterEach(resetBench);

const WRITER_ENTRY = "Show writer: write the parser's tests";
const REVIEWER_ENTRY = "Show reviewer: review the parser";
/** How long a press is given to reach the chat and the field it remakes. */
const SETTLE_MS = 600;

/** Takes the keyboard off the chat, whose field hears the blur, so that what gives it back is seen. */
function keyboardElsewhere(): void {
  takeKeyboard({});
}

/** Whether the keyboard is where the layout puts it while a sub-agent shows: the card's field, or the view in place of the pane. */
const keyboardWhereTheLayoutPutsIt = (chat: Chat, place: Place): boolean =>
  place === "pane" ? keyboardOnView(chat) : hasCard(chat) && keyboard.holder === holderOf(fieldOf(chat));

/** A chat that shows the main conversation of an agent that works and has started two sub-agents. */
async function withSubAgentsListed(place: Place): Promise<Chat> {
  const chat = await withSubAgentOpen(place, 2);
  await quiet(chat);
  click(chat, "Back to main");
  await drawnUntil(chat.view, chat.cx, () => !subAgentShown(chat));
  await quiet(chat);
  return chat;
}

for (const place of ["chat", "pane"] as const)
  describe(`choosing a sub-agent from the list, shown ${place === "chat" ? "in the chat" : "in place of the pane"}`, () => {
    it("shows its conversation and gives the keyboard where the layout puts it", async () => {
      const chat = await withSubAgentsListed(place);
      keyboardElsewhere();
      click(chat, REVIEWER_ENTRY);
      await drawnUntil(chat.view, chat.cx, () => shownType(chat) === "reviewer");
      await quiet(chat);
      assert.equal(shownType(chat), "reviewer");
      assert.equal(keyboardWhereTheLayoutPutsIt(chat, place), true);
    });

    it("does nothing when the one shown is chosen again", async () => {
      const chat = await withSubAgentOpen(place, 2);
      await quiet(chat);
      keyboardElsewhere();
      const elsewhere = keyboard.holder;
      assert.equal(await asksOver(chat, SETTLE_MS, () => click(chat, WRITER_ENTRY)), 0);
      assert.equal(keyboard.holder, elsewhere);
      assert.equal(shownType(chat), "writer");
    });

    it("asks for a draw for the choice and one for each change of the field that follows", async () => {
      const chat = await withSubAgentsListed(place);
      assert.equal(await asksOver(chat, SETTLE_MS, () => click(chat, REVIEWER_ENTRY)), place === "chat" ? 2 : 3);
      assert.equal(shownType(chat), "reviewer");
    });

    it("gives the main conversation back on leaving, in as many draws as the layout takes", async () => {
      const chat = await withSubAgentOpen(place, 2);
      await quiet(chat);
      assert.equal(await asksOver(chat, SETTLE_MS, () => click(chat, "Back to main")), place === "chat" ? 2 : 4);
      assert.equal(subAgentShown(chat), false);
      assert.equal(hasCard(chat), true);
    });

    it("asks for no draw over two seconds while the sub-agent runs with nothing new", async () => {
      const chat = await withSubAgentOpen(place);
      await quiet(chat);
      assert.equal(await asksOver(chat, 2000), 0);
      assert.equal(shownType(chat), "reviewer");
    });
  });

/** A chat pane opened for one sub-agent, as Open in pane does, drawn until it is laid out. */
function pinnedPane(callId: string): Chat {
  const terminal = freshTerminal();
  listTerminals([terminal], "working");
  const from = fields.length;
  const chat = { ...start({ terminal, subAgent: callId }), terminal, from };
  layOut(chat.view, chat.cx);
  return chat;
}

describe("a pane opened for a sub-agent", () => {
  it("shows that sub-agent alone, with no card, no list and no way back", async () => {
    transcript.lines = transcriptWithSubAgent(2, 2);
    const chat = pinnedPane("toolu_agent_1");
    await drawnUntil(chat.view, chat.cx, () => shownType(chat) === "reviewer");
    await quiet(chat);
    const tree = drawn(chat.view, chat.cx);
    assert.equal(shownType(chat), "reviewer");
    assert.equal(hasCard(chat), false);
    assert.equal(subAgentShown(chat), false);
    assert.equal(works(tree, WRITER_ENTRY), false);
  });

  it("ignores a choice of another sub-agent, from a row of its conversation or by Esc", async () => {
    transcript.lines = transcriptWithSubAgent(2, 2);
    subAgentTranscript.lines = transcriptWithSubAgent(1, 2);
    const chat = pinnedPane("toolu_agent_1");
    const other = "Open sub-agent writer: write the parser's tests";
    await drawnUntil(chat.view, chat.cx, () => works(drawn(chat.view, chat.cx), other));
    await quiet(chat);
    keyboardElsewhere();
    const elsewhere = keyboard.holder;
    assert.equal(await asksOver(chat, SETTLE_MS, () => click(chat, other)), 0);
    assert.equal(keyboard.holder, elsewhere);
    assert.equal(shownType(chat), "reviewer");
    escape(chat);
    await quiet(chat);
    assert.equal(shownType(chat), "reviewer");
  });

  it("asks for earlier pages until the start is read, then says the sub-agent is not there", async () => {
    const lines = longTranscript(3);
    transcript.lines = lines.slice(14);
    earlier.pages = [lines.slice(7, 14), lines.slice(0, 7)];
    const chat = pinnedPane("toolu_agent_9");
    const missing = (): boolean => says(drawn(chat.view, chat.cx), "This sub-agent is not in the conversation");
    await drawnUntil(chat.view, chat.cx, missing);
    assert.equal(earlier.asks, 3);
    await drawnFor(chat.view, chat.cx, 60);
    assert.equal(earlier.asks, 3);
    assert.equal(missing(), true);
  });
});

/** Every `scroll_to_item` the sub-agent's scroll area was asked for, in order. */
function subAgentScrolls(chat: Chat): number[] {
  const area: ElementNode | undefined = findNode(
    drawn(chat.view, chat.cx),
    (node) => idOf(node) === "chat-sub-agent-scroll",
  );
  const handle = area?.calls.find((call) => call.name === "track_scroll")?.args[0] as { scrolls: number[] } | undefined;
  assert.ok(handle !== undefined, "no sub-agent's scroll area is drawn");
  return handle.scrolls;
}

/** A chat showing the reviewer, whose own transcript holds the first turn without its closing reply. */
async function withSubAgentTranscript(): Promise<Chat> {
  subAgentTranscript.lines = longTranscript(2).slice(0, 6);
  const chat = await withSubAgentOpen("chat");
  await quiet(chat);
  return chat;
}

describe("the view of a sub-agent whose conversation grows", () => {
  it("follows the newest row when turns are added, and not when a turn only grows", async () => {
    const chat = await withSubAgentTranscript();
    const scrolls = subAgentScrolls(chat);
    const before = scrolls.length;
    const lines = longTranscript(2);

    assert.equal(await asksOver(chat, 1500, () => (subAgentTranscript.arriving = lines.slice(6, 7))), 1);
    assert.equal(scrolls.length, before);

    assert.equal(await asksOver(chat, 1500, () => (subAgentTranscript.arriving = lines.slice(7))), 1);
    assert.equal(scrolls.length, before + 1);
    assert.ok((scrolls.at(-1) ?? 0) > (scrolls.at(-2) ?? 0), "the area was not taken further down");
  });

  it("follows the newest row again when the sub-agent is opened again", async () => {
    const chat = await withSubAgentTranscript();
    const scrolls = subAgentScrolls(chat);
    const before = scrolls.length;
    click(chat, "Back to main");
    await quiet(chat);
    click(chat, REVIEWER_ENTRY);
    await quiet(chat);
    assert.equal(scrolls.length, before + 1);
  });
});
