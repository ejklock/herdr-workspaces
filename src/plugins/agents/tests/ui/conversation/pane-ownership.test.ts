// Which pane each copy of the chat view claims, driven through the mounted chat: the claims every copy reads from the
// shared value, and each write of them.
//
// A copy looks at the focus on a timer of its own, so each step draws the copies until they have looked a few times more.
// The last cases follow the keyboard of a copy that holds another copy's pane until it is sent a focus command.
// The proofs' clock is the test's: only `Date` is mocked, and the timers that drive the looks stay real.
import { afterEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { CHAT_FOLDERS_SHARED, parseChatFolders } from "@herdr-ade/kernel";
import { findNode } from "@herdr-ade/view-program/testing";
import {
  drawn,
  drawnFor,
  drawnUntil,
  fields,
  holderOf,
  layOut,
  letAnswersRun,
  listedPanes,
  listTerminals,
  resetBench,
  start,
  transcript,
  waitUntil,
} from "./bench-mounted.ts";
import { endDraw, keyboard, takeKeyboard, type KeyboardHolder } from "./bench-events.ts";
import { begin, fieldOf, freshTerminal, handlerOf, idOf, type Chat } from "./card-driver.ts";
import { longTranscript } from "./long-transcript.ts";

const { focus, forgetCommandWaits, sendCommand, sendToOldest, sharedValues, sharedWrites } =
  await import("./bench-herdr.ts");

afterEach(() => {
  mock.timers.reset();
  resetBench();
});

/** The shared value in which the copies claim their panes, which each of them reads. */
const CLAIMS = "chat-view-panes";

/** The time the mocked clock starts at. */
const START = 1_800_000_000_000;

const chatPane = (pane: string) => ({ pane, terminal: null, tab: "tab", mod: "chat-view", branch: null });

/** The claims as a copy reads them now: a token by pane id. */
const claims = (): Record<string, string> => (sharedValues.get(CLAIMS) ?? {}) as Record<string, string>;

/** The claims of every write so far, in order. */
const written = (): unknown[] => sharedWrites.flatMap(({ key, value }) => (key === CLAIMS ? [value] : []));

/** The token that claims the pane; fails while none does. */
function holder(pane: string): string {
  const token = claims()[pane];
  assert.ok(typeof token === "string" && token !== "", `no copy claims ${pane}: ${JSON.stringify(claims())}`);
  return token;
}

/** Lists the chat panes and two terminals, and answers a function that starts the copy of the first or second one. */
function twoCopies(...panes: string[]): (at: 0 | 1) => Chat {
  listedPanes.push(...panes.map(chatPane));
  const terminals = [freshTerminal(), freshTerminal()] as const;
  listTerminals(terminals);
  return (at) => begin(terminals[at]);
}

/**
 * Draws the copies in turn until the focus has been read four times as often as there are copies, so that what a look
 * asks has time to run. The reads of all the copies are counted together, since a read does not say which copy made it.
 */
async function looked(...copies: Chat[]): Promise<void> {
  const from = focus.reads;
  const waitedFor = 4 * copies.length;
  for (let round = 0; round < 400 && focus.reads < from + waitedFor; round += 1) {
    for (const chat of copies) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- each draw must settle before the looks are counted
      await drawnFor(chat.view, chat.cx, 1);
    }
  }
  const read = focus.reads - from;
  assert.ok(read >= waitedFor, `the copies read the focus ${read} times between them, not the ${waitedFor} waited for`);
}

/** A press of the left button anywhere in the chat. */
function clickChat(chat: Chat): void {
  const root = findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "chat-root");
  handlerOf(root, "on_mouse_down")({}, chat.cx);
}

describe("what a chat shares of where its agent works", () => {
  it("is the folder Herdr told, for each terminal shown, written once while no agent moves", async () => {
    const copy = twoCopies("p1", "p2");
    const both = [copy(0), copy(1)];
    for (const { view, cx } of both) layOut(view, cx);
    await looked(...both);
    await looked(...both);
    const told = sharedWrites.filter(({ key }) => key === CHAT_FOLDERS_SHARED);
    assert.equal(told.length, 2);
    const folders = parseChatFolders(sharedValues.get(CHAT_FOLDERS_SHARED));
    assert.deepEqual([...folders.values()], ["/work", "/work"]);
  });
});

describe("the pane each copy of the chat claims", () => {
  it("is its own for each of two copies on two panes, with one write per change and none on a look that changes nothing", async () => {
    const copy = twoCopies("p1", "p2");
    const first = copy(0);
    const second = copy(1);
    focus.pane = "p1";
    await looked(first, second);
    assert.deepEqual(written(), [], "a copy that was never laid out claimed a pane");

    layOut(first.view, first.cx);
    await looked(first, second);
    const one = holder("p1");
    assert.deepEqual(written(), [{ p1: one }]);

    focus.pane = "p2";
    await looked(first, second);
    assert.deepEqual(written(), [{ p1: one }]);

    layOut(second.view, second.cx);
    await looked(first, second);
    const two = holder("p2");
    assert.notEqual(two, one);
    assert.deepEqual(written(), [{ p1: one }, { p1: one, p2: two }]);

    for (const pane of ["p1", "elsewhere", "p2"]) {
      focus.pane = pane;
      // oxlint-disable-next-line eslint/no-await-in-loop -- the focus moves only after the looks at the one before
      await looked(first, second);
    }
    assert.deepEqual(written(), [{ p1: one }, { p1: one, p2: two }]);
    assert.deepEqual(claims(), { p1: one, p2: two });
  });

  it("has one owner when two copies are laid out with one pane focused", async () => {
    const copy = twoCopies("p1");
    const first = copy(0);
    const second = copy(1);
    focus.pane = "p1";
    layOut(first.view, first.cx);
    layOut(second.view, second.cx);
    await looked(first, second);
    const owner = holder("p1");
    await looked(first, second);
    assert.deepEqual(written(), [{ p1: owner }]);
    assert.deepEqual(claims(), { p1: owner });
  });

  it("is never taken from another copy by a first layout or a click", async () => {
    const copy = twoCopies("p1");
    const first = copy(0);
    focus.pane = "p1";
    layOut(first.view, first.cx);
    await looked(first);
    const one = holder("p1");

    const second = copy(1);
    layOut(second.view, second.cx);
    await looked(first, second);
    assert.deepEqual(written(), [{ p1: one }], "the first layout took a claimed pane");

    clickChat(second);
    await looked(first, second);
    assert.deepEqual(written(), [{ p1: one }], "a click took a claimed pane");
    assert.deepEqual(claims(), { p1: one });
  });

  it("is taken over by the copy that is sent the focus command, even when another claims it", async () => {
    const copy = twoCopies("p1");
    const first = copy(0);
    focus.pane = "p1";
    layOut(first.view, first.cx);
    await looked(first);
    const one = holder("p1");

    // Herdr sends a command to one copy: from here on only the copy started next hears one.
    forgetCommandWaits();
    const second = copy(1);
    layOut(second.view, second.cx);
    await looked(first, second);
    assert.deepEqual(written(), [{ p1: one }]);

    sendCommand("focus");
    await looked(first, second);
    const two = holder("p1");
    assert.notEqual(two, one);
    await looked(first, second);
    assert.deepEqual(written(), [{ p1: one }, { p1: two }]);
    assert.deepEqual(claims(), { p1: two });
  });

  it("is dropped from the claims once its pane closes", async () => {
    const copy = twoCopies("p1", "p2");
    const first = copy(0);
    focus.pane = "p1";
    layOut(first.view, first.cx);
    await looked(first);
    const one = holder("p1");
    const second = copy(1);
    focus.pane = "p2";
    layOut(second.view, second.cx);
    await looked(first, second);
    const two = holder("p2");

    second.view.close(second.cx);
    listedPanes.splice(1);
    await looked(first);
    await looked(first);
    assert.deepEqual(written(), [{ p1: one }, { p1: one, p2: two }, { p1: one }]);
    assert.deepEqual(claims(), { p1: one });
  });

  it("is none for the copy that only looks at the queue, whatever is sent to it", async () => {
    listedPanes.push(chatPane("p1"));
    focus.pane = "p1";
    const { view, cx } = start({ role: "host" });
    await drawnFor(view, cx, 40);
    sendCommand("focus");
    await drawnFor(view, cx, 40);
    assert.deepEqual(written(), []);
  });
});

/** How long after a copy asks for a draw the host of these cases draws it. */
const DRAW_AFTER_MS = 16;

const wait = (ms: number): Promise<unknown> => new Promise((resolve) => setTimeout(resolve, ms));

/** Draws the copy a moment after each time it asks for a draw, as the host does, until the test ends. */
function drawnWhenAsked(chat: Chat, stops: (() => void)[]): void {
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
function openDrawn(chat: Chat, stops: (() => void)[]): void {
  drawnWhenAsked(chat, stops);
  layOut(chat.view, chat.cx);
}

describe("the keyboard when two copies are laid out together with one pane focused", () => {
  const stops: (() => void)[] = [];
  afterEach(() => {
    for (const stop of stops.splice(0)) stop();
  });

  for (const apart of [0, 2, 4, 6, 8]) {
    it(`is held by the copy that claims the pane, the copies started ${apart} ms apart`, async () => {
      const copy = twoCopies("p1");
      focus.pane = "p1";
      openDrawn(copy(0), stops);
      await wait(apart);
      openDrawn(copy(1), stops);
      await wait(700);
      const atOpen = keyboard.holder;

      // The copy that holds the pane takes the keyboard back as the focus returns to it.
      focus.pane = "elsewhere";
      await wait(300);
      const elsewhere: KeyboardHolder = {};
      takeKeyboard(elsewhere);
      focus.pane = "p1";
      await wait(300);

      assert.notEqual(keyboard.holder, elsewhere, "no copy took the keyboard back");
      assert.equal(atOpen, keyboard.holder, "the keyboard went to a copy that does not hold the pane");
    });
  }

  for (const apart of [0, 2, 4, 6, 8]) {
    it(`leaves the other copy to claim the pane focused next, the copies started ${apart} ms apart`, async () => {
      const copy = twoCopies("p1", "p2");
      focus.pane = "p1";
      openDrawn(copy(0), stops);
      await wait(apart);
      openDrawn(copy(1), stops);
      await wait(500);
      const one = holder("p1");
      const onFirst = keyboard.holder;

      focus.pane = "p2";
      await wait(1500);

      assert.notEqual(holder("p2"), one);
      assert.equal(holder("p1"), one);
      assert.notEqual(keyboard.holder, onFirst, "the keyboard stayed with the copy of the other pane");
      const onSecond = keyboard.holder;

      // Each pane's copy takes the keyboard back as the focus returns to its pane.
      for (const [pane, expected] of [
        ["p1", onFirst],
        ["p2", onSecond],
      ] as const) {
        focus.pane = pane;
        // oxlint-disable-next-line eslint/no-await-in-loop -- the focus moves only after the looks at the one before
        await wait(300);
        assert.equal(keyboard.holder, expected, `the keyboard on ${pane}`);
      }
    });
  }
});

/** What gives a copy a proof that the focused pane is its own. */
const PROOFS: readonly { given: string; give(chat: Chat): void }[] = [
  { given: "its first layout", give: (chat) => layOut(chat.view, chat.cx) },
  { given: "a click in it", give: clickChat },
  { given: "the focus command", give: () => sendCommand("focus") },
];

/**
 * Gives a copy its proof while no chat pane is focused, moves the clock, focuses the chat's pane and answers the claims
 * written.
 */
async function claimedAfter(give: (chat: Chat) => void, elapsed: number): Promise<unknown[]> {
  mock.timers.enable({ apis: ["Date"], now: START });
  const copy = twoCopies("p1");
  focus.pane = "elsewhere";
  const chat = copy(0);
  await looked(chat);
  give(chat);
  await letAnswersRun();
  mock.timers.setTime(START + elapsed);
  focus.pane = "p1";
  await looked(chat);
  return written();
}

describe("a proof that the focused pane is the copy's own", () => {
  it("claims the pane focused when the focus command comes right after the mount, before any draw", async () => {
    mock.timers.enable({ apis: ["Date"], now: START });
    const copy = twoCopies("p1");
    focus.pane = "p1";
    const chat = copy(0);
    sendCommand("focus");
    await letAnswersRun();

    await looked(chat);
    assert.deepEqual(written(), [{ p1: holder("p1") }]);
  });

  it("given by the focus command is not weakened by the first layout that follows it", async () => {
    mock.timers.enable({ apis: ["Date"], now: START });
    const copy = twoCopies("p1");
    const first = copy(0);
    focus.pane = "p1";
    layOut(first.view, first.cx);
    await looked(first);
    const one = holder("p1");

    // Only the copy started from here on hears the command.
    forgetCommandWaits();
    focus.pane = "elsewhere";
    const second = copy(1);
    sendCommand("focus");
    await letAnswersRun();
    layOut(second.view, second.cx);
    focus.pane = "p1";

    await looked(first, second);
    const two = holder("p1");
    assert.notEqual(two, one);
    assert.deepEqual(written(), [{ p1: one }, { p1: two }]);
  });

  it("is used up once its pane is owned, so the focus moving to another chat pane soon after claims nothing", async () => {
    mock.timers.enable({ apis: ["Date"], now: START });
    const copy = twoCopies("p1", "p2");
    focus.pane = "p1";
    const chat = copy(0);
    sendCommand("focus");
    await letAnswersRun();
    await looked(chat);
    const token = holder("p1");

    mock.timers.setTime(START + 234);
    focus.pane = "p2";
    await looked(chat);
    assert.deepEqual(written(), [{ p1: token }]);
    assert.deepEqual(claims(), { p1: token });
  });

  for (const { given, give } of PROOFS) {
    it(`given by ${given} still claims the pane focused 1499 ms later`, async () => {
      const writes = await claimedAfter(give, 1499);
      assert.deepEqual(writes, [{ p1: holder("p1") }]);
    });

    for (const elapsed of [1500, 1501]) {
      it(`given by ${given} claims nothing ${elapsed} ms later`, async () => {
        assert.deepEqual(await claimedAfter(give, elapsed), []);
        assert.deepEqual(claims(), {});
      });
    }
  }
});

/**
 * Draws one frame of the copy and runs at once every task the frame sets to run right after, the give it asks for
 * included, so that no look of the copy comes in between.
 */
function drawnWithItsTasks(chat: Chat): void {
  const { timer } = chat.cx;
  const { after } = timer;
  const held: (() => void)[] = [];
  timer.after = (ms, handler) => {
    if (ms > 0) return after(ms, handler);
    held.push(() => handler(chat.cx));
    return { cancel: () => undefined, is_done: () => false };
  };
  chat.view.render(chat.cx);
  endDraw();
  for (let task = held.shift(); task !== undefined; task = held.shift()) task();
  timer.after = after;
}

/**
 * Two chats of which the one the person finds on p2 has claimed p1, having been laid out first while p1 had the focus,
 * and has the keyboard on its field since a click there.
 */
async function copyHoldingTheOtherPane(): Promise<{ readonly chat: Chat; readonly other: Chat }> {
  mock.timers.enable({ apis: ["Date"], now: START });
  transcript.lines = longTranscript(2);
  const copy = twoCopies("p1", "p2");
  focus.pane = "p1";
  const chat = copy(0);
  layOut(chat.view, chat.cx);
  await looked(chat);
  const other = copy(1);
  layOut(other.view, other.cx);
  await looked(chat, other);
  await drawnUntil(chat.view, chat.cx, () => fields.some((field) => field.owner === chat.view));
  assert.deepEqual(Object.keys(claims()), ["p1"]);

  // The first layout's proof has run out by the time the person is on p2 and clicks the chat there.
  mock.timers.setTime(START + 2000);
  focus.pane = "p2";
  await looked(chat, other);
  clickChat(chat);
  await looked(chat, other);
  assert.equal(keyboard.holder, holderOf(fieldOf(chat)), "the click did not give the field the keyboard");
  assert.deepEqual(Object.keys(claims()), ["p1"]);
  return { chat, other };
}

describe("the keyboard of a copy that holds another copy's pane", () => {
  const stops: (() => void)[] = [];
  afterEach(() => {
    for (const stop of stops.splice(0)) stop();
  });

  for (const events of ["on time", "a draw late"] as const) {
    it(`is back on its field after a popup closes over it, with the focus event ${events}`, async () => {
      const { chat } = await copyHoldingTheOtherPane();
      keyboard.focusIsLate = events === "a draw late";

      // A popup takes the keyboard and closes: Herdr sends the focus command to the chat it was over.
      const popup: KeyboardHolder = {};
      takeKeyboard(popup);
      sendToOldest("focus");
      // The command reaches the copy with no timer in between, so no look of its comes before the frame.
      for (let step = 0; step < 10; step += 1) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- each step lets what the one before settled run
        await Promise.resolve();
      }
      drawnWithItsTasks(chat);
      assert.equal(keyboard.holder, popup, "the field was given the keyboard while the copy held the other pane");

      // From here on the chat is drawn only when it asks, as the host draws it.
      drawnWhenAsked(chat, stops);
      const { reads } = focus;
      await waitUntil(() => focus.reads >= reads + 8, 3000);
      assert.notEqual(claims()["p2"], undefined, "the copy did not claim the pane it is on");
      assert.equal(keyboard.holder, holderOf(fieldOf(chat)), "the field did not take the keyboard");
    });
  }
});
