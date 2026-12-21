import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

describe("the conversation port", () => {
  it("names no agent", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const port = readFileSync(join(here, "../src/conversation.ts"), "utf8").toLowerCase();
    for (const harness of ["claude", "anthropic", "codex", "opencode", "gemini", "pi agent"])
      assert.equal(port.includes(harness), false, harness);
  });
});
