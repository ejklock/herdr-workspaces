import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { subAgentPlace, subAgentViewParts } from "../../src/chat-view/subagent-place.ts";

// Where a chosen sub-agent's conversation shows, from the Workspaces layout's options as Herdr's layoutOptions() resolves
// them: in the chat, above the input card that still writes to the main agent, or in place of the chat pane, with no
// input card and the list of sub-agents at its foot.

type Choice = { kind?: unknown; label?: unknown; default: unknown; choices: { value: unknown; label: unknown }[] };

/** The "Sub-agents" option the Workspaces layout declares for Settings > Look. */
function declared(): Choice {
  const layout = JSON.parse(
    readFileSync(new URL("../../../../../layouts/Workspaces.json", import.meta.url), "utf8"),
  ) as { options?: Record<string, Choice> };
  const option = layout.options?.["subagents_view"];
  assert.ok(option !== undefined, "the layout declares subagents_view");
  assert.equal(option.kind, "choice");
  return option;
}

describe("where a sub-agent shows", () => {
  it("is in the chat when the layout gives no value (Proves: a layout without the option keeps today's view)", () => {
    assert.equal(subAgentPlace({}), "chat");
  });

  it("is the place the person chose: in the chat or in place of the pane (Proves: the choice reaches the chat)", () => {
    assert.equal(subAgentPlace({ subagents_view: "chat" }), "chat");
    assert.equal(subAgentPlace({ subagents_view: "pane" }), "pane");
  });

  it("is in the chat for a value it does not know, a capitalized one, a number or a boolean (Proves: misuse falls back)", () => {
    for (const value of ["Pane", "split", "", 1, true, false])
      assert.equal(subAgentPlace({ subagents_view: value }), "chat", String(value));
  });

  it("is in the chat when another option holds the value pane (Proves: only its own key counts)", () => {
    assert.equal(subAgentPlace({ chat_width: "pane" }), "chat");
  });

  it("reaches both places from the choices the layout declares, the default in the chat (Proves: the layout and the chat agree on key and values)", () => {
    const option = declared();
    assert.equal(option.label, "Sub-agents");
    assert.deepEqual(
      option.choices.map((choice) => [choice.value, choice.label]),
      [
        ["chat", "In the chat"],
        ["pane", "In place of the pane"],
      ],
    );
    assert.equal(subAgentPlace({ subagents_view: option.default }), "chat");
  });
});

describe("what a chosen sub-agent's view holds", () => {
  it("in the chat: the input card, the list under it, Open in pane, and the field takes the keys (Proves: today's view stays the default)", () => {
    assert.deepEqual(subAgentViewParts({ place: "chat", pinned: false, terminalKnown: true }), {
      card: true,
      list: "under-card",
      openInPane: true,
      keys: "field",
    });
  });

  it("in place of the pane: no input card, the list at the foot, no Open in pane, and the view takes the keys (Proves: a sub-agent takes no messages)", () => {
    assert.deepEqual(subAgentViewParts({ place: "pane", pinned: false, terminalKnown: true }), {
      card: false,
      list: "foot",
      openInPane: false,
      keys: "view",
    });
  });

  it("in a pane opened for one sub-agent: neither card nor list nor Open in pane, whatever the place (Proves: a pinned pane stays alone)", () => {
    for (const place of ["chat", "pane"] as const) {
      assert.deepEqual(
        subAgentViewParts({ place, pinned: true, terminalKnown: true }),
        { card: false, list: "none", openInPane: false, keys: "none" },
        place,
      );
    }
  });

  it("in the chat with no known terminal: the card and list but no Open in pane (Proves: a pane needs the agent's terminal)", () => {
    assert.deepEqual(subAgentViewParts({ place: "chat", pinned: false, terminalKnown: false }), {
      card: true,
      list: "under-card",
      openInPane: false,
      keys: "field",
    });
  });
});
