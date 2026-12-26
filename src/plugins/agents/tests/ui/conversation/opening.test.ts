// The first draws of a conversation: its rows come with the commands they hold, the groups that stand open come at their
// full height, and once the area is laid out neither holds a draw back or takes the ease from a row the person opens.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { elementTree, findNode, type ElementNode } from "@herdr-ade/view-program/testing";
import {
  arriving,
  layOut,
  listTerminals,
  resetBench,
  subAgentTranscript,
  transcript,
  waitUntil,
} from "./bench-mounted.ts";
import { laidOut, rowsHeight, still, VIEWPORT, wholeOnce, type Frame, type LaidOutArea } from "./area-layout.ts";
import { argOf, begin, every, freshTerminal, handlerOf, idOf, opened, quiet, type Chat } from "./card-driver.ts";
import { OPENED_AT_ONCE } from "#ui/conversation/near-window.ts";
import { longTranscript } from "./long-transcript.ts";
import { longTurn, type LongTurn } from "./long-turn-transcript.ts";
import { withSubAgentOpen } from "./sub-agent-driver.ts";

afterEach(resetBench);

const COMMANDS = 10;

/** The most rows one draw adds: those of the long turn, half of them with the call each holds, and the short turn's. */
const PART = 1.5 * OPENED_AT_ONCE + 10;

/** The rows on screen and a little around it, which no draw may lack. */
const ON_SCREEN = 5;

/** The fewest boxes that fill the screen of the area laid out here. */
const SCREENFUL = 4;

/** More commands than one draw of a conversation that opens builds. */
const MANY = 120;
const SOON = 3000;

const named = (node: ElementNode, part: RegExp): boolean => part.test(String(idOf(node) ?? ""));

/** What one draw of the chat held: each of its rows with the blocks mounted in it, how many rows and how many blocks. */
type Draw = {
  readonly tree: ElementNode;
  readonly held: ReadonlyMap<string, number>;
  readonly rows: number;
  readonly blocks: number;
};

/** Records every draw of the chat from now on. */
function recorded(chat: Chat): Draw[] {
  const draws: Draw[] = [];
  const render = chat.view.render.bind(chat.view);
  chat.view.render = (cx) => {
    const built = render(cx);
    const tree = elementTree(built);
    if (typeof tree === "string") return built;
    const made = new Set(
      chat.cx.children.filter(({ name }) => name.startsWith("block-")).map(({ entity }) => String(entity)),
    );
    const mounted = (node: ElementNode): number =>
      every(node, () => true).reduce(
        (sum, { children }) => sum + children.filter((child) => typeof child === "string" && made.has(child)).length,
        0,
      );
    const boxes = every(tree, (node) => named(node, /^near-/));
    const held = new Map(boxes.map((box) => [String(idOf(box)), mounted(box)]));
    draws.push({ tree, held, rows: held.size, blocks: mounted(tree) });
    return built;
  };
  return draws;
}

/** A chat opened over one long turn, with every draw it made. */
async function longTurnOpened(made: LongTurn, commands = COMMANDS) {
  const terminal = freshTerminal();
  listTerminals([terminal], "working");
  transcript.lines = longTurn(commands, made);
  const chat = begin(terminal);
  const draws = recorded(chat);
  await opened(chat);
  await quiet(chat);
  return { chat, draws };
}

const foldOf = ({ tree }: Draw, row: string): ElementNode | undefined =>
  findNode(tree, (node) => idOf(node) === `${row}-fold`);

/** The group of the long turn, the last row that folds. */
const groupOf = ({ tree }: Draw): string => {
  const folds = every(tree, (node) => named(node, /-fold$/));
  return String(idOf(folds.at(-1) as ElementNode)).replace(/-fold$/, "");
};

describe("a conversation as it opens", () => {
  for (const made of ["rows", "group"] as const) {
    it(`draws no ${made === "rows" ? "row" : "call"} before the command it holds, from the newest to the oldest`, async () => {
      const { chat, draws } = await longTurnOpened(made, MANY);
      const area = laidOut(chat, { id: "chat-scroll", heightOf: rowsHeight });
      await still(area);
      const opening = [...draws];
      await wholeOnce(chat, area, SOON);
      const alone = new Set(
        draws.flatMap(({ held }) => [...held].flatMap(([id, blocks]) => (blocks === 1 ? [id] : []))),
      );
      assert.ok(alone.size >= MANY, `${alone.size} commands are drawn`);
      const seen = new Set<string>();
      for (const { held } of opening) {
        assert.deepEqual(
          [...held].filter(([id, blocks]) => alone.has(id) && blocks === 0),
          [],
        );
        const fresh = [...held.keys()].filter((id) => !seen.has(id));
        assert.ok(fresh.length <= PART, `one draw built ${fresh.length} more`);
        fresh.forEach((id) => seen.add(id));
      }
    });
  }

  it("draws no row of a sub-agent's before the commands it holds", async () => {
    subAgentTranscript.lines = longTranscript(4);
    const chat = await withSubAgentOpen("chat");
    const draws = recorded(chat);
    await quiet(chat);
    const blocks = draws.filter(({ rows }) => rows > 0).map((draw) => draw.blocks);
    assert.ok(blocks.length > 0, "no row was drawn");
    assert.equal(Math.min(...blocks), blocks.at(-1));
  });

  it("draws a group that stands open as tall as what it holds, until all of it was measured", async () => {
    const { chat, draws } = await longTurnOpened("group", MANY);
    const last = draws.at(-1) as Draw;
    const group = groupOf(last);
    const first = draws.find((draw) => foldOf(draw, group) !== undefined) as Draw;
    assert.equal(argOf(foldOf(first, group), "h"), undefined);
    assert.equal(argOf(foldOf(first, group), "opacity"), 1);

    const content = findNode(last.tree, (node) => idOf(node) === `${group}-content`);
    handlerOf(content, "on_size_change")({ width: 700, height: 500 }, chat.cx);
    const from = draws.length;
    await still(laidOut(chat, { id: "chat-scroll", heightOf: rowsHeight }));
    const heights = draws.slice(from).map((draw) => argOf(foldOf(draw, group), "h"));
    assert.ok(heights.filter((height) => height === undefined).length > 3, "it had a height while the rest came");
    assert.equal(heights.at(-1), 500);
  });
});

/** A chat over one long turn, laid out from its very first draw on. */
function openingOver(made: LongTurn): LaidOutArea {
  const terminal = freshTerminal();
  listTerminals([terminal], "working");
  transcript.lines = longTurn(MANY, made);
  const chat = begin(terminal);
  layOut(chat.view, chat.cx);
  return laidOut(chat, { id: "chat-scroll", heightOf: rowsHeight });
}

const withRows = ({ frames }: LaidOutArea): Frame[] => frames.filter(({ tops }) => tops.size > 0);

/** The boxes of a frame on screen, each with its top there. */
const onScreen = ({ tops }: Frame): [string, number][] =>
  [...tops].filter(([, top]) => top > 0 && top < VIEWPORT).map(([id, top]) => [id, Math.round(top)]);

describe("the frames of a conversation as it opens", () => {
  for (const made of ["rows", "group"] as const) {
    it(`show the end of one long turn made of ${made} from the first that shows it`, async () => {
      const area = openingOver(made);
      await waitUntil(() => withRows(area).length > 0, SOON);
      await still(area);
      const [first, ...rest] = withRows(area);
      assert.ok(rest.length > 3, `${rest.length} frames follow the first`);
      assert.ok(onScreen(first as Frame).length >= SCREENFUL);
      for (const frame of rest) assert.deepEqual(onScreen(frame), onScreen(first as Frame));
    });
  }

  it("keep what a person who scrolls up meanwhile has on screen where it is", async () => {
    const area = openingOver("rows");
    // Once a draw found the area at its end, which is how the chat knows that it is the person who moved it.
    await waitUntil(() => withRows(area).length > 3, SOON);
    area.offset -= 2 * VIEWPORT;
    const from = area.frames.length;
    await still(area);
    const [first, ...rest] = area.frames.slice(from);
    assert.ok(rest.length > 3, `${rest.length} frames follow the scroll`);
    assert.ok(onScreen(first as Frame).length >= SCREENFUL);
    for (const frame of rest) assert.deepEqual(onScreen(frame), onScreen(first as Frame));
  });
});

describe("a conversation laid out", () => {
  it("keeps its rows in the draw a new command comes with", async () => {
    const { chat, draws } = await longTurnOpened("rows");
    laidOut(chat, { id: "chat-scroll", heightOf: rowsHeight });
    await quiet(chat);
    const from = draws.length;
    const before = draws.at(-1) as Draw;
    const last = ({ held }: Draw): readonly [string, number] | undefined => [...held].at(-1);
    arriving.lines = longTurn(COMMANDS + 1, "rows").slice(transcript.lines.length);
    await waitUntil(() => {
      const [id, blocks] = last(draws.at(-1) as Draw) ?? [];
      return id !== last(before)?.[0] && blocks === 1;
    }, SOON);
    assert.ok(
      draws.slice(from).every((draw) => draw.rows >= ON_SCREEN),
      "a draw lost rows",
    );
  });

  it("eases a row the person opens from nothing to its height", async () => {
    const { chat, draws } = await longTurnOpened("rows");
    laidOut(chat, { id: "chat-scroll", heightOf: rowsHeight });
    await quiet(chat);
    const header = findNode((draws.at(-1) as Draw).tree, (node) => named(node, /-header$/));
    const row = String(idOf(header as ElementNode)).replace(/-header$/, "");
    assert.equal(argOf(foldOf(draws.at(-1) as Draw, row), "h"), 0);
    handlerOf(header, "on_click")({}, chat.cx);
    await quiet(chat);
    const open = draws.at(-1) as Draw;
    assert.equal(argOf(foldOf(open, row), "opacity"), 1);
    assert.equal(argOf(foldOf(open, row), "h"), 0);
  });
});
