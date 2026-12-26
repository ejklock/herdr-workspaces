// A press of the Latest button, driven through the mounted view: the area is asked to show the newest row by the very
// draw the press asks for, so the layout of that draw moves it, and no draw after it asks again.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { findNode, type ElementNode } from "@herdr-ade/view-program/testing";
import { drawn, drawnUntil, resetBench, waitUntil } from "./bench-mounted.ts";
import { handlerOf, idOf, openChat, quiet, tellSizes, type Chat } from "./card-driver.ts";

afterEach(() => resetBench());

const byId = (tree: ElementNode, id: string): ElementNode => {
  const node = findNode(tree, (each) => idOf(each) === id);
  assert.ok(node !== undefined, `no ${id} is drawn`);
  return node;
};

/** The button's press while it shows; undefined while it is hidden. */
const press = (chat: Chat): ElementNode | undefined => {
  const button = byId(drawn(chat.view, chat.cx), "chat-jump");
  return button.calls.some((call) => call.name === "on_click") ? button : undefined;
};

/** A chat whose person scrolled up, with the scroll handle of the kit's stand-in recording what it is asked to show. */
async function scrolledUp() {
  const chat = await openChat();
  await quiet(chat);
  tellSizes(chat);
  const area = byId(drawn(chat.view, chat.cx), "chat-scroll");
  const handle = area.calls.find((call) => call.name === "track_scroll")?.args[0] as {
    scrolls: number[];
    offset(): { x: number; y: number };
    content_size(): { width: number; height: number };
  };
  const at = { offset: 1400, reads: 0 };
  handle.offset = () => {
    at.reads += 1;
    return { x: 0, y: at.offset };
  };
  handle.content_size = () => ({ width: 800, height: 2000 });
  await waitUntil(() => at.reads >= 2, 2000);
  at.offset = 200;
  await drawnUntil(chat.view, chat.cx, () => press(chat) !== undefined);
  await quiet(chat);
  return { chat, scrolls: handle.scrolls };
}

describe("a press of the Latest button", () => {
  it("moves the area to the newest row in the draw that follows the press, once", async () => {
    const { chat, scrolls } = await scrolledUp();
    const button = press(chat);
    const before = scrolls.length;
    handlerOf(button, "on_click")({}, chat.cx);
    const rows = byId(drawn(chat.view, chat.cx), "chat-scroll").children;
    const newest = rows.findIndex((row) => typeof row !== "string" && idOf(row) === "chat-bottom");
    assert.ok(newest > 0, "no marker is drawn under the rows");
    assert.deepEqual(scrolls.slice(before), [newest]);
    drawn(chat.view, chat.cx);
    assert.deepEqual(scrolls.slice(before), [newest]);
  });
});
