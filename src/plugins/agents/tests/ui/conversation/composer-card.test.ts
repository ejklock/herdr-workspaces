// What the chat's input card does, driven through the mounted chat view the way a person does: typing into the field,
// pressing Enter, clicking the card's buttons, dropping files, pressing Esc. The shared composer behind it is the real
// one; the host's `hc` is the stand-in, which a test can hold so that a send does not answer.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { findNode } from "@herdr-ade/view-program/testing";
import { layout } from "./bench-herdr.ts";
import {
  afterTest,
  drawn,
  drawnFor,
  drawnUntil,
  drawnUntilStill,
  fields,
  files,
  hcCalls,
  holdSends,
  layOut,
  listedPanes,
  listTerminals,
  notices,
  resetBench,
  start,
  transcript,
  drawnOnce,
} from "./bench-mounted.ts";
import {
  begin,
  click,
  enter,
  enterWithModifier,
  entryHighlighted,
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
import { longTranscript } from "./long-transcript.ts";
import { transcriptWithSubAgent } from "./sub-agent-transcript.ts";

afterEach(resetBench);

/** The message of the second newest turn that the sub-agent transcript's two turns hold, which a second ↑ brings back. */
const OLDER = "Turn 0: tidy the parser and cover the empty case.";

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
    assert.equal(isDisabled(drawn(second.view, second.cx), "Stopping…"), true);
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

describe("what Enter does while the agent works", () => {
  it("is chosen in Settings, so the card draws no Steer and no Queue button", async () => {
    for (const mode of ["steer", "queue"]) {
      layout.options = { enter_while_working: mode };
      const chat = await openChat("working");
      await quiet(chat);
      const shown = drawn(chat.view, chat.cx);
      assert.deepEqual(
        ["Steer", "Queue"].filter((side) => works(shown, side)),
        [],
      );
    }
  });

  it("follows a choice made while the chat is open, in what the field says and in what Enter does", async () => {
    const chat = await openChat("working");
    await drawnUntil(chat.view, chat.cx, () => fieldOf(chat).placeholder.includes("Enter to steer"));
    layout.options = { enter_while_working: "queue" };
    await drawnUntil(chat.view, chat.cx, () => fieldOf(chat).placeholder.includes("Enter to queue"));
    type(chat, "after this");
    enter(chat);
    await drawnUntil(chat.view, chat.cx, () => works(drawn(chat.view, chat.cx), "Send now"));
    assert.deepEqual(sends(), []);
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

  it("sends nothing on a paste while the pane has no conversation, and draws no field to press Enter in", async () => {
    const pane = await paneWithoutConversation();
    assert.equal(
      findNode(drawn(pane.view, pane.cx), (node) => idOf(node) === "chat-field"),
      undefined,
    );
    fieldOf(pane).handlers.get("paste_other")?.({}, pane.cx);
    await drawnUntilStill(pane.view, pane.cx);
    assert.deepEqual(sends(), []);
    assert.equal(
      hcCalls.some((call) => call[0] === "keys"),
      false,
    );
    // Enter, once the conversation is drawn, does send.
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

/** A chat whose agent has started a sub-agent and has sent two messages, with the field empty and nothing highlighted. */
async function listed(status: "idle" | "working"): Promise<Chat> {
  const terminal = freshTerminal();
  listTerminals([terminal], status);
  transcript.lines = transcriptWithSubAgent(2);
  const chat = await opened(begin(terminal));
  await quiet(chat);
  return chat;
}

/** A person's second Esc comes well after the first; one that comes within a fraction of a second is the same press. */
const aSecondLater = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 200));

describe("what Esc does, the first thing that applies", () => {
  it("does nothing while the agent is idle and nothing is highlighted", async () => {
    const chat = await listed("idle");
    escape(chat);
    await quiet(chat);
    assert.deepEqual(interrupts(), []);
  });

  it("clears the highlighted entry and interrupts nothing, for a key down", async () => {
    const chat = await highlighted();
    assert.equal(entryHighlighted(chat), "Show reviewer: review the parser");
    escape(chat);
    await quiet(chat);
    assert.equal(entryHighlighted(chat), undefined);
    assert.deepEqual(interrupts(), []);
  });

  it("clears the highlighted entry and interrupts nothing, for the field's list key", async () => {
    const chat = await highlighted();
    assert.equal(entryHighlighted(chat), "Show reviewer: review the parser");
    listKey(chat, "escape");
    await quiet(chat);
    assert.equal(entryHighlighted(chat), undefined);
    assert.deepEqual(interrupts(), []);
  });

  it("interrupts on the Esc that comes after the one that cleared the highlight", async () => {
    const chat = await highlighted();
    escape(chat);
    await quiet(chat);
    await aSecondLater();
    escape(chat);
    await drawnUntil(chat.view, chat.cx, () => interrupts().length > 0);
    await quiet(chat);
    assert.deepEqual(interrupts(), [["interrupt", chat.terminal]]);
  });

  it("interrupts once for one press that reaches the chat as the list's key and as a key down", async () => {
    const chat = await listed("working");
    listKey(chat, "escape");
    escape(chat);
    await drawnUntil(chat.view, chat.cx, () => interrupts().length > 0);
    await quiet(chat);
    assert.deepEqual(interrupts(), [["interrupt", chat.terminal]]);
  });

  it("interrupts once for one press that reaches the chat as a key down and as the list's key", async () => {
    const chat = await listed("working");
    escape(chat);
    listKey(chat, "escape");
    await drawnUntil(chat.view, chat.cx, () => interrupts().length > 0);
    await quiet(chat);
    assert.deepEqual(interrupts(), [["interrupt", chat.terminal]]);
  });

  it("does nothing in a pane that shows one sub-agent alone, whatever the agent does", async () => {
    const terminal = freshTerminal();
    listTerminals([terminal], "working");
    transcript.lines = transcriptWithSubAgent(2);
    const from = fields.length;
    const { view, cx } = start({ terminal, subAgent: "toolu_agent_1" });
    const chat: Chat = { view, cx, terminal, from };
    layOut(view, cx);
    await drawnUntil(
      view,
      cx,
      () => findNode(drawn(view, cx), (node) => idOf(node) === "chat-sub-agent-bottom") !== undefined,
    );
    await quiet(chat);
    escape(chat);
    await quiet(chat);
    assert.deepEqual(interrupts(), []);
  });
});

describe("two keys pressed before the chat draws", () => {
  it("move the highlight back for ↓ and then ↑, and bring no sent message into the field", async () => {
    const chat = await listed("idle");
    listKey(chat, "down");
    listKey(chat, "up");
    await quiet(chat);
    assert.equal(entryHighlighted(chat), "Show main");
    assert.equal(fieldOf(chat).text, "");
  });

  it("clear the highlight and interrupt nothing for ↓ and then Esc, the agent working", async () => {
    const chat = await listed("working");
    listKey(chat, "down");
    escape(chat);
    await quiet(chat);
    assert.deepEqual(interrupts(), []);
    assert.equal(entryHighlighted(chat), undefined);
  });

  it("bring back the second newest sent message for ↑ and then ↑ in the empty field", async () => {
    const chat = await listed("idle");
    listKey(chat, "up");
    listKey(chat, "up");
    await quiet(chat);
    assert.equal(fieldOf(chat).text, OLDER);
  });
});

/** Whether the card's status line says "Esc interrupt" now (the pill draws a mark and no words). */
const escHint = (chat: Chat): boolean => says(drawn(chat.view, chat.cx), "Esc interrupt");

describe("Esc interrupt while a stop waits and text is typed", () => {
  /** A working agent whose stop succeeded, with "more" typed so that the card's button shows Send. */
  async function stoppedAndTyped(): Promise<Chat> {
    const chat = await openChat("working");
    click(chat, "Stop");
    await drawnUntil(chat.view, chat.cx, () => isDisabled(drawn(chat.view, chat.cx), "Stopping…"));
    type(chat, "more");
    await quiet(chat);
    return chat;
  }

  it("draws Esc interrupt for a working agent with text typed and no stop", async () => {
    const chat = await openChat("working");
    type(chat, "more");
    await quiet(chat);
    assert.equal(escHint(chat), true);
  });

  it("does not draw it once the stop waits, though the button shows Send", async () => {
    const chat = await stoppedAndTyped();
    assert.equal(works(drawn(chat.view, chat.cx), "Send"), true);
    assert.equal(escHint(chat), false);
  });

  it("sends no second interrupt on Esc while the stop waits", async () => {
    const chat = await stoppedAndTyped();
    escape(chat);
    await quiet(chat);
    assert.deepEqual(interrupts(), [["interrupt", chat.terminal]]);
  });

  it("draws it again for a new working turn after the agent left work", async () => {
    const chat = await stoppedAndTyped();
    // The look at the agents runs on the chat's own timer, so each status is held for several turns of it.
    listTerminals([chat.terminal], "idle");
    await drawnFor(chat.view, chat.cx, 40);
    assert.equal(escHint(chat), false);
    listTerminals([chat.terminal], "working");
    await drawnUntil(chat.view, chat.cx, () => escHint(chat));
    assert.equal(escHint(chat), true);
  });
});

describe("Esc interrupt after the highlighted sub-agent left the list", () => {
  /**
   * A working agent with its sub-agent highlighted, whose conversation is then read again without that sub-agent: the
   * terminal leaves the app's list and comes back, so the session follows the transcript anew.
   */
  async function highlightGone(): Promise<Chat> {
    const chat = await highlighted();
    assert.equal(entryHighlighted(chat), "Show reviewer: review the parser");
    assert.equal(escHint(chat), false);
    listTerminals([]);
    transcript.lines = longTranscript(2);
    await drawnFor(chat.view, chat.cx, 5);
    listTerminals([chat.terminal], "working");
    await drawnUntil(chat.view, chat.cx, () => !says(drawn(chat.view, chat.cx), "review the parser"));
    await quiet(chat);
    return chat;
  }

  it("draws Esc interrupt for the working agent", async () => {
    const chat = await highlightGone();
    assert.equal(escHint(chat), true);
  });

  it("interrupts on Esc instead of clearing a highlight nothing shows", async () => {
    const chat = await highlightGone();
    escape(chat);
    await drawnUntil(chat.view, chat.cx, () => interrupts().length > 0);
    await quiet(chat);
    assert.deepEqual(interrupts(), [["interrupt", chat.terminal]]);
  });
});
