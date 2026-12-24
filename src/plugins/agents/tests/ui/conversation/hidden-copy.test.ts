// A copy of the chat view that Herdr does not draw, as in a hidden tab: how often it asks to be drawn and how often it
// reads the app's lists while nobody draws it. Its timers are real ones, so each count is bounded from above and never
// asserted exactly.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { CHAT_PANES_SHARED } from "@herdr-ade/kernel";
import { findNode } from "@herdr-ade/view-program/testing";
import {
  drawn,
  drawnUntil,
  drawnUntilStill,
  layOut,
  listedPanes,
  listTerminals,
  resetBench,
  start,
  TERMINAL,
  waitUntil,
} from "./bench-mounted.ts";
import { enterWithModifier, idOf, openChat, sends, type, works, type Chat } from "./card-driver.ts";

const { listedSpaces, listReads, resetListReads, sharedValues, shownWindow } = await import("./bench-herdr.ts");

/** The shared value in which the copies claim their panes. */
const CLAIMS = "chat-view-panes";

afterEach(() => {
  listedSpaces.length = 0;
  shownWindow.visible = true;
  resetBench();
});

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

/**
 * The 500 ms looks of a copy off screen tick 10 times at most over 5 s, with the reads of a tick on screen. It asks for no
 * draw, whatever changes: the host draws it when its pane is shown again.
 */
const OFF_SCREEN_CEILINGS = {
  draws: 0,
  agents: 10 + MARGIN,
  panes: 20 + MARGIN,
  terminals: 10 + MARGIN,
};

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

/** Shows the chat's tab or the one beside it. */
function showTab(shown: "chat" | "other"): void {
  const tabs = ["chat", "other"].map((id) => ({ id, active: id === shown }));
  listedSpaces.splice(0, 1, { active: true, tabs });
}

/** A chat that holds the pane the chat toggle opened for its terminal, in the tab shown. */
async function chatInItsTab(): Promise<Chat> {
  const terminal = "t-in-a-tab";
  listedPanes.push({ pane: "p1", terminal: null, tab: "chat", mod: "chat-view", branch: null });
  sharedValues.set(CHAT_PANES_SHARED, [["p1", terminal]]);
  showTab("chat");
  const chat = await openChat("working", terminal);
  await waitUntil(() => Object.keys((sharedValues.get(CLAIMS) as object | undefined) ?? {}).includes("p1"), 2000);
  await drawnUntilStill(chat.view, chat.cx);
  return chat;
}

/** How long a chat takes to see that it left the screen, and how long one on screen takes to read the lists again. */
const NOTICED_MS = 400;

describe("a copy whose pane is off screen", () => {
  for (const { how, hide } of [
    { how: "in another tab", hide: () => showTab("other") },
    { how: "behind a hidden window", hide: () => void (shownWindow.visible = false) },
  ]) {
    it(`reads the app's lists five times less often and asks for no draw ${how}, though its agent's status changes`, async () => {
      const chat = await chatInItsTab();
      hide();
      await wait(NOTICED_MS);
      atMost(await hiddenCounts(chat, () => listTerminals([chat.terminal], "idle")), OFF_SCREEN_CEILINGS);
    });
  }

  it("sends the message queued behind the turn once the turn ends, with no other copy to look", async () => {
    const chat = await chatInItsTab();
    type(chat, "later");
    enterWithModifier(chat);
    await drawnUntil(chat.view, chat.cx, () => works(drawn(chat.view, chat.cx), "Send now"));
    showTab("other");
    await wait(NOTICED_MS);
    assert.deepEqual(sends(), []);
    listTerminals([chat.terminal], "idle");
    await waitUntil(() => sends().length > 0, 2000);
    assert.deepEqual(sends(), [["send", chat.terminal, "--", "later"]]);
  });

  it("shows its agent's status as it is now in the first draw back on screen, and looks often again", async () => {
    const chat = await chatInItsTab();
    const marks = (id: string): boolean =>
      findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === id) !== undefined;
    assert.ok(marks("chat-pill-spin"), "the pill of a working agent is not drawn");
    showTab("other");
    await wait(NOTICED_MS);
    listTerminals([chat.terminal], "blocked");
    showTab("chat");
    assert.ok(marks("chat-pill-dot"), "the first draw shows the status of before");

    await wait(NOTICED_MS);
    resetListReads();
    await wait(4 * NOTICED_MS);
    assert.ok(listReads.agents > 6, `read the agents ${listReads.agents} times in ${4 * NOTICED_MS} ms`);
  });
});
