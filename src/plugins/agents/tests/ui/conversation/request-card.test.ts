// The card an agent's request shows in the input card's place, driven through the mounted chat view the way a person
// does: keys and clicks on the card, words typed into its field. The agent's screen is a stand-in that holds the request
// itself, which the stand-in adapter reads back, and the keys the card answers with are those `hc keys` was given.
import { afterEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import type { AgentRequest, RequestAdapter, RequestAnswer } from "@herdr-ade/agent-port";
import { findNode, type ElementNode } from "@herdr-ade/view-program/testing";
import type { RecordedField } from "./bench-base.ts";
import { takeKeyboard } from "./bench-events.ts";
import {
  drawn,
  drawnFor,
  drawnOnce,
  drawnUntil,
  fields,
  hcCalls,
  holderOf,
  keyboard,
  listTerminals,
  program,
  requests,
  resetBench,
  screen,
} from "./bench-mounted.ts";
import {
  click,
  escape,
  fieldOf,
  handlerOf,
  idOf,
  interrupts,
  openChat,
  quiet,
  says,
  type Chat,
} from "./card-driver.ts";

afterEach(resetBench);

/** Draws enough for the chat to read the screen again, which it does once a second. */
const MANY_DRAWS = 600;

/** How long the chat is drawn so that it reads the screen at least twice. */
const TWO_READS_MS = 2200;

/** The answer as the one key name the stand-in adapter turns it into. */
function keyFor(answer: RequestAnswer): string {
  if (answer.kind === "choose") return `choose-${answer.option}`;
  if (answer.kind === "tick") return `tick-${answer.options.join("+")}`;
  return answer.kind === "own" ? `own-${answer.text}` : answer.kind;
}

const adapter: RequestAdapter = {
  read: (text) => (text === "" ? undefined : (JSON.parse(text) as AgentRequest)),
  keys: (_request, answer) => [{ keys: [keyFor(answer)] }],
};

const option = (label: string) => ({ label, description: undefined, ticked: undefined, chosen: false });

function question(
  over: { text?: string; multiple?: boolean; ownAnswer?: boolean; labels?: string[] } = {},
): AgentRequest {
  const { text = "Which parser?", multiple = false, ownAnswer = false, labels = ["Alpha", "Beta", "Gamma"] } = over;
  return {
    kind: "question",
    tabs: [{ label: "Parser", answered: false }],
    tab: 0,
    text,
    multiple,
    options: labels.map(option),
    ownAnswer,
    ownOpen: false,
    cursor: undefined,
    same: text,
  };
}

/** Puts the request on the agent's screen, as the agent's next page or another dialog would. */
function onScreen(request: AgentRequest): void {
  screen.text = JSON.stringify(request);
}

const nodeWithId = (chat: Chat, id: string): ElementNode | undefined =>
  findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === id);

const shows = (chat: Chat, text: string): boolean => says(drawn(chat.view, chat.cx), text);

/** The chat's agent blocks on the request, and the chat is drawn until the card shows it and has the keyboard. */
async function blockedOn(chat: Chat, request: AgentRequest): Promise<Chat> {
  requests.adapter = adapter;
  onScreen(request);
  listTerminals([chat.terminal], "blocked");
  await drawnUntil(chat.view, chat.cx, () => nodeWithId(chat, "chat-request") !== undefined, MANY_DRAWS);
  await drawnUntil(chat.view, chat.cx, () => cardHoldsKeyboard(chat));
  return chat;
}

/** A chat at rest whose agent is blocked on the request. */
async function asked(request: AgentRequest): Promise<Chat> {
  const chat = await openChat();
  await quiet(chat);
  return blockedOn(chat, request);
}

/** The element of the card that takes its keys. */
function keysOf(chat: Chat): ElementNode {
  const node = nodeWithId(chat, "chat-request-keys");
  assert.ok(node !== undefined, "no request card is drawn");
  return node;
}

const cardHoldsKeyboard = (chat: Chat): boolean =>
  keyboard.holder !== undefined &&
  keysOf(chat).calls.some((call) => call.name === "track_focus" && call.args[0] === keyboard.holder);

/** A key pressed on the card. */
function press(chat: Chat, key: string): void {
  const call = keysOf(chat).calls.find(
    (candidate) => candidate.name === "on_action" && candidate.args[0] === `chat-request-card.${key}`,
  );
  assert.ok(call !== undefined, `the card listens to no key ${key}`);
  handlerOf({ tag: "div", calls: [call], children: [] }, "on_action")({}, chat.cx);
}

function optionNode(chat: Chat, label: string): ElementNode {
  const node = findNode(keysOf(chat), (candidate) =>
    candidate.calls.some((call) => call.name === "accessibility_label" && call.args[0] === label),
  );
  assert.ok(node !== undefined, `no option "${label}" is drawn`);
  return node;
}

const highlighted = (chat: Chat, labels = ["Alpha", "Beta", "Gamma"]): string[] =>
  labels.filter((label) =>
    optionNode(chat, label).calls.some((call) => call.name === "selected" && call.args[0] === true),
  );

const ticked = (chat: Chat, labels = ["Alpha", "Beta", "Gamma"]): string[] =>
  labels.filter(
    (label) => findNode(optionNode(chat, label), (node) => String(node.args?.[0]).endsWith("check.svg")) !== undefined,
  );

const keysSent = (): string[][] => hcCalls.filter((call) => call[0] === "keys");

const screenReads = (): number => hcCalls.filter((call) => call[0] === "read").length;

/** Draws the chat for long enough for two reads of the screen, and counts the reads it made and the draws it asked for. */
async function overTwoReads(chat: Chat): Promise<{ reads: number; asks: number }> {
  const before = { reads: screenReads(), asks: chat.cx.notifies };
  const until = performance.now() + TWO_READS_MS;
  while (performance.now() < until) await drawnFor(chat.view, chat.cx, 1);
  return { reads: screenReads() - before.reads, asks: chat.cx.notifies - before.asks };
}

const note = (chat: Chat): ElementNode | undefined => nodeWithId(chat, "chat-request-note");

function ownFieldOf(chat: Chat): RecordedField {
  const field = fields
    .slice(chat.from)
    .filter((candidate) => candidate.placeholder.startsWith("Type your own"))
    .at(-1);
  assert.ok(field !== undefined, "the chat made no field for own words");
  return field;
}

/** Types the words into the card's own field and presses Enter there. */
function answerInOwnWords(chat: Chat, words: string): void {
  const field = ownFieldOf(chat);
  field.text = words;
  field.handlers.get("submit")?.({ shift: false }, chat.cx);
}

/** The mouse going down in the field for the person's own words: its wrapper hears it, and then the chat's root does. */
function pressOwnField(chat: Chat): void {
  const frame = drawn(chat.view, chat.cx);
  const holder = holderOf(ownFieldOf(chat));
  assert.ok(holder !== undefined, "the field for own words is drawn nowhere");
  takeKeyboard(holder);
  for (const id of ["chat-request-own", "chat-root"]) {
    const node = findNode(frame, (candidate) => idOf(candidate) === id);
    if (node?.calls.some((call) => call.name === "on_mouse_down") === true)
      handlerOf(node, "on_mouse_down")({}, chat.cx);
  }
}

/** ↑ in the field for the person's own words, as its wrapper hears it. */
function upInOwnField(chat: Chat): void {
  const call = nodeWithId(chat, "chat-request-own")?.calls.find(
    (candidate) => candidate.name === "on_action" && candidate.args[0] === "chat-request-card.up",
  );
  assert.ok(call !== undefined, "the own field listens to no ↑");
  handlerOf({ tag: "div", calls: [call], children: [] }, "on_action")({}, chat.cx);
}

/** Esc in the field for the person's own words, which that field's wrapper hears as the card's Esc. */
function escapeInOwnField(chat: Chat): void {
  const wrapper = nodeWithId(chat, "chat-request-own");
  const call = wrapper?.calls.find(
    (candidate) => candidate.name === "on_action" && candidate.args[0] === "chat-request-card.escape",
  );
  assert.ok(call !== undefined, "the own field listens to no Esc");
  handlerOf(wrapper, "on_action")({}, chat.cx);
}

/**
 * An Esc on the request card, then the chat's own Esc `later` milliseconds after it on a clock that stands still in
 * between. The agent is reported working just before, with the card still drawn, so the chat's Esc would interrupt it.
 */
function escapeThenChatEscape(chat: Chat, onCard: () => void, later: number): void {
  listTerminals([chat.terminal], "working");
  let time = Date.now();
  const clock = mock.method(Date, "now", () => time);
  try {
    onCard();
    time += later;
    escape(chat);
  } finally {
    clock.mock.restore();
  }
}

/** Draws until the card's answer went out and whatever else the two presses set going has run. */
async function answeredAndStill(chat: Chat): Promise<void> {
  await drawnUntil(chat.view, chat.cx, () => keysSent().length > 0);
  await quiet(chat);
}

describe("the request card of a blocked agent", () => {
  it("takes the input card's place and holds the keyboard", async () => {
    const chat = await asked(question());
    assert.equal(shows(chat, "Which parser?"), true);
    assert.equal(nodeWithId(chat, "chat-card"), undefined);
    assert.equal(cardHoldsKeyboard(chat), true);
    assert.deepEqual(highlighted(chat), ["Alpha"]);
  });

  it("holds the keyboard for a request that arrives before the chat is at rest", async () => {
    const chat = await blockedOn(await openChat(), question());
    assert.equal(cardHoldsKeyboard(chat), true);
  });

  it("leaves the own field and the keyboard alone while a blocked agent shows no readable request", async () => {
    const chat = await openChat();
    await quiet(chat);
    requests.adapter = adapter;
    const own = ownFieldOf(chat);
    const composerField = fieldOf(chat);
    own.text = "half typed";
    const before = { sets: own.sets.length, focuses: composerField.focuses };
    listTerminals([chat.terminal], "blocked");
    const { reads } = await overTwoReads(chat);
    assert.ok(reads >= 2, "the screen was not read over and over");
    assert.equal(own.sets.length, before.sets, "the own field was cleared");
    assert.equal(own.text, "half typed");
    assert.equal(composerField.focuses, before.focuses, "the keyboard was taken again");
    assert.equal(keyboard.holder, holderOf(composerField));
  });

  it("gives the card the keyboard once it is drawn, for a request that arrived while the chat was not drawn", async () => {
    const chat = await openChat();
    await quiet(chat);
    requests.adapter = adapter;
    onScreen(question());
    const composerField = fieldOf(chat);
    const focuses = composerField.focuses;
    listTerminals([chat.terminal], "blocked");
    // Nothing draws the chat meanwhile: after three asks for a draw go unanswered, its commands run all the same.
    await new Promise((resolve) => setTimeout(resolve, 2000));
    assert.ok(
      hcCalls.some((call) => call[0] === "read"),
      "the screen was not read while the chat was not drawn",
    );
    assert.equal(composerField.focuses, focuses, "the keyboard was taken with no card drawn");
    await drawnUntil(chat.view, chat.cx, () => cardHoldsKeyboard(chat));
  });

  it("moves the highlight with ↓ and ticks with a digit on a question of several options", async () => {
    const chat = await asked(question({ multiple: true }));
    press(chat, "down");
    assert.deepEqual(highlighted(chat), ["Beta"]);
    assert.deepEqual(ticked(chat), []);
    press(chat, "3");
    assert.deepEqual(highlighted(chat), ["Gamma"]);
    assert.deepEqual(ticked(chat), ["Gamma"]);
    await quiet(chat);
    assert.deepEqual(keysSent(), []);
  });

  it("sends the keys of the highlighted option on Enter, with no note", async () => {
    const chat = await asked(question());
    press(chat, "down");
    press(chat, "enter");
    await drawnUntil(chat.view, chat.cx, () => keysSent().length > 0 && !shows(chat, "Sending…"));
    assert.deepEqual(keysSent(), [["keys", chat.terminal, "choose-1"]]);
    assert.equal(note(chat), undefined);
  });

  it("sends the keys of the option clicked", async () => {
    const chat = await asked(question());
    click(chat, "Gamma");
    await drawnUntil(chat.view, chat.cx, () => keysSent().length > 0);
    assert.deepEqual(keysSent(), [["keys", chat.terminal, "choose-2"]]);
  });

  it("gives its field the keyboard on the own-words number, and Enter there sends the words", async () => {
    const chat = await asked(question({ ownAnswer: true }));
    press(chat, "4");
    assert.equal(keyboard.holder, holderOf(ownFieldOf(chat)));
    const setsBefore = ownFieldOf(chat).sets.length;
    answerInOwnWords(chat, "  a third way  ");
    await drawnUntil(chat.view, chat.cx, () => keysSent().length > 0 && !shows(chat, "Sending…"));
    assert.deepEqual(keysSent(), [["keys", chat.terminal, "own-a third way"]]);
    assert.deepEqual(ownFieldOf(chat).sets.slice(setsBefore), [""]);
  });

  it("keeps the keyboard in its field at a click there, with no option highlighted, and Enter sends the words", async () => {
    const chat = await asked(question({ ownAnswer: true }));
    pressOwnField(chat);
    await quiet(chat);
    assert.equal(keyboard.holder, holderOf(ownFieldOf(chat)));
    assert.deepEqual(highlighted(chat), []);
    answerInOwnWords(chat, "a third way");
    await drawnUntil(chat.view, chat.cx, () => keysSent().length > 0 && !shows(chat, "Sending…"));
    assert.deepEqual(keysSent(), [["keys", chat.terminal, "own-a third way"]]);
  });

  it("stays on its field while the same question is read again", async () => {
    const chat = await asked(question({ ownAnswer: true }));
    pressOwnField(chat);
    const { reads } = await overTwoReads(chat);
    assert.ok(reads >= 2, `the screen was read ${reads} times`);
    assert.equal(keyboard.holder, holderOf(ownFieldOf(chat)));
    assert.deepEqual(highlighted(chat), []);
  });

  it("goes back to the options with ↑ from its field, which keeps the words", async () => {
    const chat = await asked(question({ ownAnswer: true }));
    for (let step = 0; step < 3; step += 1) press(chat, "down");
    assert.equal(keyboard.holder, holderOf(ownFieldOf(chat)));
    ownFieldOf(chat).text = "half typed";
    upInOwnField(chat);
    await drawnUntil(chat.view, chat.cx, () => cardHoldsKeyboard(chat));
    assert.deepEqual(highlighted(chat), ["Gamma"]);
    assert.equal(ownFieldOf(chat).text, "half typed");
  });

  it("starts over for another request: first option, no tick, empty field, the keyboard back on the card", async () => {
    const chat = await asked(question({ multiple: true, ownAnswer: true }));
    press(chat, "2");
    press(chat, "4");
    assert.equal(keyboard.holder, holderOf(ownFieldOf(chat)));
    ownFieldOf(chat).text = "half typed";
    onScreen(question({ text: "Which tests?", multiple: true, ownAnswer: true }));
    await drawnUntil(chat.view, chat.cx, () => shows(chat, "Which tests?"), MANY_DRAWS);
    await drawnUntil(chat.view, chat.cx, () => cardHoldsKeyboard(chat));
    assert.deepEqual(highlighted(chat), ["Alpha"]);
    assert.deepEqual(ticked(chat), []);
    assert.equal(ownFieldOf(chat).text, "");
  });

  it("sends no key and says so when the request changed before the answer, until an answer is sent", async () => {
    const chat = await asked(question());
    const other = JSON.stringify(question({ text: "Which tests?" }));
    let read = 0;
    // Only the reading made for the answer sees the other dialog; the ones after see the request still shown.
    program.answers = (args) =>
      args[0] === "read" && (read += 1) === 1 ? { code: 0, stdout: other, stderr: "" } : undefined;
    press(chat, "enter");
    await drawnUntil(chat.view, chat.cx, () => note(chat) !== undefined);
    const changed =
      "The terminal showed something else when the answer was about to go out, so nothing was sent. The card shows it as it is now.";
    assert.equal(shows(chat, changed), true);
    assert.deepEqual(keysSent(), []);
    await quiet(chat);
    assert.notEqual(note(chat), undefined);
    press(chat, "enter");
    await drawnUntil(chat.view, chat.cx, () => keysSent().length > 0 && !shows(chat, "Sending…"));
    assert.deepEqual(keysSent(), [["keys", chat.terminal, "choose-0"]]);
    assert.equal(note(chat), undefined);
  });

  it("asks for no draw over two reads of the screen while its card shows", async () => {
    const chat = await asked(question());
    await quiet(chat);
    const { reads, asks } = await overTwoReads(chat);
    assert.ok(reads >= 2, `the screen was read ${reads} times`);
    assert.equal(asks, 0);
  });

  it("asks for no draw over two reads of a blocked agent whose request cannot be read", async () => {
    const chat = await openChat();
    requests.adapter = adapter;
    listTerminals([chat.terminal], "blocked");
    await quiet(chat);
    const { reads, asks } = await overTwoReads(chat);
    assert.ok(reads >= 2, `the screen was read ${reads} times`);
    assert.equal(asks, 0);
  });

  it("asks for one draw for one ↓", async () => {
    const chat = await asked(question());
    await quiet(chat);
    const asks = chat.cx.notifies;
    press(chat, "down");
    await quiet(chat);
    assert.equal(chat.cx.notifies - asks, 1);
    assert.deepEqual(highlighted(chat), ["Beta"]);
  });

  it("keeps the words typed into its field once the sent answer has arrived", async () => {
    const chat = await asked(question({ ownAnswer: true }));
    await quiet(chat);
    const own = ownFieldOf(chat);
    own.text = "half typed";
    press(chat, "enter");
    // The one draw lets the answer go out; its arrival empties the field, and nothing is drawn until the words are typed.
    await drawnOnce(chat.view, chat.cx, () => own.text === "");
    own.text = "and one more thing";
    await quiet(chat);
    assert.deepEqual(keysSent(), [["keys", chat.terminal, "choose-0"]]);
    assert.equal(ownFieldOf(chat).text, "and one more thing");
  });

  it("gives the keyboard to no field while its terminal is gone from the app, and to the card once it is back", async () => {
    const chat = await asked(question());
    await quiet(chat);
    const composerField = fieldOf(chat);
    const focuses = composerField.focuses;
    listTerminals([]);
    // The first look for the card's node draws at once, so the chat reads the app's list before the card's next tick.
    await drawnUntil(chat.view, chat.cx, () => nodeWithId(chat, "chat-request") === undefined);
    await quiet(chat);
    assert.equal(composerField.focuses, focuses, "the keyboard went to a field that is not drawn");
    listTerminals([chat.terminal], "blocked");
    await drawnUntil(chat.view, chat.cx, () => nodeWithId(chat, "chat-request") !== undefined, MANY_DRAWS);
    await drawnUntil(chat.view, chat.cx, () => cardHoldsKeyboard(chat));
  });

  for (const later of [0, 149]) {
    it(`dismisses once on Esc and interrupts nothing with the chat's own Esc ${later} ms after it`, async () => {
      const chat = await asked(question());
      escapeThenChatEscape(chat, () => press(chat, "escape"), later);
      await answeredAndStill(chat);
      assert.deepEqual(keysSent(), [["keys", chat.terminal, "dismiss"]]);
      assert.deepEqual(interrupts(), []);
    });
  }

  it("dismisses on Esc and interrupts the working agent with the chat's own Esc 150 ms after it", async () => {
    const chat = await asked(question());
    escapeThenChatEscape(chat, () => press(chat, "escape"), 150);
    await answeredAndStill(chat);
    assert.deepEqual(keysSent(), [["keys", chat.terminal, "dismiss"]]);
    assert.deepEqual(interrupts(), [["interrupt", chat.terminal]]);
  });

  it("dismisses on Esc in the own field holding words, and that press interrupts nothing", async () => {
    const chat = await asked(question({ ownAnswer: true }));
    press(chat, "4");
    assert.equal(keyboard.holder, holderOf(ownFieldOf(chat)));
    ownFieldOf(chat).text = "half typed";
    escapeThenChatEscape(chat, () => escapeInOwnField(chat), 0);
    await answeredAndStill(chat);
    assert.deepEqual(keysSent(), [["keys", chat.terminal, "dismiss"]]);
    assert.deepEqual(interrupts(), []);
  });

  it("sends nothing on Esc while an answer is on its way, and the chat's own Esc interrupts", async () => {
    const chat = await asked(question());
    press(chat, "enter");
    escapeThenChatEscape(chat, () => press(chat, "escape"), 0);
    await answeredAndStill(chat);
    assert.deepEqual(keysSent(), [["keys", chat.terminal, "choose-0"]]);
    assert.deepEqual(interrupts(), [["interrupt", chat.terminal]]);
  });

  it("leaves once the agent is no longer blocked, and the input card comes back", async () => {
    const chat = await asked(question());
    listTerminals([chat.terminal], "idle");
    await drawnUntil(chat.view, chat.cx, () => nodeWithId(chat, "chat-request") === undefined);
    await drawnUntil(chat.view, chat.cx, () => nodeWithId(chat, "chat-card") !== undefined);
  });
});
