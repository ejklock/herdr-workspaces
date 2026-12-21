import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { tooltipOf } from "../../src/chat/tooltip.ts";

const binding = (keys: string, action: string) => ({ section: "global", keys, action });

describe("the chat button's tooltip", () => {
  it("names the key bound to the chat toggle", () => {
    assert.equal(tooltipOf([binding("cmd-t", "tab.new"), binding("ctrl-;", "chat.toggle")]), "Toggle chat (ctrl-;)");
  });

  it("names what a pane header's button does, with the toggle's keys", () => {
    assert.equal(tooltipOf([binding("ctrl-;", "chat.toggle")], "Show terminal"), "Show terminal (ctrl-;)");
    assert.equal(tooltipOf([], "Show chat"), "Show chat");
  });

  it("names every key bound to the chat toggle", () => {
    assert.equal(
      tooltipOf([binding("ctrl-;", "chat.toggle"), binding("alt-c", "chat.toggle")]),
      "Toggle chat (ctrl-;, alt-c)",
    );
  });

  it("names no key when none is bound", () => {
    assert.equal(tooltipOf([binding("cmd-t", "tab.new")]), "Toggle chat");
  });

  it("ignores a command of another mod that only starts like the toggle", () => {
    assert.equal(
      tooltipOf([binding("alt-c", "chat.toggle-all"), binding("alt-d", "other.chat.toggle")]),
      "Toggle chat",
    );
  });
});
