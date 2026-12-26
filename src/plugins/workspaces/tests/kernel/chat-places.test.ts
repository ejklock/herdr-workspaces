import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { withChatFolders, withChatNames, type NameReads } from "#kernel/chat-places.ts";

const space = (id: string, name: string, more: { named?: boolean; tabs?: string[] } = {}) => ({
  id,
  name,
  named: more.named ?? false,
  tabs: (more.tabs ?? [`tab-${id}`]).map((tab) => ({ id: tab })),
});
const chat = (pane: string, tab: string) => ({ pane, tab, cwd: null, mod: "chat-view" });
const reads = (more: Partial<Record<keyof NameReads, unknown>> = {}): NameReads => ({
  panes: () => [chat("p1", "tab-a")],
  chatPanes: () => [["p1", "box/t1"]],
  chatFolders: () => undefined,
  terminals: () => [{ address: "box/t1", cwd: "/w/app" }],
  ...(more as Partial<NameReads>),
});
const nameOf = (more: Parameters<typeof reads>[0], listed = space("a", "se-guard")) =>
  withChatNames([listed], reads(more))[0]?.name;

describe("the name of a space nobody named whose agent is shown as a chat", () => {
  it("is the folder of the agent behind the chat, not the folder the space was opened from", () => {
    assert.equal(nameOf({}), "app");
  });

  it("is the folder the chat told its agent works in before the one its terminal was opened in", () => {
    assert.equal(nameOf({ chatFolders: () => [["box/t1", "/w/moved/"]] }), "moved");
  });

  it("is the name Herdr gave the space while the terminal was in it, as the repository of a folder inside it", () => {
    const terminals = (where: string, cwd: string) => () => [{ address: "box/t1", cwd, labels: { where } }];
    assert.equal(nameOf({ terminals: terminals("proj / 1", "/w/proj/src/deep") }), "proj");
    assert.equal(nameOf({ terminals: terminals("proj-fix / a / b", "/w/proj-fix") }), "proj-fix");
  });

  it("is not a name Herdr gave another space, as after the terminal was put in the wrong one", () => {
    const labels = { where: "other-project / 1" };
    assert.equal(nameOf({ terminals: () => [{ address: "box/t1", cwd: "/w/app", labels }] }), "app");
    const partOfOne = { where: "ap / 1" };
    assert.equal(nameOf({ terminals: () => [{ address: "box/t1", cwd: "/w/app", labels: partOfOne }] }), "app");
  });

  it("is the one of the first pane that works somewhere, as while every pane is a terminal", () => {
    const shell = { pane: "p2", tab: "tab-a", cwd: "/tmp" };
    const editor = { pane: "p0", tab: "tab-a", cwd: null, mod: "editor" };
    assert.equal(nameOf({ panes: () => [editor, chat("p1", "tab-a"), shell] }), "app");
    assert.equal(nameOf({ panes: () => [shell, chat("p1", "tab-a")] }), "se-guard");
  });
});

describe("the name of a space that stays as Herdr lists it", () => {
  it("is the one a person gave it", () => {
    assert.equal(nameOf({}, space("a", "Mine", { named: true })), "Mine");
  });

  it("is Herdr's while no folder tells another", () => {
    assert.equal(nameOf({ terminals: () => [] }), "se-guard");
    assert.equal(nameOf({ terminals: () => [{ address: "box/t1", cwd: "/" }] }), "se-guard");
    assert.equal(nameOf({ chatPanes: () => [["gone", "box/t1"]] }), "se-guard");
  });

  it("is Herdr's, with the same list and no other read, while no agent is shown as a chat", () => {
    const listed = [space("a", "se-guard")];
    const refuse = (): never => assert.fail("read with no chat open");
    for (const chatPanes of [undefined, [], "x"]) {
      const none = reads({ chatPanes: () => chatPanes, panes: refuse, terminals: refuse, chatFolders: refuse });
      assert.equal(withChatNames(listed, none), listed);
    }
  });
});

describe("the folder of a chat's pane", () => {
  const panes = [chat("p1", "tab-a"), { pane: "p2", tab: "tab-a", cwd: "/tmp" }, chat("p3", "tab-a")];

  it("is the one the agent behind it works in, and every other pane keeps its own", () => {
    const folders = withChatFolders(panes, reads()).map(({ cwd }) => cwd);
    assert.deepEqual(folders, ["/w/app", "/tmp", null]);
    const told = reads({ chatFolders: () => [["box/t1", "/w/moved"]] });
    assert.equal(withChatFolders(panes, told)[0]?.cwd, "/w/moved");
  });

  it("is none once the terminal is gone, also when the chat told one before", () => {
    const gone = reads({ terminals: () => [], chatFolders: () => [["box/t1", "/w/app"]] });
    assert.equal(withChatFolders(panes, gone)[0]?.cwd, null);
  });

  it("asks for no terminal, and gives the same list, while no agent is shown as a chat", () => {
    const none = reads({ chatPanes: () => undefined, terminals: (): never => assert.fail("read with no chat open") });
    assert.equal(withChatFolders(panes, none), panes);
  });
});
