// The rows of the messages sent but not yet shown, and the session's due recheck, as time moves under the mounted chat:
// when a row shows and when it goes, what a follow counts once one is gone, and how a due recheck asks for the draw by
// which Herdr is asked about the terminal again.
import { afterEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { findNode, type ElementNode } from "@herdr-ade/view-program/testing";
import {
  arriving,
  drawn,
  drawnOnce,
  drawnUntil,
  fields,
  hcCalls,
  layOut,
  links,
  listTerminals,
  resetBench,
  start,
  transcript,
  waitUntil,
} from "./bench-mounted.ts";
import { bound, copies } from "./bench-registry.ts";
import {
  asksOver,
  begin,
  enter,
  freshTerminal,
  idOf,
  opened,
  openChat,
  quiet,
  says,
  sends,
  type,
  type Chat,
} from "./card-driver.ts";
import { longTranscript } from "./long-transcript.ts";
import { transcriptWithSubAgent } from "./sub-agent-transcript.ts";

afterEach(() => {
  mock.restoreAll();
  resetBench();
  bound.sessionId = "bench";
});

/** A row is shown for this long after its message was sent. */
const ROW_EXPIRY_MS = 30_000;

/** The session asks about the terminal again this long after a message the conversation does not show. */
const UNSEEN_SEND_MS = 3000;

const pause = (ms: number): Promise<unknown> => new Promise((resolve) => setTimeout(resolve, ms));

/** Moves the local clock forward, for everything that judges by it; no timer runs any sooner. */
function later(ms: number): void {
  const now = Date.now;
  mock.method(Date, "now", () => now() + ms);
}

const rowsUnder = (tree: ElementNode): ElementNode[] => [
  ...(String(idOf(tree) ?? "").startsWith("pending-message-") ? [tree] : []),
  ...tree.children.flatMap((child) => (typeof child === "string" ? [] : rowsUnder(child))),
];

const pendingRows = (chat: Chat): ElementNode[] => rowsUnder(drawn(chat.view, chat.cx));

/** How many times Herdr was asked to describe the chat's terminal. */
const described = (chat: Chat): number =>
  hcCalls.filter((call) => call[0] === "get" && call.includes(chat.terminal)).length;

/** A chat that sent a message its conversation does not show, and has stopped asking for draws. */
async function sentAndQuiet(text = "hello"): Promise<Chat> {
  const chat = await openChat();
  await quiet(chat);
  type(chat, text);
  enter(chat);
  await drawnUntil(chat.view, chat.cx, () => pendingRows(chat).length > 0);
  await quiet(chat);
  return chat;
}

describe("the row of a message the conversation does not show", () => {
  it("is in every frame drawn once the message was handed to the agent", async () => {
    const chat = await openChat();
    await quiet(chat);
    const frames: { handed: boolean; rows: number }[] = [];
    const { notify } = chat.cx;
    chat.cx.notify = () => {
      notify();
      queueMicrotask(() => {
        const handed = sends().length > 0;
        frames.push({ handed, rows: pendingRows(chat).length });
      });
    };
    type(chat, "hello");
    enter(chat);
    await waitUntil(() => frames.some((frame) => frame.handed), 2000);
    chat.cx.notify = notify;
    assert.deepEqual(
      frames.filter((frame) => frame.handed && frame.rows !== 1),
      [],
    );
  });

  it("goes once it is 30 s old, with a draw asked though nothing else happens", async () => {
    const chat = await sentAndQuiet();
    assert.ok(says(pendingRows(chat)[0] as ElementNode, "hello"), "the row does not show the message");
    const asked = await asksOver(chat, 800, () => later(ROW_EXPIRY_MS));
    assert.ok(asked > 0, "no draw was asked for when the row aged out");
    assert.deepEqual(pendingRows(chat), []);
  });

  it("stays, and asks for no draw, while it is younger", async () => {
    const chat = await sentAndQuiet();
    const asked = await asksOver(chat, 500);
    assert.equal(asked, 0);
    assert.equal(pendingRows(chat).length, 1);
  });

  it("goes once the transcript shows the message", async () => {
    // The turn after the two the chat opens with, and what its person message says.
    const turn = longTranscript(3).slice(longTranscript(2).length);
    const record = JSON.parse(turn[0]?.text ?? "{}") as { message: { content: string } };
    const chat = await sentAndQuiet(record.message.content);
    const asked = await asksOver(chat, 1500, () => {
      arriving.lines = turn;
    });
    assert.ok(asked > 0, "no draw was asked for when the transcript showed the message");
    assert.deepEqual(pendingRows(chat), []);
  });
});

/**
 * Moves the clock on, waits with nothing drawn, then makes the one draw the chat should have asked for, and checks that
 * Herdr is asked about the terminal by that draw and not before it.
 */
async function recheckedByItsDraw(chat: Chat, ms: number): Promise<void> {
  const [asked, gets] = [chat.cx.notifies, described(chat)];
  later(ms);
  await pause(500);
  assert.equal(chat.cx.notifies - asked, 1, "draws asked for the due recheck");
  assert.equal(described(chat) - gets, 0, "Herdr was asked before the draw");
  await drawnOnce(chat.view, chat.cx);
  await waitUntil(() => described(chat) > gets, 2000);
  assert.equal(described(chat) - gets, 1);
}

describe("a recheck of the terminal that comes due", () => {
  it("asks one draw after 30 s, and reaches Herdr by that draw", async () => {
    const chat = await openChat();
    await quiet(chat);
    await recheckedByItsDraw(chat, ROW_EXPIRY_MS);
  });

  it("asks one draw again in the next period, once something drew the chat in between", async () => {
    const chat = await openChat();
    await quiet(chat);
    await recheckedByItsDraw(chat, ROW_EXPIRY_MS);
    // The look and the reading of the app at a draw both have to find it no longer due before they can find it due again.
    await pause(300);
    await drawnOnce(chat.view, chat.cx);
    await recheckedByItsDraw(chat, ROW_EXPIRY_MS);
  });

  it("asks one draw 3 s after a send the conversation does not show, and reaches Herdr by it", async () => {
    const chat = await sentAndQuiet();
    await recheckedByItsDraw(chat, UNSEEN_SEND_MS);
  });

  it("never reaches Herdr in a pane that is never drawn, as in a hidden tab", async () => {
    const chat = await openChat();
    await quiet(chat);
    const [asked, gets] = [chat.cx.notifies, described(chat)];
    for (let period = 0; period < 3; period += 1) {
      later(ROW_EXPIRY_MS);
      // oxlint-disable-next-line eslint/no-await-in-loop -- each period must pass before the next
      await pause(400);
    }
    assert.equal(described(chat) - gets, 0);
    assert.equal(chat.cx.notifies - asked, 1);
  });

  it("asks one draw and reaches Herdr once in each of five idle periods, drawn only when it asks", async () => {
    const chat = await openChat();
    await quiet(chat);
    const periods: { draws: number; asks: number }[] = [];
    for (let period = 0; period < 5; period += 1) {
      const gets = described(chat);
      // oxlint-disable-next-line eslint/no-await-in-loop -- each period must pass before the next
      const draws = await asksOver(chat, 500, () => later(ROW_EXPIRY_MS));
      periods.push({ draws, asks: described(chat) - gets });
    }
    assert.deepEqual(
      periods,
      Array.from({ length: 5 }, () => ({ draws: 1, asks: 1 })),
    );
  });

  it("asks the next period's draw too when the clock passed a whole period between an ask and the next look", async () => {
    const chat = await openChat();
    await quiet(chat);
    const session = links[0]?.session;
    assert.ok(session !== undefined, "the chat made no session");
    const observe = session.observe.bind(session);
    let slept = false;
    // As a computer that sleeps right after the ask: no look finds the recheck not due in between.
    mock.method(session, "observe", (observation: Parameters<typeof observe>[0]) => {
      observe(observation);
      if (slept) return;
      slept = true;
      later(ROW_EXPIRY_MS);
    });
    const gets = described(chat);
    const around = await asksOver(chat, 800, () => later(ROW_EXPIRY_MS));
    const aroundGets = described(chat) - gets;
    const next = await asksOver(chat, 500, () => later(ROW_EXPIRY_MS));
    assert.deepEqual([around, aroundGets, next, described(chat) - gets - aroundGets], [2, 2, 1, 1]);
  });

  it("asks no further draw while a hidden tab leaves it unanswered, and observes once when shown again", async () => {
    const chat = await openChat();
    await quiet(chat);
    const [asked, gets] = [chat.cx.notifies, described(chat)];
    later(ROW_EXPIRY_MS);
    await pause(400);
    assert.equal(chat.cx.notifies - asked, 1, "draws asked for the period that came due");
    for (let period = 0; period < 5; period += 1) {
      later(ROW_EXPIRY_MS);
      // oxlint-disable-next-line eslint/no-await-in-loop -- each period must pass before the next
      await pause(400);
    }
    assert.deepEqual([chat.cx.notifies - asked, described(chat) - gets], [1, 0]);
    const session = links[0]?.session;
    assert.ok(session !== undefined, "the chat made no session");
    const observed = mock.method(session, "observe");
    await drawnOnce(chat.view, chat.cx);
    await waitUntil(() => described(chat) > gets, 2000);
    await quiet(chat);
    assert.deepEqual([observed.mock.callCount(), described(chat) - gets], [1, 1]);
  });
});

/** The part of the drawn main area's scroll handle a case replaces. */
type Handle = { scroll_to_item(index: number): void };

const areaOf = (chat: Chat): ElementNode => {
  const area = findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "chat-scroll");
  assert.ok(area !== undefined, "no scroll area is drawn");
  return area;
};

describe("a follow of the newest row as a row ages out", () => {
  it("is made by the draw that drops the row, which asks for the last row it drew", async () => {
    const chat = await sentAndQuiet();
    const before = areaOf(chat);
    const handle = before.calls.find((call) => call.name === "track_scroll")?.args[0] as Handle;
    const asked: number[] = [];
    handle.scroll_to_item = (index) => {
      asked.push(index);
    };
    later(ROW_EXPIRY_MS);
    await pause(500);
    assert.deepEqual(asked, [], "the area was asked to scroll with no draw");
    const rows = areaOf(chat).children.length;
    assert.equal(rows, before.children.length - 1);
    assert.deepEqual(asked, [rows - 1]);
  });
});

/** A second copy of the chat on the terminal, opened for a sub-agent as "Open in pane" does. */
function subAgentPane(terminal: string, subAgent: string): Chat {
  const from = fields.length;
  return { ...start({ terminal, subAgent }), terminal, from };
}

/** The terminal's agent starts another, empty conversation, and the chat is drawn until it shows it. */
async function startedAnew(chat: Chat): Promise<void> {
  bound.sessionId = "after-clear";
  transcript.lines = [];
  listTerminals([chat.terminal], "idle", 9);
  await drawnUntil(chat.view, chat.cx, () => says(drawn(chat.view, chat.cx), "No messages yet"));
  await quiet(chat);
}

/**
 * Sends a message from the chat and, once it was handed to the agent, counts the rows the chat shows at twelve looks,
 * 60 ms apart, drawing `beside` at each.
 */
async function rowsAfterSending(chat: Chat, beside: Chat[] = []): Promise<string> {
  type(chat, "after the clear");
  enter(chat);
  await drawnUntil(chat.view, chat.cx, () => sends().length > 0);
  let counts = "";
  for (let sample = 0; sample < 12; sample += 1) {
    counts += pendingRows(chat).length;
    // oxlint-disable-next-line eslint/no-await-in-loop -- each draw must settle before the next
    for (const other of beside) await drawnOnce(other.view, other.cx);
    // oxlint-disable-next-line eslint/no-await-in-loop -- each look comes after the one before
    await pause(60);
  }
  return counts;
}

describe("the row of a message, beside a sub-agent's pane that is still in the session the terminal left", () => {
  it("stays while that pane is not drawn, and so does the recheck for it", async () => {
    const chat = await openChat();
    const other = subAgentPane(chat.terminal, "toolu_x");
    layOut(other.view, other.cx);
    await quiet(other);
    await startedAnew(chat);
    assert.equal(await rowsAfterSending(chat), "111111111111");
    await quiet(chat);
    await recheckedByItsDraw(chat, UNSEEN_SEND_MS);
  });

  it("stays while that pane is drawn", async () => {
    const terminal = freshTerminal();
    listTerminals([terminal], "idle");
    transcript.lines = transcriptWithSubAgent(2, 1);
    const chat = await opened(begin(terminal));
    const other = subAgentPane(terminal, "toolu_agent_1");
    layOut(other.view, other.cx);
    await quiet(other);
    await startedAnew(chat);
    assert.equal(await rowsAfterSending(chat, [other]), "111111111111");
  });
});

describe("the row of a message, beside a copy of the chat that is still in the session the terminal left", () => {
  it("stays while that copy is drawn", async () => {
    const chat = await openChat();
    const other = await opened(begin(chat.terminal));
    (copies.at(-1) as (typeof copies)[number]).held = true;
    await quiet(other);
    await startedAnew(chat);
    assert.equal(await rowsAfterSending(chat, [other]), "111111111111");
    assert.ok(!says(drawn(other.view, other.cx), "No messages yet"), "the other copy left the session it was held in");
  });
});

describe("the row of a message sent in a conversation the terminal then left", () => {
  it("does not come back when the chat that drew the other conversation is shown that one again", async () => {
    const chat = await sentAndQuiet();
    await startedAnew(chat);
    bound.sessionId = "bench";
    transcript.lines = longTranscript(2);
    listTerminals([chat.terminal], "idle", 10);
    await drawnUntil(chat.view, chat.cx, () => !says(drawn(chat.view, chat.cx), "No messages yet"));
    await quiet(chat);
    assert.ok(areaOf(chat).children.length > 0, "the conversation is not drawn again");
    assert.deepEqual(pendingRows(chat), []);
  });
});
