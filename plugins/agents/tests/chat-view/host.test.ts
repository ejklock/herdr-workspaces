import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isHostCopy } from "../../src/chat-view/host.ts";

describe("which copy of the chat view is the hidden one", () => {
  it("is the one whose props name the host role", () => {
    assert.equal(isHostCopy({ role: "host" }), true);
  });

  it("is not a pane that shows a terminal", () => {
    assert.equal(isHostCopy({ terminal: "t1" }), false);
  });

  it("is not a copy given no props", () => {
    assert.equal(isHostCopy({}), false);
    assert.equal(isHostCopy(null), false);
    assert.equal(isHostCopy(undefined), false);
  });

  it("is not a copy whose role is another word or not a word", () => {
    assert.equal(isHostCopy({ role: "other" }), false);
    assert.equal(isHostCopy({ role: 1 }), false);
  });
});
