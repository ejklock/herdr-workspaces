import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isMainChain } from "#claude-code/main-chain.ts";

// Which lines of a Claude Code transcript belong to the conversation itself: not a sub-agent's, not a teammate's.

describe("a line of the main conversation", () => {
  it("is a line with no sidechain flag and no team", () => {
    assert.equal(isMainChain({ type: "assistant" }), true);
  });

  it("is a line whose sidechain flag is false", () => {
    assert.equal(isMainChain({ isSidechain: false }), true);
  });

  it("is not a sidechain line of a session's transcript", () => {
    assert.equal(isMainChain({ isSidechain: true }), false);
  });

  it("is a sidechain line of a sub-agent's own transcript", () => {
    assert.equal(isMainChain({ isSidechain: true }, true), true);
  });

  it("is not a teammate's line, in a session's transcript or a sub-agent's own", () => {
    assert.equal(isMainChain({ teamName: "reviewers" }), false);
    assert.equal(isMainChain({ teamName: "reviewers" }, true), false);
  });

  it("counts an empty team name as no team", () => {
    assert.equal(isMainChain({ teamName: "" }), true);
  });

  it("treats a sidechain flag that is not a boolean as not set", () => {
    assert.equal(isMainChain({ isSidechain: "true" }), true);
    assert.equal(isMainChain({ isSidechain: 1 }), true);
    assert.equal(isMainChain({ isSidechain: null }), true);
  });
});
