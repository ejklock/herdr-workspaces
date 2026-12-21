// The running pill of the mounted chat view, on a bench that draws the chat only when the chat asks for a draw: what each
// change of the agent asks for, and what the pill shows after it.
import { afterEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { findNode, type ElementNode } from "@herdr-ade/view-program/testing";
import { arriving, drawn, drawnOnce, listTerminals, resetBench, transcript } from "./bench-mounted.ts";
import { begin, freshTerminal, idOf, openChat, quiet, says, type Chat } from "./card-driver.ts";
import { transcriptWithSubAgent } from "./sub-agent-transcript.ts";

afterEach(() => {
  mock.restoreAll();
  resetBench();
});

/** How long the pill keeps saying Done, in milliseconds. */
const SHOWN_MS = 5000;

/** How long a change is given to reach the chat: several of the pill's ticks. */
const SETTLE_MS = 600;

/**
 * Draws the chat each time it asks for a draw, and only then, for the time given; answers how many times it asked. Each
 * draw runs as soon as the ask returns, before any timer: the program asks again for a draw that is 100 ms late, which a
 * busy machine would make of a draw that waited on a timer of the test's own.
 */
async function asksOver(chat: Chat, ms: number): Promise<number> {
  const before = chat.cx.notifies;
  const { notify } = chat.cx;
  chat.cx.notify = () => {
    notify();
    queueMicrotask(() => void drawnOnce(chat.view, chat.cx));
  };
  await new Promise((resolve) => setTimeout(resolve, ms));
  chat.cx.notify = notify;
  return chat.cx.notifies - before;
}

const MARKS: readonly (readonly [string, (node: ElementNode) => boolean])[] = [
  ["working", (node) => idOf(node) === "chat-pill-spin"],
  ["blocked", (node) => idOf(node) === "chat-pill-dot"],
  ["done", (node) => String(node.args?.[0]).endsWith("check.svg")],
];

/** What the pill draws now: its mark and whether it shows; "none" while no pill is drawn. */
function pill(chat: Chat): string {
  const box = findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "chat-pill");
  if (box === undefined) return "none";
  const mark = MARKS.find(([, is]) => findNode(box, is) !== undefined)?.[0];
  const opacity = box.calls.find((call) => call.name === "opacity")?.args[0];
  return `${mark} ${opacity === 1 ? "shown" : "faded"}`;
}

/** A chat at rest whose agent reports the status. */
async function atRest(status: string): Promise<Chat> {
  const chat = await openChat(status);
  await quiet(chat);
  return chat;
}

describe("the draws the running pill asks for", () => {
  it("are none over two seconds of an agent that works with nothing else changing", async () => {
    const chat = await atRest("working");
    assert.equal(await asksOver(chat, 2000), 0);
    assert.equal(pill(chat), "working shown");
  });

  const changes: [string, string][] = [
    ["done", "done shown"],
    ["idle", "done shown"],
    ["blocked", "blocked shown"],
  ];
  for (const [status, shows] of changes)
    it(`are two from working to ${status}, one for the pill and one for the field's new placeholder`, async () => {
      const chat = await atRest("working");
      listTerminals([chat.terminal], status);
      assert.equal(await asksOver(chat, SETTLE_MS), 2);
      assert.equal(pill(chat), shows);
    });

  it("are one when Done has shown for five seconds, and none a millisecond before", async () => {
    const chat = await atRest("working");
    let time = Date.now();
    mock.method(Date, "now", () => time);
    listTerminals([chat.terminal], "done");
    await asksOver(chat, SETTLE_MS);
    time += SHOWN_MS - 1;
    assert.equal(await asksOver(chat, SETTLE_MS), 0);
    assert.equal(pill(chat), "done shown");
    time += 1;
    assert.equal(await asksOver(chat, SETTLE_MS), 1);
    assert.equal(pill(chat), "done faded");
  });

  it("are one for a sub-agent that starts while the agent works", async () => {
    const chat = await atRest("working");
    arriving.lines = transcriptWithSubAgent(2).slice(transcript.lines.length);
    assert.equal(await asksOver(chat, 2500), 1);
    assert.ok(says(drawn(chat.view, chat.cx), "1 sub-agent running"), "no sub-agent started");
    assert.equal(pill(chat), "working shown");
  });

  it("are none for a chat that was never laid out", async () => {
    const terminal = freshTerminal();
    listTerminals([terminal], "working");
    const chat = begin(terminal);
    await drawnOnce(chat.view, chat.cx);
    await asksOver(chat, SETTLE_MS);
    listTerminals([terminal], "done");
    assert.equal(await asksOver(chat, SETTLE_MS), 0);
  });
});
