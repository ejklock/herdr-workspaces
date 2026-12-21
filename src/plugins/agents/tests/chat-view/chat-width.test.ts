import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chatWidth, columnWidth } from "../../src/chat-view/chat-width.ts";

// How wide the chat draws its conversation and its card, from the Workspaces layout's options as Herdr's layoutOptions()
// resolves them: the person's choice in Settings > Look, else the layout's default.

type Choice = { kind?: unknown; label?: unknown; default: unknown; choices: { value: unknown; label: unknown }[] };

/** The "Chat width" option the Workspaces layout declares for Settings > Look. */
function declared(): Choice {
  const layout = JSON.parse(
    readFileSync(new URL("../../../../../layouts/Workspaces.json", import.meta.url), "utf8"),
  ) as { options?: Record<string, Choice> };
  const option = layout.options?.["chat_width"];
  assert.ok(option !== undefined, "the layout declares chat_width");
  assert.equal(option.kind, "choice");
  return option;
}

describe("the chat's width", () => {
  it("is medium when the layout gives no value (Proves: a layout without the option)", () => {
    assert.equal(chatWidth({}), "medium");
  });

  it("is the width the person chose: small, medium or full (Proves: the choice reaches the chat)", () => {
    for (const width of ["small", "medium", "full"] as const) assert.equal(chatWidth({ chat_width: width }), width);
  });

  it("is medium for a value it does not know, a capitalized one, a number or a switch's boolean (Proves: misuse falls back)", () => {
    for (const value of ["Full", "wide", "", 900, true, false])
      assert.equal(chatWidth({ chat_width: value }), "medium", String(value));
  });

  it("is medium when another option holds a width's name (Proves: only its own key counts)", () => {
    assert.equal(chatWidth({ conversation_look: "full" }), "medium");
  });

  it("reaches the three widths from the choices the layout declares, the default drawing medium (Proves: the layout and the chat agree on key and values)", () => {
    const option = declared();
    assert.equal(option.label, "Chat width");
    assert.deepEqual(
      option.choices.map((choice) => [choice.value, choice.label]),
      [
        ["small", "Small"],
        ["medium", "Medium"],
        ["full", "Full"],
      ],
    );
    assert.deepEqual(
      option.choices.map((choice) => chatWidth({ chat_width: choice.value })),
      ["small", "medium", "full"],
    );
    assert.equal(chatWidth({ chat_width: option.default }), "medium");
  });
});

describe("the column a width draws", () => {
  it("draws medium at 960 px, well wider than small's 600 px", () => {
    assert.equal(columnWidth("medium"), 960);
    assert.equal(columnWidth("small"), 600);
  });

  it("draws small as a narrower centered column", () => {
    assert.equal(columnWidth("small"), 600);
  });

  it("lets full take the pane's whole width", () => {
    assert.equal(columnWidth("full"), "100%");
  });
});
