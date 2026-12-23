// Where the main area ends up as the mounted view drives it: the follow of the newest row after a send, over an area that
// is laid out only by the draws the chat asks for, and the place kept when an earlier page comes in.
import { afterEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { findNode, type ElementNode } from "@herdr-ade/view-program/testing";
import {
  afterTest,
  drawn,
  drawnUntil,
  earlier,
  listTerminals,
  resetBench,
  transcript,
  waitUntil,
} from "./bench-mounted.ts";
import { begin, enter, freshTerminal, idOf, opened, openChat, quiet, type, type Chat } from "./card-driver.ts";
import { longTranscript } from "./long-transcript.ts";

const { ScrollHandle } = await import("./bench-base.ts");

afterEach(() => {
  mock.restoreAll();
  resetBench();
});

const ROW = 100;
const VIEWPORT = 150;

/** How long after the ask a draw comes: longer than a tick of the chat's look, as a frame of a busy app can be. */
const FRAME_MS = 150;

const byId = (tree: ElementNode, id: string): ElementNode => {
  const node = findNode(tree, (each) => idOf(each) === id);
  assert.ok(node !== undefined, `no ${id} is drawn`);
  return node;
};

const rowsOf = (tree: ElementNode): ElementNode["children"] => byId(tree, "chat-scroll").children;

/** The parts of the kit's scroll stand-in a test replaces to lay the area out. */
type Handle = {
  scrolls: number[];
  offset(): { x: number; y: number };
  viewport_size(): { width: number; height: number };
  content_size(): { width: number; height: number };
  scroll_to_item(index: number): void;
};

const handleOf = (chat: Chat): Handle =>
  byId(drawn(chat.view, chat.cx), "chat-scroll").calls.find((call) => call.name === "track_scroll")?.args[0] as Handle;

/**
 * Where a layout that consumes a scroll to the row at `index` leaves an area: a row below the view is brought to its
 * bottom and one above it to its top; undefined for an index past the rows, which takes the area to its start.
 */
function revealed(offset: number, index: number, { rows, grown }: { rows: number; grown: number }): number | undefined {
  if (index >= rows) return undefined;
  const bottom = (index + 1) * ROW + grown;
  return bottom > offset + VIEWPORT ? bottom - VIEWPORT : Math.min(offset, index * ROW + grown);
}

/**
 * Lays the main area out as Herdr does, one row under another and the area's own bottom padding under the last: a scroll
 * asked of the handle is consumed by the next layout, one past the rows takes the area to its start, and a layout comes
 * only with a draw the chat asks for. The area starts at its end.
 *
 * @param {Chat} chat - A chat that is asking for no draw.
 * @param {number} below - Space under the padding that no reveal of a row covers.
 */
function laidOutArea(chat: Chat, below = 0) {
  const handle = handleOf(chat);
  // `grown` is how much taller the rows are than when the area was laid out, as a streamed answer makes them;
  // `outside` counts the scrolls asked with no draw running, `past` those a layout found past the rows it laid out.
  const area = {
    offset: 0,
    content: 0,
    outside: 0,
    past: 0,
    draws: 0,
    grown: 0,
    latest: false,
    draw: (): void => undefined,
  };
  let asked: number | undefined;
  let drawing = false;
  handle.offset = () => ({ x: 0, y: area.offset });
  handle.viewport_size = () => ({ width: 800, height: VIEWPORT });
  handle.content_size = () => ({ width: 800, height: area.content });
  handle.scroll_to_item = (index) => {
    asked = index;
    if (!drawing) area.outside += 1;
  };
  const draw = (): void => {
    drawing = true;
    const tree = drawn(chat.view, chat.cx);
    drawing = false;
    const rows = rowsOf(tree).length;
    const padding = Number(byId(tree, "chat-scroll").calls.find((call) => call.name === "pb")?.args[0] ?? 0);
    area.content = rows * ROW + area.grown + padding + below;
    area.latest = byId(tree, "chat-jump").calls.some((call) => call.name === "on_click");
    area.draws += 1;
    if (asked !== undefined) {
      const at = revealed(area.offset, asked, { rows, grown: area.grown });
      if (at === undefined) area.past += 1;
      area.offset = at ?? 0;
    }
    asked = undefined;
    area.offset = Math.max(0, Math.min(area.offset, area.content - VIEWPORT));
  };
  draw();
  area.offset = area.content - VIEWPORT;
  area.draw = draw;
  let owed: ReturnType<typeof setTimeout> | undefined;
  const { notify } = chat.cx;
  chat.cx.notify = () => {
    notify();
    owed ??= setTimeout(() => {
      owed = undefined;
      draw();
    }, FRAME_MS);
  };
  afterTest(() => clearTimeout(owed));
  return area;
}

type Area = ReturnType<typeof laidOutArea>;

/** That the area follows: at its newest row with no button back, nothing asked of it but by a draw, within its rows. */
function assertFollowing(area: Area): void {
  assert.equal(area.latest, false, "the Latest button shows");
  assert.equal(area.offset, area.content - VIEWPORT, "the area is not at its newest row");
  assert.deepEqual({ outside: area.outside, past: area.past }, { outside: 0, past: 0 });
}

const pause = (ms: number): Promise<unknown> => new Promise((resolve) => setTimeout(resolve, ms));

/** Sends a message from a chat over a laid out area, and waits for the draws that add its row and follow it. */
async function send(chat: Chat, area: Area, text: string): Promise<void> {
  const { content } = area;
  type(chat, text);
  enter(chat);
  await waitUntil(() => area.content > content, 2000);
  await pause(600);
}

/** A send from a chat that follows the newest row: the field empties and a row for the message is added. */
async function sentWhileFollowing(below = 0) {
  const chat = await openChat();
  await quiet(chat);
  const area = laidOutArea(chat, below);
  await pause(300);
  await send(chat, area, "hello");
  return { chat, area };
}

describe("the follow of the newest row after a send that empties the field", () => {
  it("has the area at the newest row, asked by the draw alone", async () => {
    assertFollowing((await sentWhileFollowing()).area);
  });

  it("asks for no more draws once the area is at the newest row", async () => {
    const { area } = await sentWhileFollowing();
    const { draws } = area;
    await pause(400);
    assert.equal(area.draws, draws);
  });

  it("asks for no draw after draw over an area that a reveal leaves short of its end", async () => {
    const { area } = await sentWhileFollowing(40);
    await pause(500);
    const { draws } = area;
    await pause(400);
    assert.ok(area.offset < area.content - VIEWPORT, "the area reached its end");
    assert.equal(area.draws, draws);
  });
});

/** A row is shown for this long after its message was sent. */
const ROW_EXPIRY_MS = 30_000;

/** A chat that follows at rest, whose pending row then ages out with nothing else happening. */
async function rowAgedOut() {
  const sent = await sentWhileFollowing();
  const { content } = sent.area;
  const now = Date.now;
  mock.method(Date, "now", () => now() + ROW_EXPIRY_MS);
  await pause(800);
  assert.ok(sent.area.content < content, "the row did not age out");
  return sent;
}

describe("a pending row that ages out while the area follows at rest", () => {
  it("leaves the area at the newest row, with no Latest button", async () => {
    assertFollowing((await rowAgedOut()).area);
  });

  it("leaves a send after it followed to the newest row, with no Latest button", async () => {
    const { chat, area } = await rowAgedOut();
    await send(chat, area, "again");
    assertFollowing(area);
  });
});

/** The draws a change of the model costs a copy that is not drawn over 5 s, within the hidden copy's own ceiling. */
const HIDDEN_DRAWS = 10;

describe("a pane that is not drawn while its area stands short of its end", () => {
  it("asks nothing of the area, and no more draws than the loop sends for any change", async () => {
    const chat = await openChat();
    await quiet(chat);
    const handle = handleOf(chat);
    let follows = 0;
    handle.scroll_to_item = () => {
      follows += 1;
    };
    const before = chat.cx.notifies;
    handle.content_size = () => ({ width: 800, height: 2000 });
    await pause(5000);
    const asked = chat.cx.notifies - before;
    assert.equal(follows, 0, "the area was asked to scroll with no draw");
    assert.ok(asked > 0, "no draw was asked for to follow");
    assert.ok(asked <= HIDDEN_DRAWS, `asked for ${asked} draws, ceiling ${HIDDEN_DRAWS}`);
  });
});

describe("a stream that grows under an area that follows", () => {
  it("is followed each time it grows, by a draw, with at most one draw asked for each growth", async () => {
    const chat = await openChat();
    await quiet(chat);
    const area = laidOutArea(chat);
    await pause(300);
    for (let growth = 1; growth <= 5; growth += 1) {
      area.grown += 60;
      // The draw that shows what the stream wrote.
      area.draw();
      const { draws } = area;
      await waitUntil(() => area.offset === area.content - VIEWPORT, 2000);
      await pause(300);
      assert.ok(area.draws - draws <= 1, `growth ${growth} asked for ${area.draws - draws} draws`);
      assertFollowing(area);
    }
  });
});

describe("an area that grows, shrinks back and grows to the same height again", () => {
  it("is followed to its newest row each time", async () => {
    const chat = await openChat();
    await quiet(chat);
    const area = laidOutArea(chat);
    await pause(300);
    for (const grown of [60, 0, 60]) {
      area.grown = grown;
      // The draw that shows what changed.
      area.draw();
      await pause(600);
      assertFollowing(area);
    }
  });
});

describe("an earlier page that comes into the main area", () => {
  it("has the draw take the area to the turn that was first before it", async () => {
    const terminal = freshTerminal();
    listTerminals([terminal], "idle");
    const older = longTranscript(2);
    transcript.lines = longTranscript(4).slice(older.length);
    earlier.pages = [older];
    // The area is scrollable and at its end from the first look: a top reached at the opening would ask for the page.
    const at = { offset: 1400, reads: 0 };
    const make = ScrollHandle.new;
    ScrollHandle.new = () => {
      const made = make();
      made.offset = () => {
        at.reads += 1;
        return { x: 0, y: at.offset };
      };
      made.content_size = () => ({ width: 800, height: 2000 });
      return made;
    };
    afterTest(() => void (ScrollHandle.new = make));
    const chat = await opened(begin(terminal));
    await quiet(chat);
    const turnRows = (): string[] =>
      rowsOf(drawn(chat.view, chat.cx)).flatMap((row) => {
        const id = typeof row === "string" ? undefined : String(idOf(row));
        return id?.startsWith("turn-") === true ? [id] : [];
      });
    const shown = turnRows();
    const handle = handleOf(chat);
    const button = (): boolean =>
      byId(drawn(chat.view, chat.cx), "chat-jump").calls.some((call) => call.name === "on_click");
    await waitUntil(() => at.reads >= 2, 2000);
    at.offset = 200;
    await drawnUntil(chat.view, chat.cx, button);
    await quiet(chat);
    assert.equal(earlier.asks, 0);
    const before = handle.scrolls.length;
    at.offset = 0;
    await drawnUntil(chat.view, chat.cx, () => turnRows().length > shown.length, 500);
    at.offset = 200;
    await quiet(chat);
    const anchored = turnRows().indexOf(shown[0] ?? "");
    assert.ok(anchored > 0, "no turn came in before the first one shown");
    assert.deepEqual(handle.scrolls.slice(before), [anchored]);
  });
});
