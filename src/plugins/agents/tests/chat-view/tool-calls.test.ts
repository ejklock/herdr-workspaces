import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { toolCallsShown } from "../../src/chat-view/tool-calls.ts";

// How the chat shows its tool calls, read from the Workspaces layout's "tool_calls" option.

const LAYOUT = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "..",
  "..",
  "layouts",
  "Workspaces.json",
);

describe("the tool calls option", () => {
  it("reads each of its choices", () => {
    assert.equal(toolCallsShown({ tool_calls: "automatic" }), "automatic");
    assert.equal(toolCallsShown({ tool_calls: "open" }), "open");
    assert.equal(toolCallsShown({ tool_calls: "closed" }), "closed");
  });

  it("is automatic for no choice or one the chat does not know", () => {
    for (const value of [undefined, "", "Open", "folded", 1, true])
      assert.equal(toolCallsShown({ tool_calls: value }), "automatic", String(value));
    assert.equal(toolCallsShown({}), "automatic");
  });

  it("is declared by the layout with automatic as its default", () => {
    const layout = JSON.parse(readFileSync(LAYOUT, "utf8")) as {
      options?: Record<string, { default?: unknown; choices?: { value: string }[] }>;
    };
    const option = layout.options?.["tool_calls"];
    assert.ok(option !== undefined, "the layout declares tool_calls");
    assert.equal(toolCallsShown({ tool_calls: option.default }), "automatic");
    assert.deepEqual(
      option.choices?.map((choice) => choice.value),
      ["automatic", "open", "closed"],
    );
  });
});
