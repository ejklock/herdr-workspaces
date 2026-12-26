// What a pane's header says: of a program on screen, and of the agent a chat pane stands in for.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { ChatTerminal } from "../../src/chat/chat-terminals.ts";
import { chatShown, paneShown, type HeaderPane } from "../../src/pane-header/shown.ts";

const claude = { key: "claude", name: "Claude Code", agent: true, shell: false, icon: "icons/claude.svg", tint: false };
const chatPane: HeaderPane = { name: null, title: "chat-view", status: null, program: null };
const behind: ChatTerminal = {
  address: "t1",
  title: "✳ Fix the login",
  status: "working",
  program: { key: "claude", name: "Claude Code", agent: true, icon: { path: "icons/claude.svg", tint: false } },
};

describe("the header of a chat pane", () => {
  it("says the name, the icon and the status the agent's terminal has on screen", () => {
    const onScreen = paneShown({ name: null, title: "✳ Fix the login", status: "working", program: claude });
    assert.deepEqual(chatShown(chatPane, behind), onScreen);
    assert.deepEqual(onScreen, {
      name: "Claude Code",
      icon: { path: "icons/claude.svg", tint: false },
      status: "working",
    });
  });

  it("keeps the name a person gave the pane", () => {
    assert.equal(chatShown({ ...chatPane, name: "Login" }, behind).name, "Login");
  });

  it("says the terminal's title for a program Herdr does not know, and the pane's own with none", () => {
    assert.equal(chatShown(chatPane, { ...behind, program: undefined }).name, "✳ Fix the login");
    assert.deepEqual(chatShown(chatPane, { ...behind, program: undefined, title: "", status: undefined }), {
      name: "chat-view",
      icon: undefined,
      status: null,
    });
  });
});

describe("the header of any other pane", () => {
  it("says a program that is no agent and no shell by its terminal's title, and one with neither as a shell", () => {
    const vim = { ...claude, name: "Vim", agent: false };
    assert.equal(paneShown({ name: null, title: "notes.md", status: null, program: vim }).name, "notes.md");
    assert.equal(paneShown({ name: null, title: "", status: null, program: vim }).name, "Vim");
    assert.equal(paneShown({ name: null, title: "", status: null, program: null }).name, "shell");
  });
});
