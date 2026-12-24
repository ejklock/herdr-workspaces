import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  chatWidth,
  columnWidth,
  conversationLook,
  subAgentPlace,
  subAgentViewParts,
  sendMode,
  toolCallsShown,
} from "../../src/kernel/options.ts";

// The one module that reads the chat's layout options, from the layout's resolved options as Herdr's layoutOptions()
// gives them: each option has a default for no value and for a value this chat does not know.

const NOT_CHOICES = [undefined, null, 0, 1, true, {}, [], "", "Cards", "CARDS", " full", "unknown"];

describe("the chat's layout options", () => {
  it("draw the conversation in the terminal's look unless the person chose cards (Proves: conversation_look and its default)", () => {
    assert.equal(conversationLook({}), "terminal");
    assert.equal(conversationLook({ conversation_look: "terminal" }), "terminal");
    assert.equal(conversationLook({ conversation_look: "cards" }), "cards");
    for (const value of NOT_CHOICES) assert.equal(conversationLook({ conversation_look: value }), "terminal");
  });

  it("draw the chat at medium width unless the person chose small or full (Proves: chat_width and its default)", () => {
    assert.equal(chatWidth({}), "medium");
    for (const width of ["small", "medium", "full"] as const) assert.equal(chatWidth({ chat_width: width }), width);
    for (const value of NOT_CHOICES) assert.equal(chatWidth({ chat_width: value }), "medium");
  });

  it("give each width its column: 600 pixels, 960 pixels, or the pane's whole width (Proves: the column of each width)", () => {
    assert.deepEqual([columnWidth("small"), columnWidth("medium"), columnWidth("full")], [600, 960, "100%"]);
  });

  it("show the tool calls automatically unless the person chose open or closed (Proves: tool_calls and its default)", () => {
    assert.equal(toolCallsShown({}), "automatic");
    for (const value of ["automatic", "open", "closed"] as const)
      assert.equal(toolCallsShown({ tool_calls: value }), value);
    for (const value of NOT_CHOICES) assert.equal(toolCallsShown({ tool_calls: value }), "automatic");
  });

  it("steer on Enter while the agent works unless the person chose queue (Proves: enter_while_working and its default)", () => {
    assert.equal(sendMode({}), "steer");
    for (const mode of ["steer", "queue"] as const) assert.equal(sendMode({ enter_while_working: mode }), mode);
    for (const value of NOT_CHOICES) assert.equal(sendMode({ enter_while_working: value }), "steer");
  });

  it("show a chosen sub-agent in the chat unless the person chose the pane (Proves: subagents_view and its default)", () => {
    assert.equal(subAgentPlace({}), "chat");
    assert.equal(subAgentPlace({ subagents_view: "chat" }), "chat");
    assert.equal(subAgentPlace({ subagents_view: "pane" }), "pane");
    for (const value of NOT_CHOICES) assert.equal(subAgentPlace({ subagents_view: value }), "chat");
  });

  it("read each option from its own key and no other (Proves: one key per option)", () => {
    const all = { conversation_look: "cards", chat_width: "full", tool_calls: "closed", subagents_view: "pane" };
    assert.deepEqual(
      [conversationLook(all), chatWidth(all), toolCallsShown(all), subAgentPlace(all)],
      ["cards", "full", "closed", "pane"],
    );
    const none = { chat_width: "small", tool_calls: "open", subagents_view: "pane" };
    assert.deepEqual([conversationLook(none), chatWidth({ conversation_look: "cards" })], ["terminal", "medium"]);
  });

  it("give a sub-agent's view its card, its list and its keys by the place and the pane (Proves: the parts of each place)", () => {
    assert.deepEqual(subAgentViewParts({ place: "chat", pinned: false, terminalKnown: true }), {
      card: true,
      list: "under-card",
      openInPane: true,
      keys: "field",
    });
    assert.equal(subAgentViewParts({ place: "chat", pinned: false, terminalKnown: false }).openInPane, false);
    assert.deepEqual(subAgentViewParts({ place: "pane", pinned: false, terminalKnown: true }), {
      card: false,
      list: "foot",
      openInPane: false,
      keys: "view",
    });
    assert.deepEqual(subAgentViewParts({ place: "chat", pinned: true, terminalKnown: true }), {
      card: false,
      list: "none",
      openInPane: false,
      keys: "none",
    });
  });
});
