// The turns the mounted chat builds of a long conversation, over an area laid out as Herdr does it: every turn until each
// has a height, then those near the screen, with the area as tall and as far scrolled as with all of them.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { drawn, listTerminals, resetBench, transcript, waitUntil } from "./bench-mounted.ts";
import { AREA_GAP as GAP, laidOut, VIEWPORT, wheelOver } from "./area-layout.ts";
import { begin, every, freshTerminal, idOf, opened } from "./card-driver.ts";
import { longTranscript } from "./long-transcript.ts";

afterEach(resetBench);

const TURNS = 60;
const TURN = 100;
const WHOLE = TURNS * TURN + (TURNS - 1) * GAP;

/** How long the waits for a tick of the chat's look and the draw it asks for may last. */
const SOON = 3000;

const isTurn = (id: string): boolean => id.startsWith("turn-");

/** A chat at the end of a long conversation, once it left out the turns far from the screen. */
async function longChat() {
  const terminal = freshTerminal();
  listTerminals([terminal], "idle");
  transcript.lines = longTranscript(TURNS);
  const chat = await opened(begin(terminal));
  await waitUntil(() => every(drawn(chat.view, chat.cx), (node) => isTurn(String(idOf(node)))).length === TURNS, SOON);
  const area = laidOut(chat, { id: "chat-scroll", heightOf: () => TURN });
  const turns = (): string[] => area.built.filter(isTurn);
  const all = turns();
  await waitUntil(() => turns().length < TURNS, SOON);
  return { chat, area, turns, all };
}

describe("a chat over a long conversation", () => {
  it("builds the last turns while it follows the newest, in an area as tall as with all of them", async () => {
    const { area, turns, all } = await longChat();
    assert.deepEqual(turns(), all.slice(-turns().length));
    assert.ok(turns().length <= 10, `${turns().length} turns are built`);
    assert.equal(area.content, WHOLE);
  });

  it("builds the turns the person scrolls to, without moving what is on screen", async () => {
    const { area, turns, all } = await longChat();
    for (const at of [40, 20, 0, 30]) {
      area.offset = at * (TURN + GAP);
      const shown = all.slice(at, at + 3);
      // oxlint-disable-next-line eslint/no-await-in-loop -- one scroll after the other
      await waitUntil(() => shown.every((turn) => turns().includes(turn)), SOON);
      assert.equal(area.content, WHOLE, `at turn ${at}`);
    }
  });

  it("asks for its draw as the wheel leaves what is built, before the next look, and not for a small step", async () => {
    const { chat, area } = await longChat();
    await new Promise((resolve) => setTimeout(resolve, 800));
    const wheel = wheelOver(chat, "chat-scroll");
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
