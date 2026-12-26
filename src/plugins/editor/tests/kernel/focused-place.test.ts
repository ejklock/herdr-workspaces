// Test design: what the sidebar's Files and Changes views read of the focus, as one function over the values Herdr gives.
//
// | Case                    | Scenario                                                          | Asserts                                                     |
// | a terminal pane         | it has the focus                                                  | the pane, the focus and the space as Herdr gives them; no terminal read |
// | a chat pane             | paired with a terminal, on this computer and on another machine   | reads as that terminal: its address and folder, no mod      |
// | a chat whose agent moved | the chat told the folder its agent works in, not the one the shell was opened in | reads the folder told, in focus and beside an editor; another terminal's counts for nothing |
// | a chat with no terminal | its terminal closed, has no folder, or the shared value is broken | stays a mod pane                                            |
// | a mod pane              | a folder in its tab, only in another tab of the space, only in another space | the space's folder is the nearest; else the one Herdr keeps |
// | nothing                 | no focus and no space                                             | nothing                                                     |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { focusedPlace, type PlaceReads } from "#kernel/focused-place.ts";

const SPACE = { id: "A", folder: "/opened-from", machine: null, active: true, tabs: [{ id: "t1" }, { id: "t2" }] };
const OTHER = { id: "B", folder: "/b", machine: null, active: false, tabs: [{ id: "t9" }] };

/** The focus on a pane of the tab `t1` of the space A. */
const on = (pane: string, terminal: string | null = null, cwd: string | null = null) => ({
  space: "A",
  tab: "t1",
  pane,
  terminal,
  cwd,
});

const reads = (over: Partial<PlaceReads>): PlaceReads => ({
  focus: null,
  panes: [],
  spaces: [OTHER, SPACE],
  chatPanes: undefined,
  chatFolders: undefined,
  terminals: () => [],
  ...over,
});

describe("a terminal pane with the focus", () => {
  it("reads as Herdr gives it, and asks for no terminal", () => {
    const got = focusedPlace(
      reads({
        focus: on("p1", "7", "/w"),
        panes: [{ pane: "p1", tab: "t1", cwd: "/w/sub" }],
        terminals: () => assert.fail("read the terminals"),
      }),
    );
    assert.deepEqual(got, {
      focus: { space: "A", pane: "p1", terminal: "7", cwd: "/w" },
      pane: { pane: "p1", cwd: "/w/sub" },
      space: { id: "A", folder: "/opened-from", machine: null },
    });
  });
});

describe("a chat pane with the focus", () => {
  const chat = { pane: "c1", mod: "chat-view", tab: "t1", cwd: null };

  for (const address of ["7", "box/7"]) {
    it(`reads as the terminal ${address} behind it`, () => {
      const got = focusedPlace(
        reads({
          focus: on("c1"),
          panes: [chat],
          chatPanes: [["c1", address]],
          terminals: () => [
            { address: "8", cwd: "/no" },
            { address, cwd: "/project" },
          ],
        }),
      );
      assert.deepEqual(got.focus, { space: "A", pane: "c1", terminal: address, cwd: "/project" });
      assert.deepEqual(got.pane, { pane: "c1", cwd: "/project" });
    });
  }

  /** The chat of a terminal opened in /home, with what the chats told of where their agents work. */
  const placeWith = (chatFolders: unknown, cwd: string | null = "/home") =>
    focusedPlace(
      reads({
        focus: on("c1"),
        panes: [chat],
        chatPanes: [["c1", "box/7"]],
        chatFolders,
        terminals: () => [{ address: "box/7", cwd }],
      }),
    );

  it("reads the folder its agent works in, not the one the terminal was opened in", () => {
    const got = placeWith([["box/7", "/home/project"]]);
    assert.deepEqual(got.focus, { space: "A", pane: "c1", terminal: "box/7", cwd: "/home/project" });
    assert.deepEqual(got.pane, { pane: "c1", cwd: "/home/project" });
    assert.equal(placeWith([["box/7", "/home/project"]], null).pane?.cwd, "/home/project");
  });

  it("reads the terminal's own folder while no folder was told for it", () => {
    for (const told of [undefined, "box/7", [["7", "/other"]], [["box/7", ""]], [["box/7", 4]]])
      assert.equal(placeWith(told).pane?.cwd, "/home", JSON.stringify(told));
  });

  const unpaired: [string, Partial<PlaceReads>][] = [
    ["its terminal closed", { chatPanes: [["c1", "7"]], chatFolders: [["7", "/project"]], terminals: () => [] }],
    ["its terminal has no folder", { chatPanes: [["c1", "7"]], terminals: () => [{ address: "7", cwd: null }] }],
    ["no pair names it", { chatPanes: [["c2", "7"]], terminals: () => [{ address: "7", cwd: "/project" }] }],
    ["the shared value is no list", { chatPanes: "c1", terminals: () => [{ address: "7", cwd: "/project" }] }],
  ];
  for (const [why, over] of unpaired) {
    it(`stays a mod pane when ${why}`, () => {
      const got = focusedPlace(reads({ focus: on("c1"), panes: [chat], ...over }));
      assert.deepEqual(got.pane, { pane: "c1", mod: "chat-view", cwd: null });
      assert.equal(got.focus?.terminal, null);
    });
  }
});

describe("another mod's pane with the focus", () => {
  const editor = { pane: "e1", mod: "editor", tab: "t1" };
  const folderWith = (over: Partial<PlaceReads>) => focusedPlace(reads({ focus: on("e1"), ...over })).space?.folder;

  it("gives the space the folder of a pane in the same tab before one of another tab", () => {
    const panes = [{ pane: "p2", tab: "t2", cwd: "/two" }, editor, { pane: "p1", tab: "t1", cwd: "/one" }];
    assert.equal(folderWith({ panes }), "/one");
  });

  it("gives the space the folder of a pane in another of its tabs, never one of another space", () => {
    const panes = [{ pane: "p9", tab: "t9", cwd: "/nine" }, editor, { pane: "p2", tab: "t2", cwd: "/two" }];
    assert.equal(folderWith({ panes }), "/two");
  });

  it("counts a chat pane beside it with its terminal's folder", () => {
    const panes = [editor, { pane: "c1", mod: "chat-view", tab: "t1" }];
    const terminals = () => [{ address: "7", cwd: "/project" }];
    assert.equal(folderWith({ panes, chatPanes: [["c1", "7"]], terminals }), "/project");
    const chatFolders = [["7", "/project/worktree"]];
    assert.equal(folderWith({ panes, chatPanes: [["c1", "7"]], chatFolders, terminals }), "/project/worktree");
  });

  it("keeps the space's own folder when no pane of the space has one", () => {
    const panes = [editor, { pane: "p9", tab: "t9", cwd: "/nine" }];
    assert.equal(folderWith({ panes }), "/opened-from");
  });
});

describe("nothing with the focus", () => {
  it("gives nothing when no space is shown", () => {
    assert.deepEqual(focusedPlace(reads({ spaces: [] })), { focus: null, pane: undefined, space: undefined });
  });
});
