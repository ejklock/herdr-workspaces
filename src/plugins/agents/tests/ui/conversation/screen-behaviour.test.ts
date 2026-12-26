// What a person sees of the chat view as time and the app move on, driven through the mounted view: the conversation
// that follows its newest row and the button back to it, the content and the new turns that ease in, the keyboard that
// follows Herdr's focus, and the rows of the messages that wait.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { findNode, type ElementNode } from "@herdr-ade/view-program/testing";
import { takeKeyboard } from "./bench-events.ts";
import {
  arriving,
  drawn,
  drawnFor,
  drawnUntil,
  drawnUntilStill,
  fields,
  holderOf,
  keyboard,
  layOut,
  listedPanes,
  listTerminals,
  resetBench,
  start,
  TERMINAL,
  waitUntil,
} from "./bench-mounted.ts";
import {
  asksOver,
  begin,
  enter,
  enterWithModifier,
  fieldOf,
  handlerOf,
  idOf,
  openChat,
  quiet,
  tellSizes,
  says,
  sends,
  type,
  works,
  type Chat,
} from "./card-driver.ts";
import { longTranscript } from "./long-transcript.ts";

const { focus, sendCommand } = await import("./bench-herdr.ts");

afterEach(() => {
  resetBench();
  focus.pane = undefined;
});

/** The most draws waited for something the transcript brings: the follower of the bench looks again once a second. */
const ARRIVAL_DRAWS = 600;

const byId = (tree: ElementNode, id: string): ElementNode | undefined => findNode(tree, (node) => idOf(node) === id);

/** The nodes under `tree` whose id starts with the prefix, in drawing order. */
function withIdPrefix(tree: ElementNode, prefix: string): ElementNode[] {
  const own = String(idOf(tree) ?? "").startsWith(prefix) ? [tree] : [];
  return [...own, ...tree.children.flatMap((child) => (typeof child === "string" ? [] : withIdPrefix(child, prefix)))];
}

const argumentOf = (node: ElementNode, name: string): unknown => node.calls.find((call) => call.name === name)?.args[0];

/** Where an element that eases in is drawn: faded and below its place, or in it. */
function placeOf(node: ElementNode | undefined): "start" | "placed" {
  assert.ok(node !== undefined, "the element that eases in is not drawn");
  const [opacity, top] = [argumentOf(node, "opacity"), Number(argumentOf(node, "top"))];
  if (opacity === 0 && top > 0) return "start";
  assert.deepEqual([opacity, top], [1, 0], "drawn neither at its start nor in its place");
  return "placed";
}

/** The values with each run of equal neighbours taken once. */
const changes = <T>(values: readonly T[]): T[] => values.filter((value, at) => at === 0 || value !== values[at - 1]);

/** The turns of the transcript after the first `from` ones, up to `to`, as the follower would read them. */
const turnsBetween = (from: number, to: number) => longTranscript(to).slice(longTranscript(from).length);

/** The person's next turn after the two the chat opens with, saying the text. */
function turnSaying(text: string) {
  const [person, ...rest] = turnsBetween(2, 3);
  assert.ok(person !== undefined);
  const record = JSON.parse(person.text) as { message: { content: string } };
  record.message.content = text;
  const written = JSON.stringify(record);
  return [{ start: person.start, end: person.start + Buffer.byteLength(written) + 1, text: written }, ...rest];
}

const turnIds = (chat: Chat): string[] => withIdPrefix(drawn(chat.view, chat.cx), "turn-").map((n) => String(idOf(n)));

/** The scroll handle of the kit's stand-in, which a test moves as Herdr would and which counts the times it is read. */
function scrollArea(chat: Chat) {
  const area = byId(drawn(chat.view, chat.cx), "chat-scroll");
  assert.ok(area !== undefined, "no scroll area is drawn");
  const handle = argumentOf(area, "track_scroll") as {
    scrolls: number[];
    offset(): { x: number; y: number };
    content_size(): { width: number; height: number };
  };
  const at = { offset: 0, content: 600, reads: 0 };
  handle.offset = () => {
    at.reads += 1;
    return { x: 0, y: at.offset };
  };
  handle.content_size = () => ({ width: 800, height: at.content });
  return {
    at,
    scrolls: handle.scrolls,
    /** Waits until the chat has looked at the area twice more. */
    looked: async (): Promise<void> => {
      const before = at.reads;
      await waitUntil(() => at.reads >= before + 2, 2000);
    },
  };
}

/** The index in the scroll area of the marker under the last row, which is what the area is asked to show to follow. */
function newestRow(chat: Chat): number {
  const area = byId(drawn(chat.view, chat.cx), "chat-scroll");
  const at = area?.children.findIndex((child) => typeof child !== "string" && idOf(child) === "chat-bottom") ?? -1;
  assert.ok(at > 0, "no marker is drawn under the rows");
  return at;
}

/** The button back to the newest row while it shows and can be pressed; undefined while it is hidden. */
function latestButton(chat: Chat): ElementNode | undefined {
  const button = byId(drawn(chat.view, chat.cx), "chat-jump");
  assert.ok(button !== undefined && says(button, "Latest"), "no Latest button is in the tree");
  const clickable = button.calls.some((call) => call.name === "on_click");
  assert.equal(argumentOf(button, "opacity"), clickable ? 1 : 0);
  return clickable ? button : undefined;
}

/** A chat at the bottom of a conversation longer than its area, once it has looked at where it is. */
async function atTheBottom() {
  const chat = await openChat();
  await quiet(chat);
  tellSizes(chat);
  const area = scrollArea(chat);
  Object.assign(area.at, { content: 2000, offset: 1400 });
  await area.looked();
  await quiet(chat);
  return { chat, area };
}

/** The same chat once the person has scrolled up, after it asked for the draw that shows it. */
async function scrolledUp() {
  const { chat, area } = await atTheBottom();
  const asked = await asksOver(chat, 500, () => {
    area.at.offset = 200;
  });
  assert.ok(asked > 0, "the chat asked for no draw when the person scrolled up");
  return { chat, area };
}

async function turnArrives(chat: Chat): Promise<void> {
  const shown = turnIds(chat).length;
  arriving.lines = turnsBetween(2, 3);
  await drawnUntil(chat.view, chat.cx, () => turnIds(chat).length > shown, ARRIVAL_DRAWS);
}

describe("the conversation at its newest row", () => {
  it("stays there as a turn arrives, and shows no Latest button", async () => {
    const { chat, area } = await atTheBottom();
    const before = newestRow(chat);
    await turnArrives(chat);
    assert.ok(newestRow(chat) > before, "the turn that arrived added no row");
    // Its blocks are mounted by the draw after the one that brought it, which then takes the area to its end.
    await quiet(chat);
    assert.equal(area.scrolls.at(-1), newestRow(chat));
    assert.equal(latestButton(chat), undefined);
  });

  it("is shown again when the content grows under it, with no Latest button", async () => {
    const { chat, area } = await atTheBottom();
    const before = area.scrolls.length;
    area.at.content = 2400;
    await drawnUntil(chat.view, chat.cx, () => area.scrolls.length > before);
    assert.ok(area.scrolls.length > before, "the area was not asked to show the newest row");
    assert.equal(area.scrolls.at(-1), newestRow(chat));
    assert.equal(latestButton(chat), undefined);
  });
});

describe("the conversation the person scrolled up", () => {
  it("shows the Latest button and keeps its place as a turn arrives", async () => {
    const { chat, area } = await scrolledUp();
    assert.ok(latestButton(chat) !== undefined, "no Latest button shows");
    const before = area.scrolls.length;
    await turnArrives(chat);
    await area.looked();
    assert.equal(area.scrolls.length, before, "the area was moved from where the person left it");
    assert.ok(latestButton(chat) !== undefined, "the Latest button went as the turn arrived");
  });

  it("goes to the newest row on a press of Latest, which hides the button", async () => {
    const { chat, area } = await scrolledUp();
    const before = area.scrolls.length;
    handlerOf(latestButton(chat), "on_click")({}, chat.cx);
    await drawnUntil(chat.view, chat.cx, () => area.scrolls.length > before && latestButton(chat) === undefined);
    assert.equal(area.scrolls.at(-1), newestRow(chat));
    assert.equal(latestButton(chat), undefined);
  });
});

/** Draws the chat each time it asks for a draw, and only then, showing `seen` every tree, until `done` holds. */
async function drawnAsAsked(chat: Chat, seen: (tree: ElementNode) => void, done: () => boolean): Promise<void> {
  const { notify } = chat.cx;
  chat.cx.notify = () => {
    notify();
    queueMicrotask(() => seen(drawn(chat.view, chat.cx)));
  };
  try {
    await waitUntil(done, 3000);
  } finally {
    chat.cx.notify = notify;
  }
}

describe("the entrance of the chat", () => {
  it("is not made before the chat is laid out, and after it draws the content at its start, then in its place", async () => {
    const chat = begin(TERMINAL);
    const { view, cx } = chat;
    await drawnUntilStill(view, cx);
    assert.equal(placeOf(byId(drawn(view, cx), "chat-content")), "start");
    const places: string[] = [];
    const seen = (tree: ElementNode): void => void places.push(placeOf(byId(tree, "chat-content")));
    const shown = drawnAsAsked(chat, seen, () => places.at(-1) === "placed");
    layOut(view, cx);
    seen(drawn(view, cx));
    await shown;
    assert.deepEqual(changes(places), ["start", "placed"]);
  });

  it("draws each turn that arrives later at its start, then in its place, once", async () => {
    const chat = await openChat();
    await drawnUntil(chat.view, chat.cx, () => placeOf(byId(drawn(chat.view, chat.cx), "chat-content")) === "placed");
    await quiet(chat);
    const opening = turnIds(chat);
    assert.deepEqual(
      withIdPrefix(drawn(chat.view, chat.cx), "turn-").map(placeOf),
      opening.map(() => "placed"),
    );

    const places = new Map<string, string[]>();
    const seen = (tree: ElementNode): void => {
      for (const turn of withIdPrefix(tree, "turn-")) {
        const id = String(idOf(turn));
        if (!opening.includes(id)) places.set(id, [...(places.get(id) ?? []), placeOf(turn)]);
      }
    };
    const inPlace = (turns: number) => (): boolean =>
      places.size === turns && [...places.values()].every((looks) => looks.at(-1) === "placed");
    arriving.lines = turnsBetween(2, 3);
    await drawnAsAsked(chat, seen, inPlace(1));
    await quiet(chat);
    arriving.lines = turnsBetween(3, 4);
    await drawnAsAsked(chat, seen, inPlace(2));

    assert.deepEqual([...places.values()].map(changes), [
      ["start", "placed"],
      ["start", "placed"],
    ]);
  });
});

/** Something else of the window, such as another pane's terminal, that takes the keyboard from the chat. */
const elsewhere = {};

const hasKeyboard = (chat: Chat): boolean => keyboard.holder === holderOf(fieldOf(chat));

const chatPane = (pane: string) => ({ pane, terminal: null, tab: "tab", mod: "chat-view", branch: null });

describe("the keyboard as Herdr's focus moves", () => {
  it("goes to the field when the chat is sent the focus command", async () => {
    const chat = await openChat();
    await quiet(chat);
    takeKeyboard(elsewhere);
    await drawnUntilStill(chat.view, chat.cx);
    assert.equal(keyboard.holder, elsewhere);
    await asksOver(chat, 500, () => sendCommand("focus"));
    assert.ok(hasKeyboard(chat), "the field did not take the keyboard");
  });

  it("goes to the field when the focus moves onto the chat's pane, and not to another pane", async () => {
    listedPanes.push(chatPane("p1"));
    focus.pane = "p1";
    const chat = await openChat();
    await quiet(chat);
    takeKeyboard(elsewhere);
    focus.pane = "p2";
    await drawnUntilStill(chat.view, chat.cx);
    assert.equal(keyboard.holder, elsewhere);
    await asksOver(chat, 500, () => {
      focus.pane = "p1";
    });
    assert.ok(hasKeyboard(chat), "the field did not take the keyboard");
  });

  it("never goes to the copy that only looks at the queue", async () => {
    takeKeyboard(elsewhere);
    listedPanes.push(chatPane("p1"));
    focus.pane = "p1";
    const { view, cx } = start({ role: "host" });
    await drawnFor(view, cx, 40);
    sendCommand("focus");
    focus.pane = "p2";
    await drawnFor(view, cx, 40);
    focus.pane = "p1";
    await drawnFor(view, cx, 40);
    assert.equal(keyboard.holder, elsewhere);
    assert.equal(fields.length, 0);
  });
});

const pendingRows = (chat: Chat): ElementNode[] => withIdPrefix(drawn(chat.view, chat.cx), "pending-message-");

describe("a message sent that the conversation does not show yet", () => {
  it("is a pending row until the transcript shows it", async () => {
    const chat = await openChat();
    type(chat, "hello");
    enter(chat);
    await drawnUntil(chat.view, chat.cx, () => pendingRows(chat).length > 0);
    await quiet(chat);
    const [row] = pendingRows(chat);
    assert.equal(pendingRows(chat).length, 1);
    assert.ok(row !== undefined && says(row, "hello") && says(row, "Sending…"), "the row does not show the message");

    const asked = await asksOver(chat, 1500, () => {
      arriving.lines = turnSaying("hello");
    });
    assert.ok(asked > 0, "the chat asked for no draw when the transcript showed the message");
    assert.deepEqual(pendingRows(chat), []);
    assert.ok(says(drawn(chat.view, chat.cx), "hello"), "the message is not in the conversation");
  });
});

describe("the copy that only looks at the queue, with every chat pane closed", () => {
  it("sends the queued message once, when the agent turns idle and not before", async () => {
    const chat = await openChat("working");
    type(chat, "later");
    enterWithModifier(chat);
    await drawnUntil(chat.view, chat.cx, () => works(drawn(chat.view, chat.cx), "Send now"));
    chat.view.close(chat.cx);
    const host = start({ role: "host" });
    await drawnFor(host.view, host.cx, 60);
    assert.deepEqual(sends(), []);
    listTerminals([chat.terminal], "idle");
    await waitUntil(() => sends().length > 0, 2000);
    await drawnFor(host.view, host.cx, 60);
    assert.deepEqual(sends(), [["send", chat.terminal, "--", "later"]]);
  });
});
