// Which pane each copy of the chat view holds when the chat toggle shares the panes it opened with their terminals,
// driven through the mounted chat drawn as the host draws it: the claims every copy reads, and the field that has the
// keyboard as the focus moves between the panes.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { CHAT_PANES_SHARED, type ChatPanePair } from "@herdr-ade/kernel";
import { findNode } from "@herdr-ade/view-program/testing";
import {
  drawn,
  fields,
  holderOf,
  layOut,
  listedPanes,
  listTerminals,
  resetBench,
  start,
  transcript,
  waitUntil,
} from "./bench-mounted.ts";
import { endDraw, keyboard } from "./bench-events.ts";
import { begin, fieldOf, freshTerminal, handlerOf, idOf, type Chat } from "./card-driver.ts";
import { longTranscript } from "./long-transcript.ts";

const { focus, forgetCommandWaits, sendCommand, sendToOldest, sharedValues, sharedWrites } =
  await import("./bench-herdr.ts");

/** The shared value in which the copies claim their panes, which each of them reads. */
const CLAIMS = "chat-view-panes";

/** How long after a copy asks for a draw the host of these cases draws it. */
const DRAW_AFTER_MS = 16;

/** Longer than a click or a first layout counts as proof that the focused pane is the copy's. */
const PROOF_EXPIRED_MS = 1600;

const PANES = ["p1", "p2"] as const;
type Pane = (typeof PANES)[number];

const stops: (() => void)[] = [];

afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  resetBench();
});

const chatPane = (pane: string) => ({ pane, terminal: null, tab: "tab", mod: "chat-view", branch: null });

/** The claims as a copy reads them now: a token by pane id. */
const claims = (): Record<string, string> => (sharedValues.get(CLAIMS) ?? {}) as Record<string, string>;

/** How many times the copies wrote their claims so far. */
const claimWrites = (): number => sharedWrites.filter(({ key }) => key === CLAIMS).length;

/** Shares the panes with their terminals, as the chat toggle does. */
const share = (pairs: readonly ChatPanePair[]): void => void sharedValues.set(CHAT_PANES_SHARED, pairs);

/** Draws the copy a moment after each time it asks for a draw, as the host does, until the test ends. */
function drawnWhenAsked(chat: Chat): void {
  let seen = chat.cx.notifies;
  let due: NodeJS.Timeout | undefined;
  const watch = setInterval(() => {
    if (due !== undefined || chat.cx.notifies === seen) return;
    due = setTimeout(() => {
      due = undefined;
      seen = chat.cx.notifies;
      chat.view.render(chat.cx);
      endDraw();
    }, DRAW_AFTER_MS);
  }, 1);
  stops.push(() => {
    clearInterval(watch);
    clearTimeout(due);
  });
}

/** Lays the copy out, drawn from here on as the host draws it. */
function openDrawn(chat: Chat): Chat {
  drawnWhenAsked(chat);
  layOut(chat.view, chat.cx);
  return chat;
}

/** Waits until the focus has been read this many more times, which each copy does once at each of its looks. */
async function looks(count: number): Promise<void> {
  const from = focus.reads;
  await waitUntil(() => focus.reads >= from + count, 5000);
}

/** Lists the two chat panes and the terminals of the two copies, with a conversation for each to draw. */
function twoPanes(): { readonly terminals: readonly [string, string]; readonly pairs: readonly ChatPanePair[] } {
  transcript.lines = longTranscript(2);
  listedPanes.push(...PANES.map(chatPane));
  const terminals = [freshTerminal(), freshTerminal()] as const;
  listTerminals(terminals);
  return { terminals, pairs: PANES.map((pane, at): ChatPanePair => [pane, terminals[at] ?? ""]) };
}

/** Which pane has the keyboard: the one whose copy's field holds it; undefined when no copy's field does. */
function paneWithKeyboard(copies: Readonly<Record<Pane, Chat>>): Pane | undefined {
  return PANES.find((pane) => keyboard.holder === holderOf(fieldOf(copies[pane])));
}

/**
 * Opens the copy of the first pane and, some milliseconds later, the copy of the second, with one of the panes focused,
 * and waits until both drew their field. The pairs are shared before either is made, or only once both have looked.
 */
async function openBoth(apart: number, focused: Pane, shared: "from the start" | "after both looked") {
  const { terminals, pairs } = twoPanes();
  focus.pane = focused;
  if (shared === "from the start") share(pairs);
  const first = openDrawn(begin(terminals[0]));
  await new Promise((resolve) => setTimeout(resolve, apart));
  const second = openDrawn(begin(terminals[1]));
  await looks(4);
  if (shared === "after both looked") share(pairs);
  await waitUntil(() => [first, second].every((chat) => fields.some((field) => field.owner === chat.view)), 5000);
  await looks(16);
  return { p1: first, p2: second } as const;
}

describe("a copy made again by a mods reload, whose earlier copy left its claim", () => {
  it("claims its pane and takes the keyboard when the focus comes back to it", async () => {
    const { terminals, pairs } = twoPanes();
    share(pairs);
    sharedValues.set(CLAIMS, { p1: "mx0load.mx0copy", p2: "mx0withoutaload" });
    focus.pane = "p1";
    const chat = openDrawn(begin(terminals[0]));
    await waitUntil(() => fields.some((field) => field.owner === chat.view), 5000);
    await looks(8);
    assert.notEqual(claims()["p1"], "mx0load.mx0copy");
    assert.equal(claims()["p2"], "mx0withoutaload");
    focus.pane = "p2";
    keyboard.holder = undefined;
    await looks(4);
    focus.pane = "p1";
    await looks(8);
    assert.equal(keyboard.holder, holderOf(fieldOf(chat)));
  });
});

describe("two copies whose panes are shared with their terminals", () => {
  for (const shared of ["from the start", "after both looked"] as const) {
    for (const apart of [0, 8]) {
      for (const focused of PANES) {
        const given = `the pairs shared ${shared}, started ${apart} ms apart with ${focused} focused`;
        it(`each claim the pane of their terminal and follow the focus with the keyboard, ${given}`, async () => {
          const copies = await openBoth(apart, focused, shared);
          const other = focused === "p1" ? "p2" : "p1";

          assert.deepEqual(Object.keys(claims()).sort(), ["p1", "p2"]);
          assert.notEqual(claims()["p1"], claims()["p2"]);
          const atOpen = paneWithKeyboard(copies);
          const written = claimWrites();

          for (const pane of [other, focused]) {
            focus.pane = pane;
            // oxlint-disable-next-line eslint/no-await-in-loop -- the focus moves only after the looks at the one before
            await looks(8);
            assert.equal(paneWithKeyboard(copies), pane, `the keyboard did not follow the focus to ${pane}`);
          }
          assert.equal(claimWrites(), written, "a claim was written after both were right");
          assert.equal(atOpen, focused, "the keyboard was not on the focused pane's field once both had opened");
        });
      }
    }
  }

  it("leave the claims as they are when one is sent a focus command while the other's pane is focused", async () => {
    const { terminals, pairs } = twoPanes();
    share(pairs);
    focus.pane = "p1";
    openDrawn(begin(terminals[0]));
    // Herdr sends a command to one copy: from here on only the copy started next hears one.
    forgetCommandWaits();
    openDrawn(begin(terminals[1]));
    await looks(8);
    const before = { ...claims() };
    assert.deepEqual(Object.keys(before).sort(), ["p1", "p2"]);
    const written = claimWrites();

    sendCommand("focus");
    await looks(8);
    assert.deepEqual(claims(), before);
    assert.equal(claimWrites(), written);
  });
});

describe("a copy opened for a sub-agent beside a pane shared with its terminal", () => {
  it("claims no shared pane at its first layout there, and its own at a click in it", async () => {
    const { terminals } = twoPanes();
    const [terminal] = terminals;
    share([["p1", terminal]]);
    focus.pane = "p1";
    const from = fields.length;
    const { view, cx } = start({ terminal, subAgent: "call-1" });
    const chat = openDrawn({ view, cx, terminal, from });
    await looks(8);
    assert.deepEqual(claims(), {});

    focus.pane = "p2";
    await looks(4);
    const root = findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "chat-root");
    handlerOf(root, "on_mouse_down")({}, chat.cx);
    await looks(8);
    assert.deepEqual(Object.keys(claims()), ["p2"]);
  });

  it("leaves the chat its pane when it closes while it holds that pane, taken before the pair was shared", async () => {
    const { terminals, pairs } = twoPanes();
    const [terminal] = terminals;
    focus.pane = "p1";
    const from = fields.length;
    const { view, cx } = start({ terminal, subAgent: "call-1" });
    openDrawn({ view, cx, terminal, from });
    await waitUntil(() => claims()["p1"] !== undefined, 5000);
    const subAgentToken = claims()["p1"];

    for (const stop of stops.splice(0)) stop();
    view.close(cx);
    listedPanes.splice(1);
    share(pairs.slice(0, 1));
    const chat = openDrawn(begin(terminal));
    await waitUntil(() => fields.some((field) => field.owner === chat.view), 5000);
    await looks(16);
    assert.deepEqual(Object.keys(claims()), ["p1"]);
    assert.notEqual(claims()["p1"], subAgentToken);

    focus.pane = "elsewhere";
    await looks(4);
    focus.pane = "p1";
    await looks(8);
    assert.equal(keyboard.holder, holderOf(fieldOf(chat)));
  });

  it("leaves that pane to it when the chat reads a focus command once the focus is on that pane", async () => {
    const { terminals, pairs } = twoPanes();
    listedPanes.push(chatPane("p3"));
    const [terminal] = terminals;
    share(pairs.slice(0, 1));
    focus.pane = "p1";
    const chat = openDrawn(begin(terminal));
    await looks(8);

    focus.pane = "p3";
    const from = fields.length;
    const { view, cx } = start({ terminal, subAgent: "call-1" });
    openDrawn({ view, cx, terminal, from });
    await waitUntil(() => claims()["p3"] !== undefined, 5000);
    focus.pane = "p1";
    await looks(8);
    const before = { ...claims() };
    assert.deepEqual(Object.keys(before).sort(), ["p1", "p3"]);

    // The chat opened first, so its command wait is the oldest: it alone is sent the command.
    sendToOldest("focus");
    focus.pane = "p3";
    await looks(8);
    assert.deepEqual(claims(), before);

    focus.pane = "p1";
    await looks(8);
    assert.deepEqual(claims(), before);
    assert.equal(keyboard.holder, holderOf(fieldOf(chat)));
  });

  it("leaves that pane to it when the chat of the next pane took it before its own pane was shared", async () => {
    const { terminals, pairs } = twoPanes();
    listedPanes.push(chatPane("p3"));
    const [terminal] = terminals;
    share(pairs.slice(0, 1));
    focus.pane = "p1";
    const first = openDrawn(begin(terminal));
    await looks(8);
    const firstToken = claims()["p1"];

    const from = fields.length;
    const { view, cx } = start({ terminal, subAgent: "call-1" });
    const sub = openDrawn({ view, cx, terminal, from });
    // The focus stays away until the proof of its first layout has expired, so it holds no pane.
    const expired = Date.now() + PROOF_EXPIRED_MS;
    await waitUntil(() => Date.now() >= expired, 5000);
    assert.deepEqual(claims(), { p1: firstToken });

    focus.pane = "p3";
    await looks(8);
    assert.deepEqual(claims(), { p1: firstToken });
    const second = openDrawn(begin(terminals[1]));
    await waitUntil(() => claims()["p3"] !== undefined, 5000);
    share(pairs);
    await waitUntil(() => [first, second].every((chat) => fields.some((field) => field.owner === chat.view)), 5000);
    await looks(24);
    assert.deepEqual(Object.keys(claims()).sort(), ["p1", "p2"]);
    assert.equal(claims()["p1"], firstToken);

    focus.pane = "p2";
    await looks(16);
    assert.equal(paneWithKeyboard({ p1: first, p2: second }), "p2");

    focus.pane = "p3";
    await looks(8);
    const root = findNode(drawn(sub.view, sub.cx), (node) => idOf(node) === "chat-root");
    handlerOf(root, "on_mouse_down")({}, sub.cx);
    await looks(12);
    assert.deepEqual(Object.keys(claims()).sort(), ["p1", "p2", "p3"]);
    assert.equal(new Set(Object.values(claims())).size, 3);
  });
});

describe("two copies whose pairs are shared late, a pane no pair names focused", () => {
  it("each claim the pane of their terminal and leave the focused one unclaimed", async () => {
    const { terminals, pairs } = twoPanes();
    listedPanes.push(chatPane("p3"));
    focus.pane = "p3";
    const first = openDrawn(begin(terminals[0]));
    const second = openDrawn(begin(terminals[1]));
    await looks(8);
    assert.deepEqual(Object.keys(claims()), ["p3"]);

    share(pairs);
    await waitUntil(() => [first, second].every((chat) => fields.some((field) => field.owner === chat.view)), 5000);
    await looks(24);
    assert.deepEqual(Object.keys(claims()).sort(), ["p1", "p2"]);
    assert.notEqual(claims()["p1"], claims()["p2"]);

    for (const pane of PANES) {
      focus.pane = pane;
      // oxlint-disable-next-line eslint/no-await-in-loop -- the focus moves only after the looks at the one before
      await looks(16);
      assert.equal(
        paneWithKeyboard({ p1: first, p2: second }),
        pane,
        `the keyboard did not follow the focus to ${pane}`,
      );
    }
  });
});
