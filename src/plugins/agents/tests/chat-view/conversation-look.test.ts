import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { conversationLook } from "../../src/chat-view/conversation-look.ts";

// The look the chat draws its conversation in, from the Workspaces layout's options as Herdr's layoutOptions() resolves
// them: the person's choice in Settings > Look, else the layout's default.

type Choice = { kind?: unknown; default: unknown; choices: { value: unknown }[] };

/** The "Conversation look" option the Workspaces layout declares for Settings > Look. */
function declared(): Choice {
  const layout = JSON.parse(
    readFileSync(new URL("../../../../../layouts/Workspaces.json", import.meta.url), "utf8"),
  ) as { options?: Record<string, Choice> };
  const option = layout.options?.["conversation_look"];
  assert.ok(option !== undefined, "the layout declares conversation_look");
  assert.equal(option.kind, "choice");
  return option;
}

describe("the conversation's look", () => {
  it("is the terminal's when the layout gives no value (Proves: a layout without the option)", () => {
    assert.equal(conversationLook({}), "terminal");
  });

  it("is the cards look when the person chose Cards (Proves: the choice reaches the chat)", () => {
    assert.equal(conversationLook({ conversation_look: "cards" }), "cards");
  });

  it("is the terminal's when the person chose Terminal", () => {
    assert.equal(conversationLook({ conversation_look: "terminal" }), "terminal");
  });

  it("is the terminal's for a value it does not know, a capitalized one or a switch's boolean (Proves: misuse falls back)", () => {
    for (const value of ["Cards", "card", "", true, false])
      assert.equal(conversationLook({ conversation_look: value }), "terminal", String(value));
  });

  it("is the terminal's when another option holds cards (Proves: only its own key counts)", () => {
    assert.equal(conversationLook({ chat_width: "cards" }), "terminal");
  });

  it("reaches both looks from the choices the layout declares, the default drawing the terminal's (Proves: the layout and the chat agree on key and values)", () => {
    const option = declared();
    const looks = option.choices.map((choice) => conversationLook({ conversation_look: choice.value }));
    assert.deepEqual([...looks].sort(), ["cards", "terminal"]);
    assert.equal(conversationLook({ conversation_look: option.default }), "terminal");
  });
});
