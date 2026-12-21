// ↑ and ↓ among the sent messages and the split of the arrows between that history and the list of sub-agents, through the
// mounted chat view: what a recall brings back and writes, the draft kept and given back, the caret inside a message of several
// lines, the edit that ends the browsing, the key context the field's wrapper takes, and where each key of the list goes.
// Everything is read from what the chat draws, the field's text and caret, and the calls the stand-ins recorded.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { findNode } from "@herdr-ade/view-program/testing";
import { drawn, drawnUntil, listTerminals, resetBench, transcript } from "../conversation/bench-mounted.ts";
import {
  begin,
  click,
  dropFiles,
  fieldOf,
  freshTerminal,
  idOf,
  listKey,
  openChat,
  opened,
  quiet,
  sends,
  type,
  works,
  type Chat,
} from "../conversation/card-driver.ts";
import { transcriptWithSubAgent } from "../conversation/sub-agent-transcript.ts";
import { caretOf, placeCaret, typeWithCaret } from "./completion-menu-driver.ts";

afterEach(resetBench);

const NEWEST = "Turn 1: tidy the parser and cover the empty case.";
const OLDER = "Turn 0: tidy the parser and cover the empty case.";

/** ↑ or ↓ as the field's wrapper hears it, whatever the key context the wrapper has now. */
function arrow(chat: Chat, key: "up" | "down"): void {
  const wrapper = findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "chat-field");
  const action = wrapper?.calls.find(
    (call) => call.name === "on_action" && call.args[0] === `chat-input-history.${key}`,
  );
  const handler = action?.args.at(-1);
  assert.equal(typeof handler, "function", `the field listens to no sent-message key ${key}`);
  (handler as (payload: unknown, cx: Chat["cx"]) => void)({}, chat.cx);
}

/** The key contexts the field's wrapper has in the latest draw. */
function contextsOf(chat: Chat): string[] {
  const wrapper = findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "chat-field");
  assert.ok(wrapper !== undefined, "the chat draws no field");
  return wrapper.calls.filter((call) => call.name === "key_context").map((call) => String(call.args[0]));
}

/** Draws until the field holds the text. */
async function fieldHolds(chat: Chat, text: string): Promise<void> {
  await drawnUntil(chat.view, chat.cx, () => fieldOf(chat).text === text);
  assert.equal(fieldOf(chat).text, text);
}

/** The person sends the text with the Send button and the field is emptied, so the message is a pending one. */
async function sendsAndEmpties(chat: Chat, text: string): Promise<void> {
  type(chat, text);
  click(chat, "Send");
  await drawnUntil(chat.view, chat.cx, () => sends().length > 0);
  await fieldHolds(chat, "");
  await quiet(chat);
}

/** A second pane on the chat's terminal: it takes the draft the shared composer keeps for it, which is where the draft can be read. */
async function draftKept(chat: Chat): Promise<string> {
  const other = await opened(begin(chat.terminal));
  return fieldOf(other).text;
}

describe("↑ in the field", () => {
  it("brings back the newest message of the transcript into an empty field, with the caret at its end", async () => {
    const chat = await openChat();
    arrow(chat, "up");
    await fieldHolds(chat, NEWEST);
    assert.deepEqual(caretOf(chat), { start: NEWEST.length, end: NEWEST.length });
  });

  it("brings back a message sent from the card, before the transcript holds it, ahead of the transcript's, and goes older on each press", async () => {
    const chat = await openChat();
    await sendsAndEmpties(chat, "just sent");
    arrow(chat, "up");
    await fieldHolds(chat, "just sent");
    arrow(chat, "up");
    await fieldHolds(chat, NEWEST);
    arrow(chat, "up");
    await fieldHolds(chat, OLDER);
  });

  it("stays on the oldest message, with the caret at the start, when no older one is left", async () => {
    const chat = await openChat();
    arrow(chat, "up");
    await fieldHolds(chat, NEWEST);
    arrow(chat, "up");
    await fieldHolds(chat, OLDER);
    arrow(chat, "up");
    await quiet(chat);
    assert.equal(fieldOf(chat).text, OLDER);
    assert.deepEqual(caretOf(chat), { start: 0, end: 0 });
  });

  it("leaves an empty field empty, with the caret at the start, when nothing was sent", async () => {
    const terminal = freshTerminal();
    listTerminals([terminal], "idle");
    transcript.lines = [];
    const chat = await opened(begin(terminal));
    arrow(chat, "up");
    await quiet(chat);
    assert.equal(fieldOf(chat).text, "");
    assert.deepEqual(caretOf(chat), { start: 0, end: 0 });
  });

  it("moves the caret up a line, and brings back nothing, inside a draft of several lines", async () => {
    const chat = await openChat();
    typeWithCaret(chat, "first line\nsecond line");
    arrow(chat, "up");
    await quiet(chat);
    assert.equal(fieldOf(chat).text, "first line\nsecond line");
    assert.deepEqual(caretOf(chat), { start: 10, end: 10 });
  });
});

describe("↓ in the field", () => {
  it("goes back to the newer message, and past the newest gives back the draft the person had before the first ↑", async () => {
    const chat = await openChat();
    typeWithCaret(chat, "my draft", 0);
    arrow(chat, "up");
    await fieldHolds(chat, NEWEST);
    arrow(chat, "up");
    await fieldHolds(chat, OLDER);
    arrow(chat, "down");
    await fieldHolds(chat, NEWEST);
    assert.deepEqual(caretOf(chat), { start: NEWEST.length, end: NEWEST.length });
    arrow(chat, "down");
    await fieldHolds(chat, "my draft");
    assert.deepEqual(caretOf(chat), { start: "my draft".length, end: "my draft".length });
  });

  it("moves the caret to the end of a draft the person was not browsing, and changes no text", async () => {
    const chat = await openChat();
    typeWithCaret(chat, "my draft", 3);
    arrow(chat, "down");
    await quiet(chat);
    assert.equal(fieldOf(chat).text, "my draft");
    assert.deepEqual(caretOf(chat), { start: 8, end: 8 });
  });
});

describe("a message brought back", () => {
  it("is the draft the composer keeps, and the draft given back after ↓ is what it keeps then", async () => {
    const chat = await openChat();
    arrow(chat, "up");
    await fieldHolds(chat, NEWEST);
    assert.equal(await draftKept(chat), NEWEST);
    arrow(chat, "down");
    await fieldHolds(chat, "");
    await quiet(chat);
    assert.equal(await draftKept(chat), "");
  });

  it("is moved through a line at a time when it has several, and ↓ past its last line goes to the newer message", async () => {
    const chat = await openChat();
    await sendsAndEmpties(chat, "first line\nsecond line");
    arrow(chat, "up");
    await fieldHolds(chat, "first line\nsecond line");
    assert.deepEqual(caretOf(chat), { start: 10, end: 10 });
    arrow(chat, "down");
    await quiet(chat);
    assert.equal(fieldOf(chat).text, "first line\nsecond line");
    assert.deepEqual(caretOf(chat), { start: 21, end: 21 });
    arrow(chat, "up");
    await quiet(chat);
    assert.equal(fieldOf(chat).text, "first line\nsecond line");
    assert.deepEqual(caretOf(chat), { start: 10, end: 10 });
    arrow(chat, "down");
    await quiet(chat);
    assert.deepEqual(caretOf(chat), { start: 21, end: 21 });
    arrow(chat, "down");
    await fieldHolds(chat, "");
  });

  it("ends its browsing at an edit: ↓ then keeps the edited text, and the draft kept before is never given back", async () => {
    const chat = await openChat();
    typeWithCaret(chat, "my draft", 0);
    arrow(chat, "up");
    await fieldHolds(chat, NEWEST);
    typeWithCaret(chat, `${NEWEST}!`);
    arrow(chat, "down");
    await quiet(chat);
    assert.equal(fieldOf(chat).text, `${NEWEST}!`);
    assert.deepEqual(caretOf(chat), { start: NEWEST.length + 1, end: NEWEST.length + 1 });
  });

  it("keeps its browsing for a change that leaves the text as it is", async () => {
    const chat = await openChat();
    typeWithCaret(chat, "my draft", 0);
    arrow(chat, "up");
    await fieldHolds(chat, NEWEST);
    typeWithCaret(chat, NEWEST);
    arrow(chat, "down");
    await fieldHolds(chat, "my draft");
  });

  it("does not take its browsing up again when the edit is undone: the same text typed back is a draft", async () => {
    const chat = await openChat();
    typeWithCaret(chat, "my draft", 0);
    arrow(chat, "up");
    await fieldHolds(chat, NEWEST);
    typeWithCaret(chat, `${NEWEST}!`);
    typeWithCaret(chat, NEWEST);
    arrow(chat, "down");
    await quiet(chat);
    assert.equal(fieldOf(chat).text, NEWEST);
    assert.deepEqual(caretOf(chat), { start: NEWEST.length, end: NEWEST.length });
  });

  it("goes on while the terminal is not listed by the app and again is: ↓ gives back the draft kept", async () => {
    const chat = await openChat();
    typeWithCaret(chat, "my draft", 0);
    arrow(chat, "up");
    await fieldHolds(chat, NEWEST);
    listTerminals([]);
    await quiet(chat);
    listTerminals([chat.terminal], "idle");
    await quiet(chat);
    assert.equal(fieldOf(chat).text, NEWEST);
    arrow(chat, "down");
    await fieldHolds(chat, "my draft");
  });
});

describe("the key context of the field", () => {
  it("is the history's while the field is empty, and while it shows a message brought back, and not for a draft typed or edited", async () => {
    const chat = await openChat();
    assert.deepEqual(contextsOf(chat), ["ChatInputHistory"]);
    typeWithCaret(chat, "typed");
    await quiet(chat);
    assert.deepEqual(contextsOf(chat), []);
    typeWithCaret(chat, "");
    await quiet(chat);
    arrow(chat, "up");
    await fieldHolds(chat, NEWEST);
    await quiet(chat);
    assert.deepEqual(contextsOf(chat), ["ChatInputHistory"]);
    typeWithCaret(chat, `${NEWEST}!`);
    await quiet(chat);
    assert.deepEqual(contextsOf(chat), []);
  });

  it("is the history's for a message that opens no menu, though it starts with a slash", async () => {
    const chat = await openChat();
    await sendsAndEmpties(chat, "/compact now");
    arrow(chat, "up");
    await fieldHolds(chat, "/compact now");
    await quiet(chat);
    assert.deepEqual(contextsOf(chat), ["ChatInputHistory"]);
  });
});

/** A chat whose agent has started a sub-agent, which the list under the card shows. */
async function withSubAgent(): Promise<Chat> {
  const terminal = freshTerminal();
  listTerminals([terminal], "idle");
  transcript.lines = transcriptWithSubAgent(2);
  return opened(begin(terminal));
}

/** A chat like `withSubAgent`, whose person has sent nothing the arrows could bring back: the one message the transcript holds is blank. */
async function withSubAgentAndNoMessages(): Promise<Chat> {
  const terminal = freshTerminal();
  listTerminals([terminal], "idle");
  const lines = transcriptWithSubAgent(1).map((line) => ({
    ...line,
    text: line.text.replace(OLDER, " ".repeat(OLDER.length)),
  }));
  transcript.lines = lines;
  return opened(begin(terminal));
}

/** Whether the chat shows a sub-agent's conversation, which has the way back to the main one in its header. */
const subAgentShown = (chat: Chat): boolean => works(drawn(chat.view, chat.cx), "Back to main");

describe("the keys of the list of sub-agents in the empty field", () => {
  it("takes the list's key context, not the history's, while a sub-agent is listed", async () => {
    const chat = await withSubAgent();
    assert.deepEqual(contextsOf(chat), ["ChatSubAgentList"]);
  });

  it("brings back the newest sent message for ↑ while none is highlighted and one was sent", async () => {
    const chat = await withSubAgent();
    listKey(chat, "up");
    await fieldHolds(chat, NEWEST);
    assert.equal(subAgentShown(chat), false);
  });

  it("highlights the last entry for ↑ while none is highlighted and nothing was sent, which Enter then opens", async () => {
    const chat = await withSubAgentAndNoMessages();
    listKey(chat, "up");
    await quiet(chat);
    assert.equal(fieldOf(chat).text, "");
    listKey(chat, "enter");
    await drawnUntil(chat.view, chat.cx, () => subAgentShown(chat));
    assert.equal(subAgentShown(chat), true);
  });

  it("highlights the last entry for ↓ even when a message was sent, which Enter then opens", async () => {
    const chat = await withSubAgent();
    listKey(chat, "down");
    await quiet(chat);
    assert.equal(fieldOf(chat).text, "");
    listKey(chat, "enter");
    await drawnUntil(chat.view, chat.cx, () => subAgentShown(chat));
    assert.equal(subAgentShown(chat), true);
  });

  it("leaves every key to the list while an entry is highlighted: ↑ brings nothing back and moves the highlight", async () => {
    const chat = await withSubAgent();
    listKey(chat, "down");
    await quiet(chat);
    listKey(chat, "up");
    await quiet(chat);
    assert.equal(fieldOf(chat).text, "");
    listKey(chat, "down");
    listKey(chat, "enter");
    await drawnUntil(chat.view, chat.cx, () => subAgentShown(chat));
    assert.equal(subAgentShown(chat), true);
    assert.equal(fieldOf(chat).text, "");
  });

  it("sends the draft of attached files alone for Enter while none is highlighted, as the field's own Enter does", async () => {
    const chat = await withSubAgent();
    await dropFiles(chat, ["/work/notes.txt"]);
    assert.deepEqual(contextsOf(chat), ["ChatSubAgentList"]);
    listKey(chat, "enter");
    await drawnUntil(chat.view, chat.cx, () => sends().length > 0);
    await quiet(chat);
    assert.equal(sends().length, 1);
    assert.equal(subAgentShown(chat), false);
  });

  it("opens the highlighted entry for Enter and sends nothing", async () => {
    const chat = await withSubAgent();
    await dropFiles(chat, ["/work/notes.txt"]);
    listKey(chat, "down");
    listKey(chat, "enter");
    await drawnUntil(chat.view, chat.cx, () => subAgentShown(chat));
    await quiet(chat);
    assert.deepEqual(sends(), []);
  });
});
