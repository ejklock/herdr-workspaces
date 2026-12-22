import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { contextWindowOf } from "#claude-code/models.ts";

// The context window of a model, from the table of the models Anthropic lists.

const ONE_MILLION = 1_000_000;
const TWO_HUNDRED_K = 200_000;

describe("the context window of a model", () => {
  const millionTokenModels = [
    "claude-fable-5-2",
    "claude-mythos-5-2",
    "claude-fable-5-1",
    "claude-mythos-5-1",
    "claude-fable-5",
    "claude-mythos-5",
    "claude-opus-5-6",
    "claude-opus-5-5",
    "claude-opus-5",
    "claude-opus-4-8",
    "claude-opus-4-7",
    "claude-opus-4-6",
    "claude-sonnet-5-6",
    "claude-sonnet-5-5",
    "claude-sonnet-5",
    "claude-sonnet-4-6",
    "claude-haiku-5-5",
  ];
  for (const model of millionTokenModels) {
    it(`is one million tokens for ${model}`, () => {
      assert.equal(contextWindowOf(model, 0), ONE_MILLION);
    });
  }

  const smallModels = [
    "claude-haiku-4-5",
    "claude-opus-4-5",
    "claude-sonnet-4-5",
    "claude-opus-4-1",
    "claude-sonnet-4",
    "claude-opus-4",
  ];
  for (const model of smallModels) {
    it(`is two hundred thousand tokens for ${model}`, () => {
      assert.equal(contextWindowOf(model, 0), TWO_HUNDRED_K);
    });
  }

  it("is the same for a model's id followed by its release date", () => {
    assert.equal(contextWindowOf("claude-haiku-4-5-20251001", 0), TWO_HUNDRED_K);
    assert.equal(contextWindowOf("claude-opus-4-5-20251101", 0), TWO_HUNDRED_K);
    assert.equal(contextWindowOf("claude-sonnet-4-5-20250929", 0), TWO_HUNDRED_K);
    assert.equal(contextWindowOf("claude-opus-4-1-20250805", 0), TWO_HUNDRED_K);
    assert.equal(contextWindowOf("claude-sonnet-4-20250514", 0), TWO_HUNDRED_K);
    assert.equal(contextWindowOf("claude-opus-4-20250514", 0), TWO_HUNDRED_K);
    assert.equal(contextWindowOf("claude-opus-4-8-20260101", 0), ONE_MILLION);
  });

  it("is none for an id whose suffix is not eight digits", () => {
    assert.equal(contextWindowOf("claude-haiku-4-5-2025100", 0), undefined);
    assert.equal(contextWindowOf("claude-haiku-4-5-202510011", 0), undefined);
    assert.equal(contextWindowOf("claude-haiku-4-5-latest", 0), undefined);
    assert.equal(contextWindowOf("claude-haiku-4-5-", 0), undefined);
    assert.equal(contextWindowOf("claude-opus-4-8[1m]", 0), undefined);
  });

  it("is none for an unknown id, an empty string and the agent's own marker", () => {
    assert.equal(contextWindowOf("claude-unknown-9", 0), undefined);
    assert.equal(contextWindowOf("gpt-5", 0), undefined);
    assert.equal(contextWindowOf("", 0), undefined);
    assert.equal(contextWindowOf("<synthetic>", 0), undefined);
    assert.equal(contextWindowOf("-20251001", 0), undefined);
  });

  it("stays the model's window however many tokens are used when the model has no extended window", () => {
    assert.equal(contextWindowOf("claude-haiku-4-5", TWO_HUNDRED_K + 1), TWO_HUNDRED_K);
    assert.equal(contextWindowOf("claude-opus-4-8", ONE_MILLION + 1), ONE_MILLION);
  });

  it("is none for a name that an object holds as its own property", () => {
    assert.equal(contextWindowOf("constructor", 0), undefined);
    assert.equal(contextWindowOf("__proto__", 0), undefined);
    assert.equal(contextWindowOf("toString", 0), undefined);
  });
});

describe("the context window of a model from a table given", () => {
  const table = {
    "claude-sonnet-4": { window: TWO_HUNDRED_K, extended: ONE_MILLION },
    "claude-plain-1": { window: 64_000 },
  };

  it("is the standard window when the tokens used are at it, and the extended one one token above it", () => {
    assert.equal(contextWindowOf("claude-sonnet-4", 0, table), TWO_HUNDRED_K);
    assert.equal(contextWindowOf("claude-sonnet-4", TWO_HUNDRED_K, table), TWO_HUNDRED_K);
    assert.equal(contextWindowOf("claude-sonnet-4", TWO_HUNDRED_K + 1, table), ONE_MILLION);
    assert.equal(contextWindowOf("claude-sonnet-4-20250514", TWO_HUNDRED_K + 1, table), ONE_MILLION);
  });

  it("is the model's window above it when the model has no extended one", () => {
    assert.equal(contextWindowOf("claude-plain-1", 64_001, table), 64_000);
  });

  it("is none for an id that only begins with a model's id", () => {
    assert.equal(contextWindowOf("claude-sonnet-4-5-20250929", 0, table), undefined);
    assert.equal(contextWindowOf("claude-sonnet-4-5", 0, table), undefined);
  });
});
