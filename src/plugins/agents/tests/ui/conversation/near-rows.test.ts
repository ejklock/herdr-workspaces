// What the mounted chat builds of one long turn and of a sub-agent's long conversation, over an area laid out as Herdr does
// it: a part of the rows at a time as it opens, then those near the screen, with the area as tall as with all of them.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { listTerminals, resetBench, subAgentTranscript, transcript, waitUntil } from "./bench-mounted.ts";
import { laidOut, ROW, rowsHeight, still, VIEWPORT, wheelOver, wholeOnce } from "./area-layout.ts";
import { begin, freshTerminal, opened, type Chat } from "./card-driver.ts";
import { longTranscript } from "./long-transcript.ts";
import { longTurn, type LongTurn } from "./long-turn-transcript.ts";
import { withSubAgentOpen } from "./sub-agent-driver.ts";

afterEach(resetBench);

const COMMANDS = 120;

/** How long the waits for a tick of the chat's look and the draw it asks for may last. */
const SOON = 3000;

/** The area once it is open and at rest, with what it then holds, the most it built until then and what it holds whole. */
async function atRest(chat: Chat, id: string) {
  const area = laidOut(chat, { id, heightOf: rowsHeight });
  await still(area);
  const open = { built: area.built, content: area.content, most: area.most };
  return { chat, area, open, whole: await wholeOnce(chat, area, SOON) };
}

/** A chat whose agent works on one long turn. */
async function longTurnChat(made: LongTurn) {
  const terminal = freshTerminal();
  listTerminals([terminal], "working");
  transcript.lines = longTurn(COMMANDS, made);
  return atRest(await opened(begin(terminal)), "chat-scroll");
}

/** A chat that shows the long conversation of a sub-agent. */
async function longSubAgentChat(place: "chat" | "pane") {
  subAgentTranscript.lines = longTranscript(60);
  return atRest(await withSubAgentOpen(place), "chat-sub-agent-scroll");
}

describe("a chat over one long turn", () => {
  for (const made of ["rows", "group"] as const) {
    it(`builds the last of its ${made === "rows" ? "rows" : "calls"} while it follows the newest`, async () => {
      const { area, open, whole } = await longTurnChat(made);
      assert.ok(whole.built.length > COMMANDS, `${whole.built.length} boxes are built in all`);
      for (const { built, content } of [open, area]) {
        assert.ok(built.length <= 50, `${built.length} boxes are built`);
        assert.equal(built.at(-1), whole.built.at(-1));
        assert.equal(content, whole.content);
      }
    });
  }

  it("builds what the person scrolls to, without moving what is on screen", async () => {
    const { area, whole } = await longTurnChat("group");
    const calls = whole.built.slice(-COMMANDS);
    for (const at of [80, 40, 0, 60]) {
      area.offset = whole.content - (COMMANDS - at) * ROW;
      const shown = calls.slice(at, at + Math.ceil(VIEWPORT / ROW));
      // oxlint-disable-next-line eslint/no-await-in-loop -- one scroll after the other
      await waitUntil(() => shown.every((id) => area.built.includes(id)), SOON);
      assert.equal(area.content, whole.content, `at call ${at}`);
    }
  });
});

describe("a flick of the wheel up from the end", () => {
  /** Whether the start of the area, where the flick takes it, is built by the one draw the wheel asked for. */
  const builtByFlick = async ({ chat, area, whole }: Awaited<ReturnType<typeof atRest>>, id: string) => {
    await new Promise((resolve) => setTimeout(resolve, 800));
    const wheel = wheelOver(chat, id);
    const { draws } = area;
    area.offset = 0;
    assert.equal(wheel(), true);
    await waitUntil(() => area.draws > draws, SOON);
    assert.equal(area.draws, draws + 1);
    return area.built[0] === whole.built[0];
  };

  it("has what it stops at in the very next draw, before the chat's look says it follows the newest no more", async () => {
    assert.equal(await builtByFlick(await longTurnChat("group"), "chat-scroll"), true);
  });

  it("does so in a sub-agent's conversation", async () => {
    assert.equal(await builtByFlick(await longSubAgentChat("chat"), "chat-sub-agent-scroll"), true);
  });
});

describe("a sub-agent's long conversation", () => {
  for (const place of ["chat", "pane"] as const) {
    it(`shown in the ${place} builds its last turns, and the first ones once the person scrolls there`, async () => {
      const { area, open, whole } = await longSubAgentChat(place);
      assert.equal(open.content, whole.content);
      assert.equal(whole.built[0], "sub-agent-prompt");
      assert.equal(area.built.includes("sub-agent-prompt"), false);
      assert.equal(area.content, whole.content);
      area.offset = 0;
      await waitUntil(() => area.built[0] === "sub-agent-prompt", SOON);
      assert.equal(area.content, whole.content);
    });
  }

  it("asks for its draw as the wheel leaves what is built, and for none once it stands still", async () => {
    const { chat, area } = await longSubAgentChat("chat");
    await new Promise((resolve) => setTimeout(resolve, 800));
    const { draws } = area;
    await new Promise((resolve) => setTimeout(resolve, 800));
    assert.equal(area.draws, draws);
    const wheel = wheelOver(chat, "chat-sub-agent-scroll");
    area.offset -= 2 * VIEWPORT;
    assert.equal(wheel(), true);
  });
});
