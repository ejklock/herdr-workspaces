// The list of sub-agents under the input card, driven through the mounted chat: folded to one line until the person
// unfolds it, unfolded while the keys highlight an entry, and scrolled so that the entry highlighted is in sight.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { findNode, type ElementNode } from "@herdr-ade/view-program/testing";
import { drawn, drawnUntil, layout, listTerminals, resetBench, transcript } from "./bench-mounted.ts";
import {
  begin,
  click,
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
import { shownType } from "./sub-agent-driver.ts";
import { transcriptWithSubAgent } from "./sub-agent-transcript.ts";

afterEach(resetBench);

const REVIEWER = "Show reviewer: review the parser";
const WRITER = "Show writer: write the parser's tests";
const ENTRIES = ["Show main", REVIEWER, WRITER];

/** A chat at rest whose agent works and has started two sub-agents. */
async function listing(): Promise<Chat> {
  layout.options = { subagents_view: "chat" };
  const terminal = freshTerminal();
  listTerminals([terminal], "working");
  transcript.lines = transcriptWithSubAgent(2, 2);
  const chat = await opened(begin(terminal), "folded");
  await quiet(chat);
  return chat;
}

const listNode = (chat: Chat): ElementNode | undefined =>
  findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "sub-agent-list");

/** The entries the list draws, by their labels. */
function entries(chat: Chat): string[] {
  const tree = drawn(chat.view, chat.cx);
  const highlighted = entryHighlighted(chat);
  return ENTRIES.filter((label) => label === highlighted || works(tree, label));
}

/** The area that holds the entries. */
const entriesArea = (chat: Chat): ElementNode | undefined =>
  findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "sub-agent-list-entries");

/** The entries the list's scroll area was asked to show, in order, by their place in the list. */
function scrolledTo(chat: Chat): readonly number[] {
  const area = entriesArea(chat);
  const handle = area?.calls.find((call) => call.name === "track_scroll")?.args[0];
  assert.ok(handle !== undefined, "the entries are in no area that scrolls");
  return (handle as { scrolls: readonly number[] }).scrolls;
}

describe("the list of sub-agents under the card", () => {
  it("is one line with how many run until it is unfolded, and again once it is folded", async () => {
    const chat = await listing();
    assert.deepEqual(entries(chat), []);
    const line = listNode(chat);
    assert.ok(line !== undefined && says(line, "Sub-agents") && says(line, "2 running"));

    click(chat, "Show sub-agents");
    await quiet(chat);
    assert.deepEqual(entries(chat), ENTRIES);

    click(chat, "Hide sub-agents");
    await quiet(chat);
    assert.deepEqual(entries(chat), []);
  });

  it("unfolds while the keys highlight an entry, and folds as Esc clears the highlight", async () => {
    const chat = await listing();
    listKey(chat, "down");
    await quiet(chat);
    assert.equal(entryHighlighted(chat), WRITER);
    assert.deepEqual(entries(chat), ENTRIES);
    escape(chat);
    await quiet(chat);
    assert.deepEqual(entries(chat), []);
  });

  it("folds at a click while an entry is highlighted, and highlights none", async () => {
    const chat = await listing();
    listKey(chat, "down");
    await quiet(chat);
    click(chat, "Hide sub-agents");
    await quiet(chat);
    assert.deepEqual(entries(chat), []);
    assert.equal(entryHighlighted(chat), undefined);
  });

  it("stays unfolded, with the sub-agent marked, when an entry is clicked", async () => {
    const chat = await listing();
    click(chat, "Show sub-agents");
    await quiet(chat);
    click(chat, REVIEWER);
    await drawnUntil(chat.view, chat.cx, () => shownType(chat) === "reviewer");
    await quiet(chat);
    assert.deepEqual(entries(chat), ENTRIES);
  });

  // Herdr scrolls an area whose height is set, and leaves one that only has a `max_h` still.
  it("holds its entries in an area as tall as they are, with its height set", async () => {
    const chat = await listing();
    click(chat, "Show sub-agents");
    await quiet(chat);
    const calls = entriesArea(chat)?.calls ?? [];
    assert.deepEqual(calls.find((call) => call.name === "h")?.args, [3 * 26 + 2 * 2]);
    assert.ok(!calls.some((call) => call.name === "max_h"));
  });

  it("opens at its newest entry and then follows the highlight, once for each move", async () => {
    const chat = await listing();
    click(chat, "Show sub-agents");
    await quiet(chat);
    assert.deepEqual(scrolledTo(chat), [2]);
    listKey(chat, "down");
    await quiet(chat);
    assert.deepEqual(scrolledTo(chat), [2, 2]);
    listKey(chat, "up");
    await quiet(chat);
    listKey(chat, "up");
    await quiet(chat);
    assert.deepEqual(scrolledTo(chat), [2, 2, 1, 0]);
    assert.equal(entryHighlighted(chat), "Show main");
  });
});
