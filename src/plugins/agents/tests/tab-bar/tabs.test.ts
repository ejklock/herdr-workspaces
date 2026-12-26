// What the tab bar says of each tab: its name, its icon and its mark, with its agent on screen or shown as a chat.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { ChatTerminal } from "../../src/chat/chat-terminals.ts";
import { shownTabs, type TabPane, type TabRow } from "../../src/tab-bar/tabs.ts";

const tab = (over: Partial<TabRow> = {}): TabRow => ({
  id: "b1",
  name: "Terminal",
  named: false,
  active: true,
  zoomed: false,
  status: null,
  ...over,
});
const claude = { key: "claude", name: "Claude Code", agent: true, icon: "agents/claude.svg", tint: false };
const zsh = { key: "zsh", name: "zsh", agent: false, icon: "programs/terminal.svg", tint: true };
const pane = (over: Partial<TabPane> = {}): TabPane => ({
  pane: "p1",
  tab: "b1",
  terminal: "t1",
  title: "",
  zoomed: false,
  program: claude,
  ...over,
});
const chatPane = (over: Partial<TabPane> = {}): TabPane =>
  pane({ terminal: null, title: "Chat view", program: null, ...over });
const behind = (over: Partial<ChatTerminal> = {}): ChatTerminal => ({
  address: "t1",
  title: "✳ Fix the login",
  status: "working",
  program: { key: "claude", name: "Claude Code", agent: true, icon: { path: "agents/claude.svg", tint: false } },
  ...over,
});

const NO_CHATS: ReadonlyMap<string, ChatTerminal> = new Map();
/** What the bar shows of one tab. */
const shown = (row: TabRow, panes: readonly TabPane[], chats = NO_CHATS) => shownTabs([row], panes, chats, false)[0];
const label = (row: Partial<TabRow>, over: Partial<TabPane>) => shown(tab(row), [pane(over)])?.label;

describe("a tab whose agent is shown as a chat", () => {
  it("keeps the name, the icon and the working mark it has with the agent's terminal on screen", () => {
    const onScreen = shown(tab({ status: "working" }), [pane({ title: "✳ Fix the login" })]);
    const asChat = shown(tab(), [chatPane()], new Map([["p1", behind()]]));
    assert.deepEqual(asChat, onScreen);
    assert.deepEqual(asChat, {
      id: "b1",
      label: "Fix the login",
      icon: { path: "agents/claude.svg", tint: false },
      mark: "working",
      active: true,
    });
  });

  it("has no mark while the agent rests", () => {
    for (const status of ["idle", undefined] as const)
      assert.equal(shown(tab(), [chatPane()], new Map([["p1", behind({ status })]]))?.mark, undefined);
  });

  it("is led by the agent behind the chat, not by the shell before it", () => {
    const panes = [pane({ pane: "p0", terminal: "t0", program: zsh }), chatPane()];
    assert.equal(shown(tab(), panes, new Map([["p1", behind()]]))?.label, "Fix the login");
  });

  it("does not lend its mark to another tab", () => {
    const tabs = shownTabs(
      [tab(), tab({ id: "b2" })],
      [chatPane(), pane({ pane: "p2", tab: "b2" })],
      new Map([["p1", behind()]]),
      false,
    );
    assert.deepEqual(
      tabs.map((one) => one.mark),
      ["working", undefined],
    );
  });
});

describe("the mark of a tab", () => {
  it("is the one that asks most of the person, of the terminals on screen and the chats", () => {
    const mark = (status: TabRow["status"], chat: ChatTerminal["status"]) =>
      shown(tab({ status }), [chatPane()], new Map([["p1", behind({ status: chat })]]))?.mark;
    assert.deepEqual(
      [mark("working", "blocked"), mark("blocked", "working"), mark("working", "done"), mark("idle", "idle")],
      ["blocked", "blocked", "done", undefined],
    );
  });
});

describe("a turn that ended in a chat", () => {
  const ended = new Map([
    ["p1", behind({ status: "done" })],
    ["p2", behind({ status: "done" })],
  ]);
  const marks = (inFront: boolean) =>
    shownTabs(
      [tab(), tab({ id: "b2", active: false })],
      [chatPane(), chatPane({ pane: "p2", tab: "b2" })],
      ended,
      inFront,
    ).map((one) => one.mark);

  it("is no news in the tab the person looks at, and is in every other", () => {
    assert.deepEqual(marks(true), [undefined, "done"]);
  });

  it("is news in the active tab while another pane of it is zoomed over the chat, and none in the zoomed chat", () => {
    const mark = (chat: boolean) =>
      shownTabs(
        [tab({ zoomed: true })],
        [chatPane({ zoomed: chat }), pane({ pane: "p3", zoomed: !chat })],
        ended,
        true,
      )[0]?.mark;
    assert.deepEqual([mark(false), mark(true)], ["done", undefined]);
  });

  it("is news in the active tab too while another window is in front", () => {
    assert.deepEqual(marks(false), ["done", "done"]);
  });
});

describe("the name of a tab", () => {
  it("is the one a person gave it, whatever its agent says", () => {
    assert.equal(label({ named: true, name: "Login" }, { title: "✳ Fix the login" }), "Login");
  });

  it("is the program's when nobody named it and the title says nothing more", () => {
    for (const title of ["", "✳ ", "t1", "Claude Code", "✳ CLAUDE", "~/work", "✳ /srv/app", "me@host: app"])
      assert.equal(label({}, { title }), "Claude Code", JSON.stringify(title));
  });

  it("is the program's, not the title, for a shell", () => {
    assert.equal(label({}, { title: "npm test", program: zsh }), "zsh");
  });

  it("is the title of an agent whose tab has only the program's name as its own", () => {
    assert.equal(label({ named: true, name: "Claude Code" }, { title: "✳ Fix the login" }), "Fix the login");
  });

  it("keeps the bracket a title starts with and drops the agent's status glyph", () => {
    assert.equal(label({}, { title: "✳ (login) fix" }), "(login) fix");
  });

  it("says Terminal for a tab with no program, or with no pane listed yet", () => {
    assert.equal(label({}, { program: null }), "Terminal");
    assert.deepEqual(shown(tab(), []), { id: "b1", label: "Terminal", icon: undefined, mark: undefined, active: true });
  });

  it("ends in Z while a pane of the tab is zoomed", () => {
    assert.equal(label({ zoomed: true }, {}), "Claude Code Z");
  });
});
