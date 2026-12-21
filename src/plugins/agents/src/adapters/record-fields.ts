// The checks an adapter makes on a value read from a transcript line, where nothing is known of its shape: that it is a
// record, a whole number, a name or a time. Each answers with a type guard or an absent value, never a throw, so a line
// of the wrong shape is left out instead of failing the read.

/** A record read from a transcript line, with the fields of an unknown type. */
export type Fields = Readonly<Record<string, unknown>>;

/**
 * Whether a value is a record: an object that is neither null nor a list.
 *
 * @param {unknown} value - A value read from a transcript line.
 * @returns {boolean} True when the value is a record.
 */
export const isFields = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Whether a value is a whole number a line or a byte offset can be: a safe integer that is not negative.
 *
 * @param {unknown} value - A value read from a transcript line.
 * @returns {boolean} True when the value is a non-negative safe integer.
 */
export const isWhole = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/**
 * Whether a value is a name: a string with at least one character.
 *
 * @param {unknown} value - A value read from a transcript line.
 * @returns {boolean} True when the value is a string that is not empty.
 */
export const isName = (value: unknown): value is string => typeof value === "string" && value !== "";

/**
 * A name, or nothing when the value is not one.
 *
 * @param {unknown} value - A value read from a transcript line.
 * @returns {string | undefined} The value when it is a name; undefined otherwise.
 */
export const nameOf = (value: unknown): string | undefined => (isName(value) ? value : undefined);

/**
 * A name, or null when the value is not one.
 *
 * @param {unknown} value - A value read from a transcript line.
 * @returns {string | null} The value when it is a name; null otherwise.
 */
export const nameOrNull = (value: unknown): string | null => (isName(value) ? value : null);

/**
 * The time a line was written, read from its timestamp text.
 *
 * @param {unknown} value - The timestamp field of a transcript line.
 * @returns {number | null} Milliseconds since the epoch; null when the value is not a date text.
 */
export const timeOf = (value: unknown): number | null => {
  const time = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isFinite(time) ? time : null;
};
