import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { costOfModelTokens, type ModelTokens } from "#claude-code/pricing.ts";

// The cost of one model's tokens from the bundled price table, checked against the rows of Anthropic's pricing page.

const MILLION = 1_000_000;
const none: ModelTokens = { input: 0, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 };
const only = (kind: keyof ModelTokens, count = MILLION): ModelTokens => ({ ...none, [kind]: count });

/** Each price of a row, as one million tokens of each kind cost alone. */
const row = (model: string, fast = false): number[] =>
  (["input", "cacheWrite5m", "cacheWrite1h", "cacheRead", "output"] as const).map(
    (kind) => costOfModelTokens(model, only(kind), { fast }) ?? Number.NaN,
  );

const close = (actual: number[], expected: number[]): void =>
  assert.deepEqual(
    actual.map((value) => Math.round(value * 10_000) / 10_000),
    expected,
  );

describe("the cost of a model's tokens", () => {
  it("prices each kind of token as the published row does: input, 5m write, 1h write, cache read, output", () => {
    close(row("claude-opus-5-6"), [4, 5, 8, 0.2, 20]);
    close(row("claude-opus-5-5"), [4, 5, 8, 0.2, 20]);
    close(row("claude-opus-5"), [5, 6.25, 10, 0.5, 25]);
    close(row("claude-opus-4-8"), [5, 6.25, 10, 0.5, 25]);
    close(row("claude-opus-4-1"), [15, 18.75, 30, 1.5, 75]);
    close(row("claude-sonnet-5-6"), [2, 2.5, 4, 0.1, 10]);
    close(row("claude-sonnet-5"), [2, 2.5, 4, 0.2, 10]);
    close(row("claude-sonnet-4-6"), [3, 3.75, 6, 0.3, 15]);
    close(row("claude-fable-5-2"), [8, 10, 16, 0.2, 40]);
    close(row("claude-fable-5-1"), [10, 12.5, 20, 0.25, 50]);
    close(row("claude-fable-5"), [10, 12.5, 20, 1, 50]);
    close(row("claude-haiku-4-5"), [1, 1.25, 2, 0.1, 5]);
  });

  it("adds the kinds together", () => {
    const cost = costOfModelTokens("claude-sonnet-4-6", {
      input: 10_000,
      output: 2_000,
      cacheRead: 500_000,
      cacheWrite5m: 20_000,
      cacheWrite1h: 0,
    });
    assert.equal(Math.round((cost ?? 0) * 1e6) / 1e6, 0.03 + 0.03 + 0.15 + 0.075);
  });

  it("looks a model up by its id followed by a release date", () => {
    close(row("claude-haiku-4-5-20251001"), [1, 1.25, 2, 0.1, 5]);
  });

  it("gives no cost for a model the table lacks, an id that only begins with a model's, or a date that is not eight digits", () => {
    for (const model of ["claude-unknown-9", "claude-opus-5-6-extra", "claude-opus-5-6-2026", "", "<synthetic>"])
      assert.equal(costOfModelTokens(model, only("input")), undefined, model);
  });

  it("gives no cost for Haiku 5.5, whose price depends on each request's prompt length", () => {
    assert.equal(costOfModelTokens("claude-haiku-5-5", only("input")), undefined);
  });

  it("prices fast mode's input and output at its own prices, with the cache multipliers on top of its input price", () => {
    close(row("claude-opus-5-6", true), [8, 10, 16, 0.4, 40]);
    close(row("claude-fable-5-2", true), [16, 20, 32, 0.4, 80]);
    close(row("claude-opus-5", true), [10, 12.5, 20, 1, 50]);
  });

  it("gives no cost for fast mode on a model that has no fast price", () => {
    assert.equal(costOfModelTokens("claude-sonnet-4-6", only("output"), { fast: true }), undefined);
  });

  it("costs nothing for no tokens", () => {
    assert.equal(costOfModelTokens("claude-opus-5-6", none), 0);
  });
});
