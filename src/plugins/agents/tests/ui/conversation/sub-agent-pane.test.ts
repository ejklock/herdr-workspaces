// What the mounted chat view asks of the app for a sub-agent: the split that opens it in a pane beside this one, where its
// view is taken as its conversation is drawn, and what a pane opened for it asks while nothing is new.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { findNode, type ElementNode } from "@herdr-ade/view-program/testing";
import {
  drawn,
  drawnFor,
  drawnUntil,
  earlier,
  fields,
  files,
  layOut,
  listTerminals,
  refusal,
  resetBench,
  runs,
  start,
  subAgentTranscript,
  transcript,
} from "./bench-mounted.ts";
import { asksOver, click, freshTerminal, idOf, quiet, works, type Chat } from "./card-driver.ts";
import { longTranscript } from "./long-transcript.ts";
import { shownType, withSubAgentOpen } from "./sub-agent-driver.ts";
import { transcriptWithSubAgent } from "./sub-agent-transcript.ts";

afterEach(resetBench);

const OPEN = "Open in pane";
const LOG = "/home/app/logs/agents.log";

/** The split that opens the sub-agent beside the chat, for a chat of the terminal. */
const split = (terminal: string, subAgent: string) => ({
  name: "pane.split",
  args: { direction: "right", mod: "chat-view", props: { terminal, subAgent } },
});

describe("Open in pane", () => {
  it("splits a pane to the right with the terminal and the sub-agent in its props, once for each click", async () => {
    const chat = await withSubAgentOpen("chat");
    await quiet(chat);
    assert.equal(await asksOver(chat, 300, () => click(chat, OPEN)), 0);
    assert.deepEqual(runs, [split(chat.terminal, "toolu_agent_1")]);
    click(chat, OPEN);
    await quiet(chat);
    assert.deepEqual(runs, [split(chat.terminal, "toolu_agent_1"), split(chat.terminal, "toolu_agent_1")]);
  });

  it("is not offered, and nothing is split, by a chat with no terminal", async () => {
    transcript.lines = transcriptWithSubAgent(2, 1);
    const { view, cx } = start({});
    layOut(view, cx);
    await drawnFor(view, cx, 30);
    assert.equal(works(drawn(view, cx), OPEN), false);
    assert.deepEqual(runs, []);
  });

  it("leaves the chat as it was when the split fails, and writes why once", async () => {
    const chat = await withSubAgentOpen("chat");
    await quiet(chat);
    refusal.error = new Error("no room for a pane");
    assert.doesNotThrow(() => click(chat, OPEN));
    await drawnUntil(chat.view, chat.cx, () => files.has(LOG));
    assert.doesNotThrow(() => click(chat, OPEN));
    await quiet(chat);
    assert.equal(runs.length, 2);
    assert.equal(shownType(chat), "reviewer");
    assert.equal(works(drawn(chat.view, chat.cx), OPEN), true);
    assert.match(
      files.get(LOG) ?? "",
      /^\S+ chat-view: The command "subAgent\.openInPane" failed: Error: no room for a pane\n$/,
    );
  });
});

/** The index of the empty row under the sub-agent's conversation, and every index its area was taken to. */
function followed(chat: Chat): { bottom: number; scrolls: number[] } {
  const area: ElementNode | undefined = findNode(
    drawn(chat.view, chat.cx),
    (node) => idOf(node) === "chat-sub-agent-scroll",
  );
  assert.ok(area !== undefined, "no sub-agent's scroll area is drawn");
  const handle = area.calls.find((call) => call.name === "track_scroll")?.args[0] as { scrolls: number[] };
  const bottom = area.children.findIndex(
    (child) => typeof child !== "string" && idOf(child) === "chat-sub-agent-bottom",
  );
  return { bottom, scrolls: handle.scrolls };
}

describe("the row a sub-agent's view is taken to", () => {
  const cases = [
    { name: "its transcript is not read", lines: [] },
    { name: "its transcript is read", lines: longTranscript(2) },
  ];
  for (const row of cases)
    it(`is the empty row under a running sub-agent's conversation while ${row.name}`, async () => {
      subAgentTranscript.lines = row.lines;
      const chat = await withSubAgentOpen("chat");
      await quiet(chat);
      const { bottom, scrolls } = followed(chat);
      assert.ok(bottom > 0, "the empty row is not drawn under anything");
      assert.equal(scrolls.at(-1), bottom);
    });
});

/** A chat pane opened for the reviewer, as Open in pane does, with earlier turns of the conversation still to read. */
function pinnedPane(): Chat {
  const terminal = freshTerminal();
  listTerminals([terminal], "working");
  transcript.lines = transcriptWithSubAgent(2, 1);
  earlier.pages = [longTranscript(1)];
  const from = fields.length;
  return { ...start({ terminal, subAgent: "toolu_agent_1" }), terminal, from };
}

describe("a pane opened for a sub-agent, with nothing new", () => {
  it("asks for no draw and no earlier page over two seconds while its sub-agent is found", async () => {
    const chat = pinnedPane();
    layOut(chat.view, chat.cx);
    await drawnUntil(chat.view, chat.cx, () => shownType(chat) === "reviewer");
    await quiet(chat);
    assert.equal(await asksOver(chat, 2000), 0);
    assert.equal(earlier.asks, 0);
    assert.equal(shownType(chat), "reviewer");
  });

  it("asks for no draw and no earlier page while it is not laid out", async () => {
    const chat = pinnedPane();
    await quiet(chat);
    assert.equal(await asksOver(chat, 500), 0);
    assert.equal(earlier.asks, 0);
  });
});
