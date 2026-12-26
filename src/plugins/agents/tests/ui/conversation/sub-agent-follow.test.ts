// Where the mounted chat view takes a sub-agent's area to as its conversation grows: every scroll is made while the view
// is drawn, to the end of the rows that draw built, and once for each growth.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { FollowLine } from "@herdr-ade/agent-port";
import { elementTree, findNode, type ElementNode } from "@herdr-ade/view-program/testing";
import {
  arriving,
  drawn,
  drawnUntil,
  layOut,
  layout,
  links,
  listTerminals,
  resetBench,
  start,
  subAgentTranscript,
  transcript,
  waitUntil,
} from "./bench-mounted.ts";
import {
  asksOver,
  begin,
  click,
  freshTerminal,
  idOf,
  listKey,
  opened,
  quiet,
  tellSizes,
  type Chat,
} from "./card-driver.ts";
import { longTranscript } from "./long-transcript.ts";
import { shownType } from "./sub-agent-driver.ts";
import { transcriptWithSubAgent } from "./sub-agent-transcript.ts";

afterEach(resetBench);

const REVIEWER = "toolu_agent_1";
const REVIEWER_ENTRY = "Show reviewer: review the parser";

/** The sub-agent's own transcript as first read, and what it writes next, which starts another turn. */
const FIRST_LINES = longTranscript(2).slice(0, 6);
const MORE_LINES = longTranscript(2).slice(6);

/** One draw of a sub-agent's view: the last child of the area, which ends its rows, and where it took the area. */
type Draw = { readonly end: number; readonly asked: readonly number[] };

/**
 * Records every draw of a sub-agent's view from now on.
 *
 * @param {Chat} chat - The chat whose draws are recorded.
 * @returns {{ draws: Draw[]; outside: () => number }} The draws, and how many scrolls were asked while none ran.
 */
function watched(chat: Chat): { draws: Draw[]; outside: () => number } {
  const draws: Draw[] = [];
  const areaIn = (tree: ElementNode): ElementNode | undefined =>
    findNode(tree, (node) => idOf(node) === "chat-sub-agent-scroll");
  const scrollsOf = (area: ElementNode): number[] => {
    const tracked = area.calls.find((call) => call.name === "track_scroll");
    assert.ok(tracked !== undefined, "the area tracks no scroll");
    return (tracked.args[0] as { scrolls: number[] }).scrolls;
  };
  // The scrolls made before the watch, when the view is drawn already, are none of its draws'.
  const drawnAlready = areaIn(drawn(chat.view, chat.cx));
  let scrolls = drawnAlready && scrollsOf(drawnAlready);
  const earlier = scrolls?.length ?? 0;
  const render = chat.view.render.bind(chat.view);
  chat.view.render = (cx) => {
    const before = scrolls?.length ?? 0;
    const built = render(cx);
    const tree = elementTree(built);
    const area = typeof tree === "string" ? undefined : areaIn(tree);
    if (area === undefined) return built;
    scrolls = scrollsOf(area);
    draws.push({ end: area.children.length - 1, asked: scrolls.slice(before) });
    return built;
  };
  const inDraws = (): number => draws.reduce((total, draw) => total + draw.asked.length, 0);
  return { draws, outside: () => (scrolls?.length ?? 0) - earlier - inDraws() };
}

/** The parts of the kit's scroll stand-in a test replaces to lay the area out. */
type LaidOut = {
  scrolls: number[];
  offset(): { x: number; y: number };
  viewport_size(): { width: number; height: number };
  content_size(): { width: number; height: number };
  scroll_to_item(index: number): void;
};

const scrolled = (draws: readonly Draw[]): Draw[] => draws.filter((draw) => draw.asked.length > 0);

/** Each draw that scrolled, taken once to the end of its own rows. */
const toOwnEnd = (draws: readonly Draw[]): Draw[] => scrolled(draws).map(({ end }) => ({ end, asked: [end] }));

/**
 * Each draw that scrolled as the view opened, taken to the end of the first draw after it with that child: Herdr runs the
 * scroll in the first frame that has it.
 */
const toComingEnd = (draws: readonly Draw[]): Draw[] =>
  draws.flatMap(({ end, asked }, at) => {
    if (asked.length === 0) return [];
    const coming = draws.slice(at + 1).find((draw) => draw.end >= Number(asked[0]));
    return [{ end, asked: [coming?.end ?? -1] }];
  });

/** The line by which the main conversation says the sub-agent of that call is done. */
function finished(callId: string, after: readonly FollowLine[]): FollowLine {
  const last = after.at(-1);
  assert.ok(last !== undefined, "no line to follow");
  const { uuid, sessionId, cwd, version } = JSON.parse(last.text) as Record<string, string>;
  const text = JSON.stringify({
    isSidechain: false,
    userType: "external",
    cwd,
    sessionId,
    version,
    parentUuid: uuid,
    type: "user",
    uuid: "0000000a-0000-4000-8000-000000000001",
    timestamp: "2026-12-20T10:01:00.000Z",
    message: { role: "user", content: [{ tool_use_id: callId, type: "tool_result", content: "Done." }] },
  });
  return { start: last.end, end: last.end + Buffer.byteLength(text) + 1, text };
}

/**
 * A chat of a working agent with its card usable, the sub-agent's view not opened yet.
 *
 * @param {FollowLine[]} lines - The main conversation's transcript.
 * @returns {Promise<Chat>} The chat, asking for no draw.
 */
async function mainShown(lines: FollowLine[]): Promise<Chat> {
  layout.options = { subagents_view: "chat" };
  subAgentTranscript.lines = FIRST_LINES;
  const terminal = freshTerminal();
  listTerminals([terminal], "working");
  transcript.lines = lines;
  const chat = await opened(begin(terminal));
  await quiet(chat);
  return chat;
}

/** Opens the sub-agent the list's keys reach and draws until the chat is still. */
async function openFromList(chat: Chat): Promise<void> {
  listKey(chat, "down");
  listKey(chat, "enter");
  await drawnUntil(chat.view, chat.cx, () => shownType(chat) !== undefined);
  await quiet(chat);
}

describe("following the newest row of a sub-agent's view", () => {
  it("scrolls inside a draw, to that draw's end, once as the view opens and once as a turn is added", async () => {
    const chat = await mainShown(transcriptWithSubAgent(2, 1));
    const seen = watched(chat);
    await openFromList(chat);
    assert.ok(scrolled(seen.draws).length > 0, "no draw of the view took it to its newest row");
    assert.deepEqual(scrolled(seen.draws), toComingEnd(seen.draws));

    tellSizes(chat);
    const before = seen.draws.length;
    await asksOver(chat, 1500, () => (subAgentTranscript.arriving = [...MORE_LINES]));
    const grown = seen.draws.slice(before);
    assert.equal(scrolled(grown).length, 1);
    assert.deepEqual(scrolled(grown), toOwnEnd(grown));
    assert.equal(seen.outside(), 0);
  });

  it("scrolls as the rows of the same turn grow, and not once the person scrolled up", async () => {
    const chat = await mainShown(transcriptWithSubAgent(2, 1));
    await openFromList(chat);
    const area = findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "chat-sub-agent-scroll");
    const handle = area?.calls.find((call) => call.name === "track_scroll")?.args[0] as LaidOut;
    const stands = { offset: 600, content: 1000 };
    handle.offset = () => ({ x: 0, y: stands.offset });
    handle.viewport_size = () => ({ width: 800, height: 400 });
    handle.content_size = () => ({ width: 800, height: stands.content });
    handle.scroll_to_item = (index) => {
      handle.scrolls.push(index);
      stands.offset = stands.content - 400;
    };
    await asksOver(chat, 300, () => undefined);
    const seen = watched(chat);
    await asksOver(chat, 500, () => (stands.content = 1300));
    assert.equal(stands.offset, 900);
    assert.equal(scrolled(seen.draws).length, 1);
    assert.deepEqual(scrolled(seen.draws), toOwnEnd(seen.draws));

    await asksOver(chat, 300, () => (stands.offset = 200));
    await asksOver(chat, 500, () => (stands.content = 1600));
    assert.equal(stands.offset, 200);
    assert.equal(scrolled(seen.draws).length, 1);
    assert.equal(seen.outside(), 0);
  });

  it("scrolls nothing at a redraw that shows no new turn", async () => {
    const chat = await mainShown(transcriptWithSubAgent(2, 1));
    await openFromList(chat);
    const seen = watched(chat);
    for (let draw = 0; draw < 3; draw += 1) drawn(chat.view, chat.cx);
    assert.equal(seen.draws.length, 3);
    assert.deepEqual(scrolled(seen.draws), []);
    assert.equal(seen.outside(), 0);
  });

  it("asks for no row past the end once the footer left between the growth and the draw", async () => {
    const lines = transcriptWithSubAgent(2, 1);
    const chat = await mainShown(lines);
    await openFromList(chat);
    const seen = watched(chat);
    drawn(chat.view, chat.cx);
    const running = seen.draws.at(-1)?.end ?? 0;
    subAgentTranscript.arriving = [...MORE_LINES];
    arriving.lines = [finished(REVIEWER, lines)];
    const session = links[0]?.session;
    assert.ok(session !== undefined, "the chat made no session");
    await waitUntil(
      () => session.subAgents()[0]?.state === "done" && (session.subAgentLive(REVIEWER)?.turns.length ?? 0) > 1,
      3000,
    );
    const before = seen.draws.length;
    drawn(chat.view, chat.cx);
    const [next] = seen.draws.slice(before);
    assert.ok(next !== undefined, "the sub-agent's view was not drawn");
    // One turn more and the footer gone: as many rows as the draw before built.
    assert.equal(next.end, running);
    assert.deepEqual(next.asked, [next.end]);
    await quiet(chat);
    assert.equal(seen.outside(), 0);
    assert.deepEqual(scrolled(seen.draws), toOwnEnd(seen.draws));
  });

  it("takes another sub-agent with fewer rows to its own end at its first draw", async () => {
    const lines = transcriptWithSubAgent(2, 2);
    const chat = await mainShown([...lines, finished(REVIEWER, lines)]);
    await openFromList(chat);
    assert.equal(shownType(chat), "writer");
    const seen = watched(chat);
    drawn(chat.view, chat.cx);
    const writer = seen.draws.at(-1)?.end ?? 0;
    const before = seen.draws.length;
    click(chat, REVIEWER_ENTRY);
    await quiet(chat);
    const reviewer = seen.draws.slice(before).find((draw) => shownType(chat) === "reviewer" && draw.end < writer);
    assert.ok(reviewer !== undefined, "no draw of a shorter view");
    assert.deepEqual(reviewer.asked, [reviewer.end]);
    assert.deepEqual(scrolled(seen.draws), toOwnEnd(seen.draws));
    assert.equal(seen.outside(), 0);
  });

  it("is followed by a pane opened for it at its first whole draw and as a turn is added", async () => {
    subAgentTranscript.lines = FIRST_LINES;
    transcript.lines = transcriptWithSubAgent(2, 1);
    const terminal = freshTerminal();
    listTerminals([terminal], "working");
    const chat = { ...start({ terminal, subAgent: REVIEWER }), terminal, from: 0 };
    const seen = watched(chat);
    layOut(chat.view, chat.cx);
    await drawnUntil(chat.view, chat.cx, () => shownType(chat) === "reviewer");
    await quiet(chat);
    assert.ok(scrolled(seen.draws).length > 0, "no draw took the sub-agent's view to its end");
    assert.deepEqual(scrolled(seen.draws), toComingEnd(seen.draws));

    tellSizes(chat);
    const before = seen.draws.length;
    await asksOver(chat, 1500, () => (subAgentTranscript.arriving = [...MORE_LINES]));
    const grown = seen.draws.slice(before);
    assert.equal(scrolled(grown).length, 1);
    assert.deepEqual(scrolled(grown), toOwnEnd(grown));
    assert.equal(seen.outside(), 0);
  });
});
