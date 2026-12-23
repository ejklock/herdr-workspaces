// The context window of each model Claude Code runs, as data.
//
// Source: the model list of Anthropic's API documentation, https://platform.claude.com/docs/en/about-claude/models/overview
// (the "All models" table, context window column). Copied 2026-11-03 and checked against the published page on
// 2026-12-22. That page lists Claude Sonnet 4 and Sonnet 4.5 at 200K tokens, retired, with no larger window, so none
// of the models below has an extended one.

/** A model's context window: its standard size, and the larger one it is extended to once the context passes the standard. */
export type ContextWindow = { window: number; extended?: number };

const ONE_MILLION = 1_000_000;
const TWO_HUNDRED_K = 200_000;

/** The windows by model id, without a release date: an id followed by `-YYYYMMDD` is looked up by its id alone. */
const CONTEXT_WINDOWS: Readonly<Record<string, ContextWindow>> = {
  "claude-fable-5-2": { window: ONE_MILLION },
  "claude-mythos-5-2": { window: ONE_MILLION },
  "claude-fable-5-1": { window: ONE_MILLION },
  "claude-mythos-5-1": { window: ONE_MILLION },
  "claude-fable-5": { window: ONE_MILLION },
  "claude-mythos-5": { window: ONE_MILLION },
  "claude-opus-5-6": { window: ONE_MILLION },
  "claude-opus-5-5": { window: ONE_MILLION },
  "claude-opus-5": { window: ONE_MILLION },
  "claude-opus-4-8": { window: ONE_MILLION },
  "claude-opus-4-7": { window: ONE_MILLION },
  "claude-opus-4-6": { window: ONE_MILLION },
  "claude-sonnet-5-6": { window: ONE_MILLION },
  "claude-sonnet-5-5": { window: ONE_MILLION },
  "claude-sonnet-5": { window: ONE_MILLION },
  "claude-sonnet-4-6": { window: ONE_MILLION },
  "claude-haiku-5-5": { window: ONE_MILLION },
  "claude-opus-4-5": { window: TWO_HUNDRED_K },
  "claude-haiku-4-5": { window: TWO_HUNDRED_K },
  "claude-sonnet-4-5": { window: TWO_HUNDRED_K },
  "claude-opus-4-1": { window: TWO_HUNDRED_K },
  "claude-sonnet-4": { window: TWO_HUNDRED_K },
  "claude-opus-4": { window: TWO_HUNDRED_K },
};

/** A model id and the release date that may follow it: a hyphen and exactly eight digits. */
const DATED_ID = /^(.+)-\d{8}$/;

const entryOf = (table: Readonly<Record<string, ContextWindow>>, id: string): ContextWindow | undefined =>
  Object.hasOwn(table, id) ? table[id] : undefined;

/**
 * Gives a model's context window.
 *
 * @param {string} model - The model id a reply names: an id of the table, optionally followed by `-YYYYMMDD`.
 * @param {number} used - The tokens the context holds now, which decide between a standard and an extended window.
 * @param {Readonly<Record<string, ContextWindow>>} table - The windows by id; the bundled table unless another is given.
 *   A caller that knows a model's extended window passes a table giving that model an `extended` size, and `used`
 *   then decides between the two; the bundled table has no extended window.
 * @returns {number | undefined} The standard window, or the extended one when the model has one and `used` is above
 *   the standard window; undefined for an id the table lacks, including an id whose suffix is not eight digits and
 *   one that only begins with a model's id.
 */
export function contextWindowOf(
  model: string,
  used: number,
  table: Readonly<Record<string, ContextWindow>> = CONTEXT_WINDOWS,
): number | undefined {
  const entry = entryOf(table, model) ?? entryOf(table, DATED_ID.exec(model)?.[1] ?? "");
  if (entry === undefined) return undefined;
  return entry.extended !== undefined && used > entry.window ? entry.extended : entry.window;
}
