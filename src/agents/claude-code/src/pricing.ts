// What a model's tokens cost in US dollars, as data.
//
// Source: Anthropic's API pricing page, https://platform.claude.com/docs/en/about-claude/pricing ("Model pricing" and
// "Fast mode pricing" tables). Copied 2026-12-21. Prices are per million tokens at the Claude API's global rates:
// regional endpoints, US-only inference and the Batch API are priced otherwise, and a transcript does not say which a
// request used. On that page every 5-minute cache write costs 1.25 times the input price and every 1-hour write twice
// it; a cache read costs 0.1 times it, except where a model's row says 0.05 or 0.025. Fast mode has its own input and
// output prices, with the same multipliers on top. Claude Haiku 5.5 is priced by each request's prompt length (over
// 100,000 tokens pays more), which totals cannot tell, so it is left out rather than guessed.

/** One model's tokens by kind, as a usage count splits them. */
export type ModelTokens = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
};

/** A model's prices per million tokens: input and output, the cache read's share of input, and fast mode's own prices. */
type Price = { input: number; output: number; readShare: number; fast?: { input: number; output: number } };

const WRITE_5M_SHARE = 1.25;
const WRITE_1H_SHARE = 2;
const STANDARD_READ = 0.1;
const MILLION = 1_000_000;

/** The prices by model id, without a release date: an id followed by `-YYYYMMDD` is looked up by its id alone. */
const PRICES: Readonly<Record<string, Price>> = {
  "claude-fable-5-2": { input: 8, output: 40, readShare: 0.025, fast: { input: 16, output: 80 } },
  "claude-mythos-5-2": { input: 8, output: 40, readShare: 0.025, fast: { input: 16, output: 80 } },
  "claude-fable-5-1": { input: 10, output: 50, readShare: 0.025 },
  "claude-mythos-5-1": { input: 10, output: 50, readShare: 0.025 },
  "claude-fable-5": { input: 10, output: 50, readShare: STANDARD_READ },
  "claude-mythos-5": { input: 10, output: 50, readShare: STANDARD_READ },
  "claude-opus-5-6": { input: 4, output: 20, readShare: 0.05, fast: { input: 8, output: 40 } },
  "claude-opus-5-5": { input: 4, output: 20, readShare: 0.05, fast: { input: 8, output: 40 } },
  "claude-opus-5": { input: 5, output: 25, readShare: STANDARD_READ, fast: { input: 10, output: 50 } },
  "claude-opus-4-8": { input: 5, output: 25, readShare: STANDARD_READ },
  "claude-opus-4-7": { input: 5, output: 25, readShare: STANDARD_READ },
  "claude-opus-4-6": { input: 5, output: 25, readShare: STANDARD_READ },
  "claude-opus-4-5": { input: 5, output: 25, readShare: STANDARD_READ },
  "claude-opus-4-1": { input: 15, output: 75, readShare: STANDARD_READ },
  "claude-opus-4": { input: 15, output: 75, readShare: STANDARD_READ },
  "claude-sonnet-5-6": { input: 2, output: 10, readShare: 0.05 },
  "claude-sonnet-5-5": { input: 2, output: 10, readShare: 0.05 },
  "claude-sonnet-5": { input: 2, output: 10, readShare: STANDARD_READ },
  "claude-sonnet-4-6": { input: 3, output: 15, readShare: STANDARD_READ },
  "claude-sonnet-4-5": { input: 3, output: 15, readShare: STANDARD_READ },
  "claude-sonnet-4": { input: 3, output: 15, readShare: STANDARD_READ },
  "claude-haiku-4-5": { input: 1, output: 5, readShare: STANDARD_READ },
};

/** A model id and the release date that may follow it: a hyphen and exactly eight digits. */
const DATED_ID = /^(.+)-\d{8}$/;

const priceOf = (id: string): Price | undefined => (Object.hasOwn(PRICES, id) ? PRICES[id] : undefined);

/**
 * Gives what one model's tokens cost.
 *
 * @param {string} model - The model id a reply names: an id of the table, optionally followed by `-YYYYMMDD`.
 * @param {ModelTokens} tokens - The model's tokens by kind.
 * @param {{ fast?: boolean }} options - `fast` prices the tokens at fast mode's prices.
 * @returns {number | undefined} The cost in US dollars; undefined for a model the table lacks (including Haiku 5.5,
 *   whose price depends on each request) and for fast mode on a model with no fast price, never a guess.
 */
export function costOfModelTokens(
  model: string,
  tokens: ModelTokens,
  options: { fast?: boolean } = {},
): number | undefined {
  const price = priceOf(model) ?? priceOf(DATED_ID.exec(model)?.[1] ?? "");
  if (price === undefined) return undefined;
  const rates = options.fast === true ? price.fast : price;
  if (rates === undefined) return undefined;
  const perToken =
    tokens.input * rates.input +
    tokens.cacheWrite5m * rates.input * WRITE_5M_SHARE +
    tokens.cacheWrite1h * rates.input * WRITE_1H_SHARE +
    tokens.cacheRead * rates.input * price.readShare +
    tokens.output * rates.output;
  return perToken / MILLION;
}
