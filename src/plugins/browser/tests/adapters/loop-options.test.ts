import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { failTheTask } from "../../src/adapters/loop-options.ts";

describe("what the loop does with a command whose adapter failed", () => {
  it("fails the task with the adapter's own error", () => {
    const error = new Error("the adapter failed");
    assert.throws(
      () => failTheTask({ type: "navigate" }, error),
      (thrown) => thrown === error,
    );
  });

  it("fails the task with a rejection that is not an Error as it came", () => {
    assert.throws(
      () => failTheTask({ type: "navigate" }, "plain text"),
      (thrown) => thrown === "plain text",
    );
  });
});
