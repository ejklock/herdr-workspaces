// The words of the mounted chat view that move with the clock, on a bench whose small views ask for draws of their own: what
// a second that passes draws again, and what becomes of a small view whose place is drawn no more.
import { afterEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { findNode } from "@herdr-ade/view-program/testing";
import { drawn, layout, listTerminals, resetBench, subAgentTranscript, transcript } from "./bench-mounted.ts";
import type { BenchChild } from "./bench-context.ts";
import { asksOver, begin, freshTerminal, idOf, openChat, opened, quiet, type Chat } from "./card-driver.ts";
import { longTranscript } from "./long-transcript.ts";
import { transcriptWithSubAgent } from "./sub-agent-transcript.ts";

afterEach(() => {
  mock.restoreAll();
  resetBench();
});

/** Longer than two looks of a small view at its words, and than several of the chat's own ticks. */
const LOOKS_MS = 700;

/** What the card holds where it writes the turn's time: a small view of the chat, or words; undefined while it writes none. */
function timeOnCard(chat: Chat): unknown {
  const place = findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "chat-card-elapsed");
  const [held] = place?.children ?? [];
  return chat.cx.children.find((child) => String(child.entity) === held) ?? held;
}

/** The small views of moving words the chat has made; those of the conversation's blocks are not among them. */
const clocks = (chat: Chat): BenchChild[] => chat.cx.children.filter((child) => child.name.startsWith("clock-"));

/** Those of them it has not let go of. */
const kept = (chat: Chat): BenchChild[] => clocks(chat).filter((child) => child.releases === 0);

/** The clock, set a few seconds after the last line of the bench's transcript, which stands still but for what a test adds to it. */
function stoppedClock(): { pass(ms: number): void } {
  const last = JSON.parse(longTranscript(2).at(-1)?.text ?? "{}") as { timestamp: string };
  let time = Date.parse(last.timestamp) + 5000;
  mock.method(Date, "now", () => time);
  return { pass: (ms) => void (time += ms) };
}

describe("the time of the turn on the card", () => {
  it("is drawn again by its own small view alone when it changes, and by nothing while it stands", async () => {
    const clock = stoppedClock();
    const chat = await openChat("working");
    await quiet(chat);
    const [time, ...others] = kept(chat);
    assert.ok(time !== undefined, "the chat made no small view for the time");
    assert.equal(others.length, 0);
    assert.equal(timeOnCard(chat), time);
    const words = time.view.render(time.cx);
    const before = time.cx.notifies;
    assert.equal(await asksOver(chat, LOOKS_MS), 0);
    assert.equal(time.cx.notifies, before);
    clock.pass(1000);
    assert.equal(await asksOver(chat, LOOKS_MS), 0);
    assert.ok(time.cx.notifies > before, "the time's small view asked for no draw");
    assert.notEqual(time.view.render(time.cx), words);
  });

  it("asks the chat for one draw more than a turn's start does as its small view is made, which mounts it", async () => {
    const chat = await openChat("idle");
    await quiet(chat);
    assert.equal(clocks(chat).length, 0);
    listTerminals([chat.terminal], "working");
    assert.equal(await asksOver(chat, LOOKS_MS), 3);
    assert.equal(clocks(chat).length, 1);
    assert.equal(timeOnCard(chat), clocks(chat)[0]);
  });

  it("lets go of its small view once the turn ends, and makes another for the next turn", async () => {
    const chat = await openChat("working");
    await quiet(chat);
    listTerminals([chat.terminal], "idle");
    await quiet(chat);
    assert.deepEqual(
      clocks(chat).map((child) => child.releases),
      [1],
    );
    listTerminals([chat.terminal], "working");
    await quiet(chat);
    assert.deepEqual(
      clocks(chat).map((child) => child.releases),
      [1, 0],
    );
    assert.equal(timeOnCard(chat), clocks(chat)[1]);
  });
});

describe("the small views of a chat with a sub-agent that runs", () => {
  it("are each let go of once when the chat closes", async () => {
    layout.options = { subagents_view: "chat" };
    const terminal = freshTerminal();
    listTerminals([terminal], "working");
    transcript.lines = transcriptWithSubAgent(2, 2);
    subAgentTranscript.lines = longTranscript(1);
    const chat = await opened(begin(terminal));
    await quiet(chat);
    assert.ok(kept(chat).length > 1, `the chat keeps ${kept(chat).length} small views`);
    const made = [...chat.cx.children];
    chat.view.close(chat.cx);
    assert.deepEqual(
      made.map((child) => child.releases),
      made.map(() => 1),
    );
  });
});
