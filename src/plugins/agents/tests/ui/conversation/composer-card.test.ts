// What the chat's input card does, driven through the mounted chat view the way a person does: typing into the field,
// pressing Enter, clicking the card's buttons, dropping files, pressing Esc. The shared composer behind it is the real
// one; the host's `hc` is the stand-in, which a test can hold so that a send does not answer.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { findNode } from "@herdr-ade/view-program/testing";
import {
  afterTest,
  drawn,
  drawnUntil,
  drawnUntilStill,
  files,
  hcCalls,
  holdSends,
  layOut,
  listedPanes,
  listTerminals,
  notices,
  resetBench,
  transcript,
  drawnOnce,
} from "./bench-mounted.ts";
import {
  begin,
  click,
  enter,
  enterWithModifier,
  escape,
  fieldOf,
  freshTerminal,
  handlerOf,
  idOf,
  interrupts,
  isDisabled,
  openChat,
  opened,
  quiet,
  says,
  sends,
  listKey,
  type,
  works,
  worksCount,
  type Chat,
} from "./card-driver.ts";
import { transcriptWithSubAgent } from "./sub-agent-transcript.ts";

afterEach(resetBench);

describe("the actions of the input card", () => {
  it("sends the draft to the shown terminal on Enter", async () => {
    const chat = await openChat();
    type(chat, "hello");
    enter(chat);
    await drawnUntil(chat.view, chat.cx, () => sends().length > 0);
    await quiet(chat);
    assert.deepEqual(sends(), [["send", chat.terminal, "--", "hello"]]);
  });

  it("sends the draft on the Send button", async () => {
    const chat = await openChat();
    type(chat, "hello");
    click(chat, "Send");
    await drawnUntil(chat.view, chat.cx, () => sends().length > 0);
    await quiet(chat);
    assert.deepEqual(sends(), [["send", chat.terminal, "--", "hello"]]);
  });

  it("sends once for two Enters in the same flush", async () => {
    const chat = await openChat();
    type(chat, "hello");
    enter(chat);
    enter(chat);
    await quiet(chat);
    assert.equal(sends().length, 1);
  });

  it("stops the turn on the Stop button, and Esc after it interrupts nothing more, with nothing typed", async () => {
    const chat = await openChat("working");
    click(chat, "Stop");
    await drawnUntil(chat.view, chat.cx, () => hcCalls.some((call) => call[0] === "interrupt"));
    await quiet(chat);
    assert.deepEqual(
      hcCalls.filter((call) => call[0] === "interrupt"),
      [["interrupt", chat.terminal]],
    );
    await quiet(chat);
    escape(chat);
    await quiet(chat);
    assert.equal(hcCalls.filter((call) => call[0] === "interrupt").length, 1);
  });

  it("stops the turn on Esc, and a click on the Stop button after it interrupts nothing more", async () => {
    const chat = await openChat("working");
    escape(chat);
    await drawnUntil(chat.view, chat.cx, () => isDisabled(drawn(chat.view, chat.cx), "Stopping…"));
    await quiet(chat);
    assert.equal(works(drawn(chat.view, chat.cx), "Stop"), false);
    assert.equal(hcCalls.filter((call) => call[0] === "interrupt").length, 1);
  });

  it("stops the turn once for Esc and then a click on the Stop button as drawn before the Esc", async () => {
    const chat = await openChat("working");
    const stop = handlerOf(
      findNode(
        drawn(chat.view, chat.cx),
        (node) =>
          node.calls.some((call) => call.name === "accessibility_label" && call.args[0] === "Stop") &&
          node.calls.some((call) => call.name === "on_click"),
      ),
      "on_click",
    );
    escape(chat);
    await drawnUntil(chat.view, chat.cx, () => hcCalls.some((call) => call[0] === "interrupt"));
    await quiet(chat);
    stop({}, chat.cx);
    await quiet(chat);
    assert.equal(hcCalls.filter((call) => call[0] === "interrupt").length, 1);
  });

  it("draws the Stop button disabled as Stopping… until the status leaves working, then Send", async () => {
    const chat = await openChat("working");
    assert.equal(works(drawn(chat.view, chat.cx), "Stop"), true);
    click(chat, "Stop");
    await drawnUntil(chat.view, chat.cx, () => isDisabled(drawn(chat.view, chat.cx), "Stopping…"));
    await quiet(chat);
    const tree = drawn(chat.view, chat.cx);
    assert.equal(isDisabled(tree, "Stopping…"), true);
    assert.equal(works(tree, "Stop"), false);
    assert.equal(works(tree, "Send"), false);
    listTerminals([chat.terminal], "idle");
    await drawnUntil(chat.view, chat.cx, () => !isDisabled(drawn(chat.view, chat.cx), "Stopping…"));
    assert.equal(isDisabled(drawn(chat.view, chat.cx), "Send"), true);
    assert.equal(works(drawn(chat.view, chat.cx), "Stopping…"), false);
  });

  it("draws Stopping… on a second pane of the same terminal too", async () => {
    const chat = await openChat("working");
    const second = await opened(begin(chat.terminal));
    click(chat, "Stop");
    await drawnUntil(second.view, second.cx, () => isDisabled(drawn(second.view, second.cx), "Stopping…"));
    assert.equal(works(drawn(second.view, second.cx), "Stop"), false);
  });

  it("does not say Esc interrupts while a stop waits for the agent to leave work", async () => {
    const chat = await openChat("working");
    assert.equal(says(drawn(chat.view, chat.cx), "Esc interrupt"), true);
    click(chat, "Stop");
    await drawnUntil(chat.view, chat.cx, () => isDisabled(drawn(chat.view, chat.cx), "Stopping…"));
    await quiet(chat);
    assert.equal(says(drawn(chat.view, chat.cx), "Esc interrupt"), false);
  });

  it("queues the draft on Cmd or Ctrl and Enter while the agent works, and sends it at once on Send now", async () => {
    const chat = await openChat("working");
    type(chat, "later");
    enterWithModifier(chat);
    await drawnUntil(chat.view, chat.cx, () => works(drawn(chat.view, chat.cx), "Send now"));
    await quiet(chat);
    assert.deepEqual(sends(), []);
    click(chat, "Send now");
    await drawnUntil(chat.view, chat.cx, () => sends().length > 0);
    await quiet(chat);
    assert.deepEqual(sends(), [["send", chat.terminal, "--", "later"]]);
  });

  it("puts a queued message back in the field on Edit and drops one on Remove", async () => {
    const chat = await openChat("working");
    type(chat, "first");
    enterWithModifier(chat);
    await drawnUntil(chat.view, chat.cx, () => works(drawn(chat.view, chat.cx), "Edit"));
    click(chat, "Edit");
    await drawnUntil(chat.view, chat.cx, () => fieldOf(chat).text === "first");
    assert.equal(fieldOf(chat).text, "first");
    enterWithModifier(chat);
    await drawnUntil(chat.view, chat.cx, () => works(drawn(chat.view, chat.cx), "Remove"));
    click(chat, "Remove");
    await drawnUntil(chat.view, chat.cx, () => !works(drawn(chat.view, chat.cx), "Remove"));
    await quiet(chat);
    assert.equal(works(drawn(chat.view, chat.cx), "Remove"), false);
    assert.deepEqual(sends(), []);
  });

  it("attaches the files dropped on the card, and takes a chip off with its x", async () => {
    const chat = await openChat();
    const body = findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "chat-card-body");
    handlerOf(body, "on_drop")({ paths: ["/work/notes.txt"] }, chat.cx);
    await drawnUntil(chat.view, chat.cx, () => works(drawn(chat.view, chat.cx), "Remove notes.txt"));
    click(chat, "Remove notes.txt");
    await drawnUntil(chat.view, chat.cx, () => !works(drawn(chat.view, chat.cx), "Remove notes.txt"));
    await quiet(chat);
    assert.equal(works(drawn(chat.view, chat.cx), "Remove notes.txt"), false);
  });

  it("forwards a paste that held no text to the terminal as keys", async () => {
    const chat = await openChat();
    fieldOf(chat).handlers.get("paste_other")?.({}, chat.cx);
    await drawnUntil(chat.view, chat.cx, () => hcCalls.some((call) => call[0] === "keys"));
    assert.equal(hcCalls.find((call) => call[0] === "keys")?.[1], chat.terminal);
  });
});

describe("a draw the store never asks for", () => {
  it("follows a click on the Steer and Queue switch, which changes nothing the store reports", async () => {
    const chat = await openChat("working");
    await quiet(chat);
    const before = chat.cx.notifies;
    click(chat, "Queue");
    await drawnUntil(chat.view, chat.cx, () => chat.cx.notifies > before);
    assert.ok(chat.cx.notifies > before, "the click asked for no draw");
  });

  it("follows a click on a chip's x", async () => {
    const chat = await openChat();
    const body = findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "chat-card-body");
    handlerOf(body, "on_drop")({ paths: ["/work/notes.txt"] }, chat.cx);
    await drawnUntil(chat.view, chat.cx, () => works(drawn(chat.view, chat.cx), "Remove notes.txt"));
    await quiet(chat);
    const before = chat.cx.notifies;
    click(chat, "Remove notes.txt");
    await drawnUntil(chat.view, chat.cx, () => chat.cx.notifies > before);
    assert.ok(chat.cx.notifies > before, "the click asked for no draw");
  });
});

describe("the guards of the card's actions", () => {
  /** A second pane on a terminal whose draft the first pane holds, still before its session reported a conversation. */
  async function paneWithoutConversation(): Promise<Chat> {
    const first = await openChat("working");
    type(first, "hello");
    const second = begin(first.terminal);
    layOut(second.view, second.cx);
    return second;
  }

  it("sends nothing on Enter or a paste while the pane has no conversation", async () => {
    const pane = await paneWithoutConversation();
    enter(pane);
    fieldOf(pane).handlers.get("paste_other")?.({}, pane.cx);
    await drawnUntilStill(pane.view, pane.cx);
    assert.deepEqual(sends(), []);
    assert.equal(
      hcCalls.some((call) => call[0] === "keys"),
      false,
    );
    // The same Enter, once the conversation is drawn, does send: the refusal above was the missing conversation's.
    await opened(pane);
    enter(pane);
    await drawnUntil(pane.view, pane.cx, () => sends().length > 0);
    await drawnUntilStill(pane.view, pane.cx);
    assert.deepEqual(sends(), [["send", pane.terminal, "--", "hello"]]);
  });

  it("still stops the turn on Esc while the pane has no conversation", async () => {
    const pane = await paneWithoutConversation();
    escape(pane);
    await drawnUntil(pane.view, pane.cx, () => interrupts().length > 0);
    await drawnUntilStill(pane.view, pane.cx);
    assert.deepEqual(interrupts(), [["interrupt", pane.terminal]]);
  });
});

describe("the terminal an action acts on", () => {
  it("is the field's terminal once the field holds a draft, though the card no longer shows that terminal", async () => {
    const chat = await openChat("working");
    // The terminal leaves the app's list, yet a pane still reports it working: only the field remembers its address.
    listTerminals([]);
    listedPanes.push({
      pane: "p1",
      terminal: chat.terminal,
      tab: "tab",
      focused: false,
      status: "working",
      mod: "other",
    });
    drawn(chat.view, chat.cx);
    escape(chat);
    await drawnUntil(chat.view, chat.cx, () => interrupts().length > 0);
    await quiet(chat);
    assert.deepEqual(interrupts(), [["interrupt", chat.terminal]]);
  });

  it("is the card's terminal before the field has taken a draft", async () => {
    const terminal = freshTerminal();
    listTerminals([terminal], "working");
    const chat = begin(terminal);
    layOut(chat.view, chat.cx);
    escape(chat);
    await drawnUntil(chat.view, chat.cx, () => interrupts().length > 0);
    await quiet(chat);
    assert.deepEqual(interrupts(), [["interrupt", terminal]]);
  });
});

describe("the field after a send", () => {
  it("is emptied once the send worked", async () => {
    const chat = await openChat();
    type(chat, "hello");
    enter(chat);
    await drawnUntil(chat.view, chat.cx, () => fieldOf(chat).text === "");
    await quiet(chat);
    assert.equal(fieldOf(chat).text, "");
    assert.equal(fieldOf(chat).sets.at(-1), "");
  });

  it("keeps what was typed while the send was on its way", async () => {
    const chat = await openChat();
    const release = holdSends();
    afterTest(release);
    type(chat, "hello");
    enter(chat);
    await drawnUntil(chat.view, chat.cx, () => sends().length > 0);
    type(chat, "hello and more");
    const setsBefore = fieldOf(chat).sets.length;
    release();
    await quiet(chat);
    assert.equal(sends().length, 1);
    assert.equal(fieldOf(chat).text, "hello and more");
    assert.equal(fieldOf(chat).sets.length, setsBefore);
  });
});

describe("a send that does not answer", () => {
  it("keeps the card disabled with no notice and no log line, however long the draws go on", async () => {
    const chat = await openChat();
    afterTest(holdSends());
    type(chat, "hello");
    click(chat, "Send");
    await quiet(chat);
    assert.equal(sends().length, 1);
    assert.equal(works(drawn(chat.view, chat.cx), "Send"), false);
    assert.deepEqual(notices, []);
    assert.equal(files.size, 0);
  });

  it("settles in another pane when the pane that pressed closed first", async () => {
    const first = await openChat();
    type(first, "hello");
    const second = await opened(begin(first.terminal));
    const release = holdSends({ code: 1, stdout: "", stderr: "the terminal refused it" });
    afterTest(release);
    enter(first);
    await drawnUntil(second.view, second.cx, () => !works(drawn(second.view, second.cx), "Send"));
    assert.equal(works(drawn(second.view, second.cx), "Send"), false, "the other pane shows the send in flight");
    first.view.close(first.cx);
    release();
    await drawnUntil(second.view, second.cx, () => works(drawn(second.view, second.cx), "Send"));
    assert.equal(works(drawn(second.view, second.cx), "Send"), true, "the other pane stays disabled for ever");
  });
});

describe("a second press before the field has caught up with the store", () => {
  it("sends the text once for an Enter pressed right after the first send settled", async () => {
    const chat = await openChat();
    type(chat, "hello");
    enter(chat);
    await drawnUntil(chat.view, chat.cx, () => sends().length > 0);
    enter(chat);
    await quiet(chat);
    assert.deepEqual(sends(), [["send", chat.terminal, "--", "hello"]]);
  });

  it("queues the text once for two Cmd or Ctrl and Enter pressed before any draw", async () => {
    const chat = await openChat("working");
    type(chat, "later");
    enterWithModifier(chat);
    enterWithModifier(chat);
    await drawnUntil(chat.view, chat.cx, () => works(drawn(chat.view, chat.cx), "Send now"));
    await quiet(chat);
    assert.equal(worksCount(drawn(chat.view, chat.cx), "Send now"), 1);
  });

  it("queues the text once for a Cmd or Ctrl and Enter pressed after one draw of the first", async () => {
    const chat = await openChat("working");
    type(chat, "later");
    enterWithModifier(chat);
    await drawnOnce(chat.view, chat.cx);
    enterWithModifier(chat);
    await quiet(chat);
    assert.equal(worksCount(drawn(chat.view, chat.cx), "Send now"), 1);
  });
});

/**
 * A chat whose agent works and has started a sub-agent, with the list's last entry highlighted: ↓ in the empty field
 * reaches the list, where ↑ would bring back the newest sent message.
 */
async function highlighted(): Promise<Chat> {
  const terminal = freshTerminal();
  listTerminals([terminal], "working");
  transcript.lines = transcriptWithSubAgent(2);
  const chat = await opened(begin(terminal));
  listKey(chat, "down");
  // The list's key is run by the program's command after a draw, so the highlight shows once the chat has drawn.
  await quiet(chat);
  return chat;
}

describe("typing in the field while a sub-agent is highlighted", () => {
  it("clears the highlight for a non-empty text, so Esc stops the turn", async () => {
    const chat = await highlighted();
    type(chat, "x");
    escape(chat);
    await drawnUntil(chat.view, chat.cx, () => interrupts().length > 0);
    await quiet(chat);
    assert.deepEqual(interrupts(), [["interrupt", chat.terminal]]);
  });

  it("keeps the highlight for an empty text, so Esc only clears it", async () => {
    const chat = await highlighted();
    type(chat, "");
    escape(chat);
    await quiet(chat);
    assert.deepEqual(interrupts(), []);
  });
});
