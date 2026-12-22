// Where the main area ends up as the mounted view drives it: the follow of the newest row after a send, over an area that
// is laid out only by the draws the chat asks for, and the place kept when an earlier page comes in.
import { afterEach, describe, it } from "node:test";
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

afterEach(() => resetBench());

const ROW = 100;
const VIEWPORT = 150;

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
 * Lays the main area out as Herdr does, one row under another: a scroll asked of the handle is consumed by the next
 * layout, and a layout comes only with a draw the chat asks for. The area starts at its end.
 *
 * @param {Chat} chat - A chat that is asking for no draw.
 * @param {number} below - The space under the last row, which no row covers.
 */
function laidOutArea(chat: Chat, below = 0) {
  const handle = handleOf(chat);
  const area = { offset: 0, content: 0, follows: 0, draws: 0 };
  let asked: number | undefined;
  let drawing = false;
  handle.offset = () => ({ x: 0, y: area.offset });
  handle.viewport_size = () => ({ width: 800, height: VIEWPORT });
  handle.content_size = () => ({ width: 800, height: area.content });
  handle.scroll_to_item = (index) => {
    asked = index;
    if (!drawing) area.follows += 1;
  };
  const draw = (): void => {
    drawing = true;
    area.content = rowsOf(drawn(chat.view, chat.cx)).length * ROW + below;
    drawing = false;
    area.draws += 1;
    if (asked !== undefined) {
      const bottom = (asked + 1) * ROW;
      if (bottom > area.offset + VIEWPORT) area.offset = bottom - VIEWPORT;
      else area.offset = Math.min(area.offset, asked * ROW);
    }
    asked = undefined;
    area.offset = Math.max(0, Math.min(area.offset, area.content - VIEWPORT));
  };
  draw();
  area.offset = area.content - VIEWPORT;
  const { notify } = chat.cx;
  chat.cx.notify = () => {
    notify();
    queueMicrotask(draw);
  };
  return area;
}

const pause = (ms: number): Promise<unknown> => new Promise((resolve) => setTimeout(resolve, ms));

/** A send from a chat that follows the newest row: the field empties and a row for the message is added. */
async function sentWhileFollowing(below = 0) {
  const chat = await openChat();
  await quiet(chat);
  const area = laidOutArea(chat, below);
  await pause(300);
  const before = { content: area.content, follows: area.follows };
  type(chat, "hello");
  enter(chat);
  await waitUntil(() => area.follows > before.follows, 2000);
  assert.ok(area.content > before.content, "the send added no row");
  return area;
}

describe("the follow of the newest row after a send that empties the field", () => {
  it("has the area at the newest row by the draw the follow asks for", async () => {
    const area = await sentWhileFollowing();
    assert.equal(area.offset, area.content - VIEWPORT);
  });

  it("asks for no more follows and no more draws once the area is at the newest row", async () => {
    const area = await sentWhileFollowing();
    await pause(150);
    const settled = { follows: area.follows, draws: area.draws };
    await pause(400);
    assert.deepEqual({ follows: area.follows, draws: area.draws }, settled);
  });

  it("asks for no draw after draw over an area that stops short of its end", async () => {
    const area = await sentWhileFollowing(12);
    await pause(150);
    const { draws } = area;
    await pause(400);
    assert.equal(area.draws, draws);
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
