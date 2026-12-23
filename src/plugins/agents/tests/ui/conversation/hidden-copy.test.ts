// A copy of the chat view that Herdr does not draw, as in a hidden tab: how often it asks to be drawn and how often it
// reads the app's lists while nobody draws it. Its timers are real ones, so each count is bounded from above and never
// asserted exactly.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { drawnUntilStill, layOut, listTerminals, resetBench, start, TERMINAL } from "./bench-mounted.ts";
import { openChat, type Chat } from "./card-driver.ts";

const { listReads, resetListReads } = await import("./bench-herdr.ts");

afterEach(resetBench);

/** How long a copy that is no longer drawn is watched. */
const HIDDEN_MS = 5000;

/** How long a copy that was never laid out, or that names no terminal, is watched. */
const NEVER_LAID_OUT_MS = 2000;

/**
 * What a ceiling adds to the most observed: two draws, or two reads of a list. That covers one more tick's reads of the
 * agents and of the terminals and its two of the panes.
 */
const MARGIN = 2;

/**
 * The most reads of each list over 5 s. An interval never runs ahead of its period, so the copy's 100 ms timers tick 50
 * times at most, and a loaded machine only lowers the count: at one read of the agents and of the terminals and two of
 * the panes a tick, 50, 100 and 50. A ceiling higher than that by more than the margin would let another reader in.
 */
const MOST_READS = { agents: 50, panes: 100, terminals: 50 };

const READ_CEILINGS = {
  agents: MOST_READS.agents + MARGIN,
  panes: MOST_READS.panes + MARGIN,
  terminals: MOST_READS.terminals + MARGIN,
};

/** Nothing changes, so no draw is asked for over 5 s; the margin allows a late one of the copy's start. */
const UNCHANGED_CEILINGS = { draws: MARGIN, ...READ_CEILINGS };

/** 8 draws are asked for over 5 s after the terminal's status changed, as the loop backs off; the margin allows one more wait. */
const STATUS_CHANGE_CEILINGS = { draws: 8 + MARGIN, ...READ_CEILINGS };

/** No draw is asked for over 2 s once a copy that was never laid out has drawn until still; the margin allows a late one. */
const NOT_LAID_OUT_DRAWS = MARGIN;

/** A copy never drawn asks 9 times over 2 s, the loop watchdog's asks and those the copy makes as it starts. */
const NEVER_DRAWN_DRAWS = 9 + MARGIN;

type Counts = typeof UNCHANGED_CEILINGS;

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Leaves the chat undrawn for the time watched and counts what it asked of Herdr meanwhile. */
async function hiddenCounts(chat: Chat, act: () => void = () => undefined): Promise<Counts> {
  resetListReads();
  const before = chat.cx.notifies;
  act();
  await wait(HIDDEN_MS);
  return { draws: chat.cx.notifies - before, ...listReads };
}

function atMost(counted: Counts, ceilings: Counts): void {
  const over = (Object.keys(ceilings) as (keyof Counts)[]).filter((name) => counted[name] > ceilings[name]);
  assert.deepEqual(over, [], `counted ${JSON.stringify(counted)}, ceilings ${JSON.stringify(ceilings)}`);
}

/** A chat that was laid out, shows its conversation and has stopped asking for draws. */
async function drawnAndQuiet(): Promise<Chat> {
  resetListReads();
  const chat = await openChat();
  await drawnUntilStill(chat.view, chat.cx);
  assert.ok(listReads.terminals > 0 && listReads.panes > 0 && listReads.agents > 0, "the reads are not counted");
  return chat;
}

describe("a copy that was drawn and is not drawn any more", () => {
  it("asks for next to no draw and bounds its reads of the app's lists while nothing changes", async () => {
    const chat = await drawnAndQuiet();
    atMost(await hiddenCounts(chat), UNCHANGED_CEILINGS);
  });

  it("asks for a draw when its terminal's status changes, and backs off while none comes", async () => {
    const chat = await drawnAndQuiet();
    const counted = await hiddenCounts(chat, () => listTerminals([chat.terminal], "working"));
    assert.ok(counted.draws > 0, "the change of status asked for no draw");
    atMost(counted, STATUS_CHANGE_CEILINGS);
  });
});

describe("a laid-out copy whose pane names no terminal", () => {
  it("reads no agent or terminal, as it has no status to follow", async () => {
    const { view, cx } = start({});
    layOut(view, cx);
    await drawnUntilStill(view, cx);
    resetListReads();
    await wait(NEVER_LAID_OUT_MS);
    assert.deepEqual([listReads.agents, listReads.terminals], [0, 0]);
  });
});

describe("a copy that was never laid out", () => {
  it("asks for no draw once it has drawn until still", async () => {
    const { view, cx } = start({ terminal: TERMINAL });
    await drawnUntilStill(view, cx);
    const before = cx.notifies;
    await wait(NEVER_LAID_OUT_MS);
    const asked = cx.notifies - before;
    assert.ok(asked <= NOT_LAID_OUT_DRAWS, `asked for ${asked} draws, ceiling ${NOT_LAID_OUT_DRAWS}`);
  });

  it("asks for no more than the watchdog's draws and reads no agent or terminal while it is never drawn", async () => {
    const { cx } = start({ terminal: TERMINAL });
    resetListReads();
    await wait(NEVER_LAID_OUT_MS);
    assert.deepEqual([listReads.agents, listReads.terminals], [0, 0], "it reads the lists the drawing shows");
    assert.ok(cx.notifies <= NEVER_DRAWN_DRAWS, `asked for ${cx.notifies} draws, ceiling ${NEVER_DRAWN_DRAWS}`);
  });
});
