// A copy of the chat view that Herdr does not draw, as in a hidden tab: how often it asks to be drawn and how often it
// reads the app's lists while nobody draws it. Its timers are real ones, so each count is bounded from above and never
// asserted exactly.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { drawnUntilStill, listTerminals, resetBench, start, TERMINAL } from "./bench-mounted.ts";
import { openChat, type Chat } from "./card-driver.ts";

const { listReads, resetListReads } = await import("./bench-herdr.ts");

afterEach(resetBench);

/** How long a copy that is no longer drawn is watched. */
const HIDDEN_MS = 5000;

/** How long a copy that was never laid out is watched. */
const NEVER_LAID_OUT_MS = 2000;

/** The margin a ceiling adds to the count observed, for timer jitter: a fifth of it or 2, whichever is larger. */
const withMargin = (observed: number): number => observed + Math.max(2, Math.ceil(observed / 5));

/** Observed over 5 s with nothing changing: no draw asked for, 98 reads of the agents, 147 of the panes, 98 of the terminals. */
const UNCHANGED_CEILINGS = {
  draws: withMargin(0),
  agents: withMargin(98),
  panes: withMargin(147),
  terminals: withMargin(98),
};

/** Observed over 5 s after the terminal's status changed: 8 draws asked for, 98 reads of the agents, 147 of the panes, 98 of the terminals. */
const STATUS_CHANGE_CEILINGS = {
  draws: withMargin(8),
  agents: withMargin(98),
  panes: withMargin(147),
  terminals: withMargin(98),
};

/** Observed over 2 s once a copy that was never laid out has drawn until still: no draw asked for. */
const NOT_LAID_OUT_DRAWS = withMargin(0);

/** Observed over 2 s for a copy never drawn: 9 asks, the loop watchdog's and those the copy makes as it starts. */
const NEVER_DRAWN_DRAWS = withMargin(9);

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

describe("a copy that was never laid out", () => {
  it("asks for no draw once it has drawn until still", async () => {
    const { view, cx } = start({ terminal: TERMINAL });
    await drawnUntilStill(view, cx);
    const before = cx.notifies;
    await wait(NEVER_LAID_OUT_MS);
    const asked = cx.notifies - before;
    assert.ok(asked <= NOT_LAID_OUT_DRAWS, `asked for ${asked} draws, ceiling ${NOT_LAID_OUT_DRAWS}`);
  });

  it("asks for no more than the watchdog's draws while it is never drawn", async () => {
    const { cx } = start({ terminal: TERMINAL });
    await wait(NEVER_LAID_OUT_MS);
    assert.ok(cx.notifies <= NEVER_DRAWN_DRAWS, `asked for ${cx.notifies} draws, ceiling ${NEVER_DRAWN_DRAWS}`);
  });
});
