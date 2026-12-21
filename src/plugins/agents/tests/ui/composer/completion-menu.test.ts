// The chat's completion menu through the mounted chat view: what typing a slash or an at sign opens, when the menu stays
// closed, which terminal it follows, what becomes of a list answer that comes late, what each key and a click do to it,
// what a pick writes into the field, and how the menu follows the caret. Everything is read from what the chat draws and
// from the calls the stand-ins recorded.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { drawnUntil, listedPanes, listTerminals, resetBench } from "../conversation/bench-mounted.ts";
import {
  begin,
  click,
  escape,
  fieldOf,
  interrupts,
  openChat,
  opened,
  sends,
  type Chat,
} from "../conversation/card-driver.ts";
import {
  answerLists,
  caretOf,
  clickRow,
  drawFor,
  menuKey,
  menuOf,
  placeCaret,
  recallSent,
  rowsOf,
  typeWithCaret,
  type Lists,
} from "./completion-menu-driver.ts";

afterEach(resetBench);

const COMMANDS = {
  kind: "commands" as const,
  commands: [{ name: "compact", description: "Free up context" }, { name: "clear" }, { name: "review" }],
};
const FILES = { kind: "files" as const, paths: ["src/a.ts", "docs/src.md", "README.md"], cut: false };

/** Draws until the chat has asked for the commands of its terminal, which it does once the terminal is shown. */
async function commandsAsked(chat: Chat, lists: Lists): Promise<void> {
  await drawnUntil(chat.view, chat.cx, () => lists.reads.length > 0);
  assert.deepEqual(lists.reads, ["command"]);
}

/** A chat whose agent offers the commands and whose folder holds the files above, after it asked for the commands. */
async function openWithLists(status = "idle"): Promise<{ chat: Chat; lists: Lists }> {
  const lists = answerLists({ commands: COMMANDS, files: FILES });
  const chat = await openChat(status);
  await commandsAsked(chat, lists);
  return { chat, lists };
}

/** Types the text and draws until the menu shows rows. */
async function opensRows(chat: Chat, text: string, caret = text.length): Promise<string[]> {
  typeWithCaret(chat, text, caret);
  await drawnUntil(chat.view, chat.cx, () => rowsOf(chat).length > 0);
  return rowsOf(chat);
}

/** Types the text and draws a few polls: whatever the chat does with it by then. */
async function typesAndWaits(chat: Chat, text: string, caret = text.length): Promise<void> {
  typeWithCaret(chat, text, caret);
  await drawFor(chat, 400);
}

describe("typing a slash or an at sign", () => {
  it("lists the commands for a slash at the start of the draft, best match first, and narrows as the person types", async () => {
    const { chat } = await openWithLists();
    assert.deepEqual(await opensRows(chat, "/"), ["/clear", "/review", "/compact"]);
    assert.deepEqual(menuOf(chat), { kind: "rows", rows: ["/clear", "/review", "/compact"], highlighted: 0 });
    typeWithCaret(chat, "/co");
    await drawnUntil(chat.view, chat.cx, () => rowsOf(chat).length === 1);
    assert.deepEqual(rowsOf(chat), ["/compact"]);
  });

  it("lists the commands for what is typed up to the caret, not the whole word", async () => {
    const { chat } = await openWithLists();
    assert.deepEqual(await opensRows(chat, "/compact", 2), ["/clear", "/compact"]);
  });

  it("lists the folder's files for an at sign after a word and a space, best match first", async () => {
    const { chat, lists } = await openWithLists();
    assert.deepEqual(await opensRows(chat, "see @src"), ["docs/src.md", "src/a.ts"]);
    assert.deepEqual(lists.reads, ["command", "file"]);
  });

  it("says it is reading while the commands are read, and lists them once they are there", async () => {
    const lists = answerLists({ commands: COMMANDS, files: FILES });
    const release = lists.hold();
    const chat = await openChat();
    typeWithCaret(chat, "/c");
    await drawnUntil(chat.view, chat.cx, () => menuOf(chat).kind !== "closed");
    assert.deepEqual(menuOf(chat), { kind: "message", text: "Reading the commands…" });
    release();
    await drawnUntil(chat.view, chat.cx, () => rowsOf(chat).length > 0);
    assert.deepEqual(rowsOf(chat), ["/clear", "/compact"]);
  });

  it("says it is reading while the files are read, and lists them once they are there", async () => {
    const { chat, lists } = await openWithLists();
    const release = lists.hold();
    typeWithCaret(chat, "@src");
    await drawnUntil(chat.view, chat.cx, () => menuOf(chat).kind !== "closed");
    assert.deepEqual(menuOf(chat), { kind: "message", text: "Reading the files…" });
    release();
    await drawnUntil(chat.view, chat.cx, () => rowsOf(chat).length > 0);
    assert.deepEqual(rowsOf(chat), ["docs/src.md", "src/a.ts"]);
  });

  it("says nothing matches when the list is read and the query fits none", async () => {
    const { chat } = await openWithLists();
    typeWithCaret(chat, "/zzz");
    await drawnUntil(chat.view, chat.cx, () => {
      const menu = menuOf(chat);
      return menu.kind === "message" && menu.text !== "Reading the commands…";
    });
    assert.deepEqual(menuOf(chat), { kind: "message", text: "No matching commands" });
  });

  it("says why a list could not be read, on one line", async () => {
    const lists = answerLists({
      commands: COMMANDS,
      files: { kind: "unknown", reason: "listing /work failed:\n  no such folder" },
    });
    const chat = await openChat();
    await commandsAsked(chat, lists);
    typeWithCaret(chat, "@a");
    await drawnUntil(chat.view, chat.cx, () => {
      const menu = menuOf(chat);
      return menu.kind === "message" && menu.text !== "Reading the files…";
    });
    assert.deepEqual(menuOf(chat), {
      kind: "message",
      text: "Could not read the files: listing /work failed: no such folder",
    });
  });

  it("opens nothing for text with no trigger word at the caret", async () => {
    const { chat, lists } = await openWithLists();
    for (const text of ["hello", "hello /c", "mail me@src"]) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- each text must be given time to open a menu before the next
      await typesAndWaits(chat, text);
      assert.deepEqual(menuOf(chat), { kind: "closed" }, `a menu opened for ${JSON.stringify(text)}`);
    }
    assert.deepEqual(lists.reads, ["command"]);
    assert.deepEqual(await opensRows(chat, "/c"), ["/clear", "/compact"]);
  });
});

describe("the lists the menu reads", () => {
  it("reads the commands once the terminal is shown, before any slash, and lists them for a slash with no second read", async () => {
    const lists = answerLists({ commands: COMMANDS, files: FILES });
    const chat = await openChat();
    await commandsAsked(chat, lists);
    assert.deepEqual(menuOf(chat), { kind: "closed" });
    await drawFor(chat, 400);
    assert.deepEqual(lists.reads, ["command"]);
    assert.deepEqual(await opensRows(chat, "/"), ["/clear", "/review", "/compact"]);
    assert.deepEqual(lists.reads, ["command"]);
  });

  it("reads the files when the at-sign menu first opens, and not again while they are fresh", async () => {
    const { chat, lists } = await openWithLists();
    await opensRows(chat, "@src");
    await typesAndWaits(chat, "");
    assert.deepEqual(await opensRows(chat, "@src"), ["docs/src.md", "src/a.ts"]);
    assert.deepEqual(lists.reads, ["command", "file"]);
  });

  it("keeps an answer that arrives after the menu closed, and lists it when the menu opens again with no new read", async () => {
    const { chat, lists } = await openWithLists();
    const release = lists.hold();
    typeWithCaret(chat, "@src");
    await drawnUntil(chat.view, chat.cx, () => menuOf(chat).kind === "message");
    await typesAndWaits(chat, "hello");
    release();
    await drawFor(chat, 200);
    assert.deepEqual(await opensRows(chat, "@src"), ["docs/src.md", "src/a.ts"]);
    assert.deepEqual(
      lists.reads.filter((read) => read === "file"),
      ["file"],
    );
  });
});

describe("the quiet rule", () => {
  it("opens no menu for a message the arrows brought back, while the field shows it unchanged, wherever the caret is", async () => {
    const { chat } = await openWithLists();
    typeWithCaret(chat, "/compact now");
    click(chat, "Send");
    await drawnUntil(chat.view, chat.cx, () => sends().length > 0);
    await drawnUntil(chat.view, chat.cx, () => fieldOf(chat).text === "");
    recallSent(chat);
    assert.equal(fieldOf(chat).text, "/compact now");
    placeCaret(chat, 4);
    await drawFor(chat, 400);
    assert.deepEqual(menuOf(chat), { kind: "closed" });
    // The same text, with the caret in its slash word, opens the menu once the person edits it.
    typeWithCaret(chat, "/comp", 5);
    await drawnUntil(chat.view, chat.cx, () => rowsOf(chat).length > 0);
    assert.deepEqual(rowsOf(chat), ["/compact"]);
  });
});

describe("shell mode", () => {
  it("opens no menu for an at sign after the shell mark, which the shell reads as a path; one without the mark does", async () => {
    const { chat, lists } = await openWithLists();
    await typesAndWaits(chat, "! cat @src");
    assert.deepEqual(menuOf(chat), { kind: "closed" });
    assert.deepEqual(lists.reads, ["command"]);
    assert.deepEqual(await opensRows(chat, "cat @src"), ["docs/src.md", "src/a.ts"]);
  });
});

describe("the terminal the menu follows", () => {
  it("closes when the chat stops drawing its conversation: Esc then interrupts the working agent and has no menu to close", async () => {
    const { chat } = await openWithLists("working");
    assert.deepEqual(await opensRows(chat, "/c"), ["/clear", "/compact"]);
    listTerminals([]);
    listedPanes.push({
      pane: "p1",
      terminal: chat.terminal,
      tab: "tab",
      focused: false,
      status: "working",
      mod: "other",
    });
    await drawFor(chat, 400);
    escape(chat);
    await drawnUntil(chat.view, chat.cx, () => interrupts().length > 0);
    assert.deepEqual(interrupts(), [["interrupt", chat.terminal]]);
  });

  it("opens afresh for the same text when the terminal comes back, and reads the commands again, as it forgot them", async () => {
    const { chat, lists } = await openWithLists();
    await opensRows(chat, "/c");
    listTerminals([]);
    await drawFor(chat, 400);
    listTerminals([chat.terminal]);
    await drawnUntil(chat.view, chat.cx, () => rowsOf(chat).length > 0);
    await drawFor(chat, 400);
    assert.deepEqual(rowsOf(chat), ["/clear", "/compact"]);
    assert.deepEqual(lists.reads, ["command", "command"]);
  });
});

describe("a list answer that arrives after the terminal changed", () => {
  it("is dropped: the terminal's return reads the list again and shows that answer, not the late one", async () => {
    const { chat, lists } = await openWithLists();
    lists.files = { kind: "files", paths: ["stale.ts"], cut: false };
    const release = lists.hold();
    typeWithCaret(chat, "@s");
    await drawnUntil(chat.view, chat.cx, () => menuOf(chat).kind === "message");
    listTerminals([]);
    await drawFor(chat, 400);
    lists.files = { kind: "files", paths: ["fresh.ts"], cut: false };
    release();
    await drawFor(chat, 200);
    listTerminals([chat.terminal]);
    await drawnUntil(chat.view, chat.cx, () => rowsOf(chat).length > 0);
    assert.deepEqual(rowsOf(chat), ["fresh.ts"]);
    assert.deepEqual(
      lists.reads.filter((read) => read === "file"),
      ["file", "file"],
    );
  });
});

describe("the keys of an open menu", () => {
  it("move the highlight with the arrows, wrapping at both ends", async () => {
    const { chat } = await openWithLists();
    assert.deepEqual(await opensRows(chat, "/"), ["/clear", "/review", "/compact"]);
    const highlighted = (): number | undefined => {
      const menu = menuOf(chat);
      return menu.kind === "rows" ? menu.highlighted : undefined;
    };
    assert.equal(highlighted(), 0);
    menuKey(chat, "down");
    assert.equal(highlighted(), 1);
    menuKey(chat, "down");
    assert.equal(highlighted(), 2);
    menuKey(chat, "down");
    assert.equal(highlighted(), 0);
    menuKey(chat, "up");
    assert.equal(highlighted(), 2);
    menuKey(chat, "up");
    assert.equal(highlighted(), 1);
  });

  it("pick the highlighted row on Enter and on Tab, and a clicked row on a click, and the menu closes", async () => {
    const { chat } = await openWithLists();
    await opensRows(chat, "/c");
    menuKey(chat, "down");
    menuKey(chat, "enter");
    assert.equal(fieldOf(chat).text, "/compact ");
    assert.deepEqual(menuOf(chat), { kind: "closed" });
    await opensRows(chat, "/c");
    menuKey(chat, "tab");
    assert.equal(fieldOf(chat).text, "/clear ");
    await opensRows(chat, "/c");
    clickRow(chat, 1);
    assert.equal(fieldOf(chat).text, "/compact ");
    assert.deepEqual(menuOf(chat), { kind: "closed" });
    assert.deepEqual(sends(), []);
  });

  it("have Enter with no row to pick send the text, as it does with the menu closed; Tab with no row sends nothing", async () => {
    const { chat } = await openWithLists();
    typeWithCaret(chat, "/zzz");
    await drawnUntil(chat.view, chat.cx, () => menuOf(chat).kind === "message");
    menuKey(chat, "tab");
    await drawFor(chat, 100);
    assert.deepEqual(sends(), []);
    menuKey(chat, "enter");
    await drawnUntil(chat.view, chat.cx, () => sends().length > 0);
    assert.deepEqual(sends(), [["send", chat.terminal, "--", "/zzz"]]);
  });

  it("close the menu on Esc, which stays closed while the same trigger stays and opens again for a new one", async () => {
    const { chat } = await openWithLists();
    await opensRows(chat, "/c");
    menuKey(chat, "escape");
    assert.deepEqual(menuOf(chat), { kind: "closed" });
    await typesAndWaits(chat, "/co");
    assert.deepEqual(menuOf(chat), { kind: "closed" });
    await typesAndWaits(chat, "");
    assert.deepEqual(await opensRows(chat, "/c"), ["/clear", "/compact"]);
  });

  it("have an Esc that closed the menu not also interrupt the working agent, while a later Esc does", async () => {
    const { chat } = await openWithLists("working");
    await opensRows(chat, "/c");
    menuKey(chat, "escape");
    escape(chat);
    await drawFor(chat, 300);
    assert.deepEqual(interrupts(), []);
    assert.deepEqual(menuOf(chat), { kind: "closed" });
    escape(chat);
    await drawnUntil(chat.view, chat.cx, () => interrupts().length > 0);
    assert.deepEqual(interrupts(), [["interrupt", chat.terminal]]);
  });
});

describe("a pick", () => {
  it("writes the draft and the caret into the field, which keeps the keyboard, and keeps the draft for the terminal", async () => {
    const { chat } = await openWithLists();
    await opensRows(chat, "/c later", 2);
    const focused = fieldOf(chat).focuses;
    menuKey(chat, "enter");
    assert.equal(fieldOf(chat).text, "/clear later");
    assert.deepEqual(caretOf(chat), { start: 7, end: 7 });
    assert.ok(fieldOf(chat).focuses > focused, "the field was not given the keyboard");
    const second = await opened(begin(chat.terminal));
    assert.equal(fieldOf(second).text, "/clear later");
  });

  it("writes a file's path after the at sign, quoted when it holds a space", async () => {
    const lists = answerLists({ commands: COMMANDS, files: { kind: "files", paths: ["a b/c.ts"], cut: false } });
    const chat = await openChat();
    await commandsAsked(chat, lists);
    assert.deepEqual(await opensRows(chat, "see @a"), ["a b/c.ts"]);
    menuKey(chat, "enter");
    assert.equal(fieldOf(chat).text, 'see @"a b/c.ts" ');
    assert.deepEqual(caretOf(chat), { start: 16, end: 16 });
    assert.deepEqual(lists.reads, ["command", "file"]);
  });
});

describe("the caret", () => {
  it("is followed with no typing: moving it out of the trigger word closes the menu and moving it back opens it", async () => {
    const { chat } = await openWithLists();
    await opensRows(chat, "see @src");
    placeCaret(chat, 3);
    await drawnUntil(chat.view, chat.cx, () => menuOf(chat).kind === "closed");
    assert.deepEqual(menuOf(chat), { kind: "closed" });
    placeCaret(chat, 8);
    await drawnUntil(chat.view, chat.cx, () => rowsOf(chat).length > 0);
    assert.deepEqual(rowsOf(chat), ["docs/src.md", "src/a.ts"]);
  });

  it("is followed up to the caret: moving it inside the word narrows the list to what comes before it", async () => {
    const { chat } = await openWithLists();
    assert.deepEqual(await opensRows(chat, "/compact"), ["/compact"]);
    placeCaret(chat, 2);
    await drawnUntil(chat.view, chat.cx, () => rowsOf(chat).length === 2);
    assert.deepEqual(rowsOf(chat), ["/clear", "/compact"]);
  });

  it("closes the menu for a selection, which counts as no caret, and opens it when the selection ends", async () => {
    const { chat } = await openWithLists();
    await opensRows(chat, "/c");
    placeCaret(chat, 0, 2);
    await drawnUntil(chat.view, chat.cx, () => menuOf(chat).kind === "closed");
    assert.deepEqual(menuOf(chat), { kind: "closed" });
    placeCaret(chat, 2);
    await drawnUntil(chat.view, chat.cx, () => rowsOf(chat).length > 0);
    assert.deepEqual(rowsOf(chat), ["/clear", "/compact"]);
  });
});
