// The turns the mounted chat builds of a long conversation, over an area laid out as Herdr does it: every turn until each
// has a height, then those near the screen, with the area as tall and as far scrolled as with all of them.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { findNode, type ElementNode } from "@herdr-ade/view-program/testing";
import { afterTest, drawn, listTerminals, resetBench, transcript, waitUntil } from "./bench-mounted.ts";
import { argOf, begin, every, freshTerminal, handlerOf, idOf, opened, type Chat } from "./card-driver.ts";
import { longTranscript } from "./long-transcript.ts";

afterEach(resetBench);

const TURNS = 60;
const TURN = 100;
const GAP = 24;
const VIEWPORT = 300;
const WHOLE = TURNS * TURN + (TURNS - 1) * GAP;

/** How long the waits for a tick of the chat's look and the draw it asks for may last. */
const SOON = 3000;

type Handle = {
  scrolls: number[];
  offset(): { x: number; y: number };
  viewport_size(): { width: number; height: number };
  content_size(): { width: number; height: number };
};

const areaOf = (tree: ElementNode): ElementNode => {
  const area = findNode(tree, (node) => idOf(node) === "chat-scroll");
  assert.ok(area !== undefined, "no main area is drawn");
  return area;
};

const childrenOf = (tree: ElementNode): ElementNode[] =>
  areaOf(tree).children.filter((child): child is ElementNode => typeof child !== "string");

const isTurn = (node: ElementNode): boolean => String(idOf(node)).startsWith("turn-");
const isSpace = (node: ElementNode): boolean => String(idOf(node)).startsWith("far-");

/**
 * Lays the chat's main area out at each draw it asks for: every turn as tall as the others, told its size when it was not
 * in the frame before, as Herdr tells it.
 */
function laidOut(chat: Chat) {
  const handle = argOf(areaOf(drawn(chat.view, chat.cx)), "track_scroll") as Handle;
  const area = { offset: 0, content: 0, turns: [] as string[], spaces: [] as number[], draws: 0 };
  handle.offset = () => ({ x: 0, y: area.offset });
  handle.viewport_size = () => ({ width: 800, height: VIEWPORT });
  handle.content_size = () => ({ width: 800, height: area.content });
  const draw = (): void => {
    const children = childrenOf(drawn(chat.view, chat.cx));
    const turns = children.filter(isTurn);
    const known = new Set(area.turns);
    area.draws += 1;
    area.turns = turns.map((turn) => String(idOf(turn)));
    area.spaces = children.filter(isSpace).map((space) => Number(argOf(space, "h")));
    const rows = turns.length * TURN + area.spaces.reduce((sum, height) => sum + height, 0);
    area.content = rows + (turns.length + area.spaces.length - 1) * GAP;
    for (const turn of turns)
      if (!known.has(String(idOf(turn)))) handlerOf(turn, "on_size_change")({ width: 700, height: TURN }, chat.cx);
  };
  const { notify } = chat.cx;
  let owed: ReturnType<typeof setTimeout> | undefined;
  chat.cx.notify = () => {
    notify();
    owed ??= setTimeout(() => {
      owed = undefined;
      draw();
    }, 0);
  };
  afterTest(() => clearTimeout(owed));
  draw();
  area.offset = area.content - VIEWPORT;
  return area;
}

/** A chat at the end of a long conversation, once it left out the turns far from the screen. */
async function longChat() {
  const terminal = freshTerminal();
  listTerminals([terminal], "idle");
  transcript.lines = longTranscript(TURNS);
  const chat = await opened(begin(terminal));
  await waitUntil(() => every(drawn(chat.view, chat.cx), isTurn).length === TURNS, SOON);
  const area = laidOut(chat);
  const all = [...area.turns];
  await waitUntil(() => area.turns.length < TURNS, SOON);
  return { chat, area, all };
}

describe("a chat over a long conversation", () => {
  it("builds the last turns while it follows the newest, in an area as tall as with all of them", async () => {
    const { area, all } = await longChat();
    assert.deepEqual(area.turns, all.slice(-area.turns.length));
    assert.ok(area.turns.length <= 10, `${area.turns.length} turns are built`);
    assert.equal(area.content, WHOLE);
  });

  it("builds the turns the person scrolls to, without moving what is on screen", async () => {
    const { area, all } = await longChat();
    for (const at of [40, 20, 0, 30]) {
      area.offset = at * (TURN + GAP);
      const shown = all.slice(at, at + 3);
      // oxlint-disable-next-line eslint/no-await-in-loop -- one scroll after the other
      await waitUntil(() => shown.every((turn) => area.turns.includes(turn)), SOON);
      assert.equal(area.content, WHOLE, `at turn ${at}`);
    }
  });

  it("asks for its draw as the wheel leaves what is built, before the next look, and not for a small step", async () => {
    const { chat, area } = await longChat();
    const wheel = (): boolean => {
      const { notifies } = chat.cx;
      const listens = every(drawn(chat.view, chat.cx), (node) =>
        node.calls.some(({ name }) => name === "on_scroll_wheel"),
      );
      const around = listens.find((node) => findNode(node, (inner) => idOf(inner) === "chat-scroll") !== undefined);
      handlerOf(around, "on_scroll_wheel")({ delta: { x: 0, y: 40 } }, chat.cx);
      return chat.cx.notifies > notifies;
    };
    await new Promise((resolve) => setTimeout(resolve, 800));
    area.offset -= 40;
    const small = wheel();
    area.offset -= 2 * VIEWPORT;
    assert.deepEqual([small, wheel()], [false, true]);
  });

  it("asks for no more draws once the area stands still", async () => {
    const { area } = await longChat();
    await new Promise((resolve) => setTimeout(resolve, 800));
    const { draws } = area;
    await new Promise((resolve) => setTimeout(resolve, 800));
    assert.equal(area.draws, draws);
  });
});
