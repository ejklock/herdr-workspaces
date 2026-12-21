import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { latestContextOf } from "#claude-code/context.ts";

// The latest main-chain reply of a transcript, read as the model that gave it and the context it took in.

type Usage = Record<string, unknown>;

const reply = (fields: Record<string, unknown> = {}): Record<string, unknown> => ({
  type: "assistant",
  isSidechain: false,
  requestId: "req_1",
  message: {
    id: "msg_1",
    model: "claude-opus-4-8",
    usage: { input_tokens: 10, cache_creation_input_tokens: 200, cache_read_input_tokens: 3000, output_tokens: 50 },
  },
  ...fields,
});

const replyWith = (model: string, usage: Usage, fields: Record<string, unknown> = {}): string =>
  JSON.stringify(reply({ message: { id: "msg_2", model, usage }, ...fields }));

const usageOf = (input: number, read: number, write: number): Usage => ({
  input_tokens: input,
  cache_read_input_tokens: read,
  cache_creation_input_tokens: write,
  output_tokens: 9,
});

describe("the context of the latest main-chain reply", () => {
  it("is the model and the input, cache read and cache creation tokens of the reply", () => {
    assert.deepEqual(latestContextOf([JSON.stringify(reply())]), { model: "claude-opus-4-8", used: 3210 });
  });

  it("is the later reply's when there are two", () => {
    const lines = [replyWith("claude-opus-4-8", usageOf(1, 1, 1)), replyWith("claude-sonnet-5", usageOf(2, 20, 200))];
    assert.deepEqual(latestContextOf(lines), { model: "claude-sonnet-5", used: 222 });
  });

  it("is the last block's numbers when a reply's blocks are written as separate lines", () => {
    const lines = [
      replyWith("claude-opus-4-8", usageOf(5, 100, 7)),
      replyWith("claude-opus-4-8", usageOf(5, 100, 7)),
      replyWith("claude-opus-4-8", usageOf(5, 100, 8)),
    ];
    assert.deepEqual(latestContextOf(lines), { model: "claude-opus-4-8", used: 113 });
  });

  it("counts a missing cache field as 0", () => {
    const lines = [replyWith("claude-opus-4-8", { input_tokens: 7, output_tokens: 1 })];
    assert.deepEqual(latestContextOf(lines), { model: "claude-opus-4-8", used: 7 });
  });

  it("skips a later sidechain reply for the earlier main one", () => {
    const lines = [
      replyWith("claude-opus-4-8", usageOf(1, 1, 1)),
      replyWith("claude-haiku-4-5", usageOf(9, 9, 9), { isSidechain: true }),
    ];
    assert.deepEqual(latestContextOf(lines), { model: "claude-opus-4-8", used: 3 });
  });

  it("skips a later teammate's reply for the earlier main one", () => {
    const lines = [
      replyWith("claude-opus-4-8", usageOf(1, 1, 1)),
      replyWith("claude-haiku-4-5", usageOf(9, 9, 9), { teamName: "reviewers" }),
    ];
    assert.deepEqual(latestContextOf(lines), { model: "claude-opus-4-8", used: 3 });
  });

  it("skips a later line the agent wrote itself for the earlier model's reply", () => {
    const lines = [replyWith("claude-opus-4-8", usageOf(1, 1, 1)), replyWith("<synthetic>", usageOf(0, 0, 0))];
    assert.deepEqual(latestContextOf(lines), { model: "claude-opus-4-8", used: 3 });
  });

  it("skips a later line that is not JSON, not an object, or has a usage field that is not a number", () => {
    const lines = [
      replyWith("claude-opus-4-8", usageOf(1, 1, 1)),
      "{not json",
      "[1,2]",
      "null",
      "7",
      replyWith("claude-sonnet-5", { ...usageOf(9, 9, 9), input_tokens: "9" }),
      replyWith("claude-sonnet-5", { ...usageOf(9, 9, 9), cache_read_input_tokens: null }),
      replyWith("claude-sonnet-5", { ...usageOf(9, 9, 9), cache_creation_input_tokens: "9" }),
      replyWith("claude-sonnet-5", { ...usageOf(9, 9, 9), input_tokens: -1 }),
      JSON.stringify({ type: "assistant", message: { id: "m", model: "claude-sonnet-5" } }),
      JSON.stringify({ type: "assistant", message: { id: "m", model: "claude-sonnet-5", usage: "many" } }),
      JSON.stringify({ type: "assistant", message: { id: "m", usage: usageOf(9, 9, 9) } }),
    ];
    assert.deepEqual(latestContextOf(lines), { model: "claude-opus-4-8", used: 3 });
  });

  it("skips lines that are not a reply", () => {
    const lines = [
      replyWith("claude-opus-4-8", usageOf(1, 1, 1)),
      JSON.stringify({ type: "user", message: { model: "claude-sonnet-5", usage: usageOf(9, 9, 9) } }),
      JSON.stringify({ type: "system", subtype: "turn_duration" }),
    ];
    assert.deepEqual(latestContextOf(lines), { model: "claude-opus-4-8", used: 3 });
  });

  it("is none for a transcript with no reply", () => {
    assert.equal(latestContextOf([JSON.stringify({ type: "user", message: { content: "hi" } })]), undefined);
  });

  it("is none for no lines", () => {
    assert.equal(latestContextOf([]), undefined);
  });

  it("is none when every reply is a sidechain's, a teammate's, the agent's own or unreadable", () => {
    const lines = [
      replyWith("claude-opus-4-8", usageOf(1, 1, 1), { isSidechain: true }),
      replyWith("claude-opus-4-8", usageOf(1, 1, 1), { teamName: "reviewers" }),
      replyWith("<synthetic>", usageOf(1, 1, 1)),
      "{",
    ];
    assert.equal(latestContextOf(lines), undefined);
  });
});

const boundary = (fields: Record<string, unknown> = {}): string =>
  JSON.stringify({ type: "system", subtype: "compact_boundary", isSidechain: false, ...fields });

describe("the context after a compaction", () => {
  it("is compacted when the boundary comes after the last reply", () => {
    const lines = [replyWith("claude-opus-4-8", usageOf(1, 1, 1)), boundary()];
    assert.deepEqual(latestContextOf(lines), { compacted: true, model: "claude-opus-4-8" });
  });

  it("is compacted when the lines after the boundary hold no reply", () => {
    const lines = [
      replyWith("claude-opus-4-8", usageOf(1, 1, 1)),
      boundary(),
      JSON.stringify({ type: "user", message: { content: "go on" } }),
    ];
    assert.deepEqual(latestContextOf(lines), { compacted: true, model: "claude-opus-4-8" });
  });

  it("is the reply that comes after the boundary", () => {
    const lines = [
      replyWith("claude-opus-4-8", usageOf(1, 1, 1)),
      boundary(),
      replyWith("claude-sonnet-5", usageOf(4, 5, 6)),
    ];
    assert.deepEqual(latestContextOf(lines), { model: "claude-sonnet-5", used: 15 });
  });

  it("is compacted when there is a boundary and no reply anywhere", () => {
    assert.deepEqual(latestContextOf([boundary()]), { compacted: true });
  });

  it("carries the model of the nearest main-chain reply before the boundary", () => {
    const lines = [
      replyWith("claude-opus-4-8", usageOf(1, 1, 1)),
      replyWith("claude-sonnet-5", usageOf(2, 2, 2)),
      JSON.stringify({ type: "user" }),
      boundary(),
    ];
    assert.deepEqual(latestContextOf(lines), { compacted: true, model: "claude-sonnet-5" });
  });

  it("carries no model when the only reply before the boundary is a sub-agent's", () => {
    const lines = [replyWith("claude-haiku-4-5", usageOf(1, 1, 1), { isSidechain: true }), boundary()];
    assert.deepEqual(latestContextOf(lines), { compacted: true });
  });

  it("carries no model when the only reply before the boundary is a teammate's", () => {
    const lines = [replyWith("claude-haiku-4-5", usageOf(1, 1, 1), { teamName: "reviewers" }), boundary()];
    assert.deepEqual(latestContextOf(lines), { compacted: true });
  });

  it("skips a sub-agent's reply between the main reply and the boundary", () => {
    const lines = [
      replyWith("claude-opus-4-8", usageOf(1, 1, 1)),
      replyWith("claude-haiku-4-5", usageOf(1, 1, 1), { isSidechain: true }),
      boundary(),
    ];
    assert.deepEqual(latestContextOf(lines), { compacted: true, model: "claude-opus-4-8" });
  });

  it("carries the reply's model past an older boundary", () => {
    const lines = [boundary(), replyWith("claude-opus-4-8", usageOf(1, 1, 1)), boundary()];
    assert.deepEqual(latestContextOf(lines), { compacted: true, model: "claude-opus-4-8" });
  });

  it("is none when there is neither a boundary nor a reply", () => {
    assert.equal(latestContextOf([JSON.stringify({ type: "system", subtype: "turn_duration" })]), undefined);
  });

  it("ignores a sub-agent's boundary after the last reply", () => {
    const lines = [replyWith("claude-opus-4-8", usageOf(1, 1, 1)), boundary({ isSidechain: true })];
    assert.deepEqual(latestContextOf(lines), { model: "claude-opus-4-8", used: 3 });
  });

  it("ignores a teammate's boundary after the last reply", () => {
    const lines = [replyWith("claude-opus-4-8", usageOf(1, 1, 1)), boundary({ teamName: "reviewers" })];
    assert.deepEqual(latestContextOf(lines), { model: "claude-opus-4-8", used: 3 });
  });

  it("skips a boundary line that is not JSON", () => {
    const lines = [replyWith("claude-opus-4-8", usageOf(1, 1, 1)), '{"type":"system","subtype":"compact_boundary"'];
    assert.deepEqual(latestContextOf(lines), { model: "claude-opus-4-8", used: 3 });
  });

  it("is the reply when a boundary older than it precedes it, however many lines apart", () => {
    const lines = [boundary(), replyWith("claude-opus-4-8", usageOf(2, 2, 2)), JSON.stringify({ type: "user" })];
    assert.deepEqual(latestContextOf(lines), { model: "claude-opus-4-8", used: 6 });
  });
});
