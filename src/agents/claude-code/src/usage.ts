// The token totals of a Claude Code session, as the reader helper's `usage` command counts them: the line it prints
// read into totals and a resume point, the totals' arithmetic, the checkpoint a long session is resumed from, and the
// order a session's files are scanned in. Running the helper and keeping the checkpoint are the host's; this is the
// pure part.
import type { TokenTally } from "@herdr-ade/agent-port";
import { subAgentTranscript } from "./subagents.ts";

/** The counts of the messages a scan found: how many were counted, and their tokens by kind. */
export type UsageTotals = TokenTally & { messages: number };

/** What one scan of one file came to: its totals, where the next scan of it starts and the last message keys it saw. */
export type UsageScan = { totals: UsageTotals; next: number; recent: string[] };

/** The helper's line read: the scan, or why the line cannot be trusted. */
export type UsageScanParse = { kind: "scan"; scan: UsageScan } | { kind: "failed"; message: string };

/** The only checkpoint version that is read; a checkpoint of another version is as good as none. */
export const USAGE_CHECKPOINT_VERSION = 1;

/** Which session a checkpoint is of: the machine its agent runs on (null for this computer) and its transcript. */
export type UsageIdentity = { machine: string | null; transcript: string };

/**
 * What a session's scans came to so far. `offsets` is where the next scan of each file starts; `recent` is the keys the
 * last scan ended with, which the next scan is given so that no message counts twice.
 */
export type UsageCheckpoint = UsageIdentity & {
  version: typeof USAGE_CHECKPOINT_VERSION;
  offsets: Map<string, number>;
  recent: string[];
  totals: UsageTotals;
};

/** The most characters a checkpoint is read from, which is what the app home takes in one file. */
const MAX_CHECKPOINT_CHARS = 1024 * 1024;

/** The most keys the helper carries from one scan to the next. */
const MAX_RECENT_KEYS = 64;

/** A message key as the helper writes it: `<message.id>:<requestId>`, each of letters, digits and `_.-`. */
const MESSAGE_KEY = /^[A-Za-z0-9_.-]{1,128}:[A-Za-z0-9_.-]{1,128}$/;

/** Totals of nothing counted yet. */
export const EMPTY_USAGE_TOTALS: UsageTotals = { messages: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

type Fields = Record<string, unknown>;

const isFields = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A whole, non-negative number a count or an offset may be, with the largest exact number as its ceiling. */
const isWholeCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0;

/** A whole, non-negative number that is exact, which is what an offset into a file must be. */
const isOffset = (value: unknown): value is number => isWholeCount(value) && Number.isSafeInteger(value);

/** A count stopped at the largest exact number. */
const capped = (count: number): number => Math.min(count, Number.MAX_SAFE_INTEGER);

/** The message keys of a list, or undefined when it is not a list of at most 64 well-formed keys. */
function keysOf(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || value.length > MAX_RECENT_KEYS) return undefined;
  const keys: string[] = [];
  for (const key of value) {
    if (typeof key !== "string" || !MESSAGE_KEY.test(key)) return undefined;
    keys.push(key);
  }
  return keys;
}

/** The helper's counts, each stopped at the largest exact number; undefined when one is missing or not a count. */
function helperTotalsOf(fields: Fields): UsageTotals | undefined {
  const { messages, input_tokens: input, output_tokens: output } = fields;
  const { cache_creation_input_tokens: cacheWrite, cache_read_input_tokens: cacheRead } = fields;
  if (!isWholeCount(messages) || !isWholeCount(input) || !isWholeCount(output)) return undefined;
  if (!isWholeCount(cacheWrite) || !isWholeCount(cacheRead)) return undefined;
  return {
    messages: capped(messages),
    input: capped(input),
    output: capped(output),
    cacheRead: capped(cacheRead),
    cacheWrite: capped(cacheWrite),
  };
}

/**
 * Reads what the helper's `usage` command printed: one JSON line.
 *
 * @param {string} output - The command's standard output.
 * @returns {UsageScanParse} The totals, the offset the next scan starts at and the keys carried; a failure, never
 *   zero totals, for an empty output, more than one line, a line that is not JSON, a missing field, a count that is
 *   negative, fractional or not a number, an offset that is not exact, or keys that are not well-formed. A count
 *   past the largest exact number stops at it.
 */
export function parseUsageScan(output: string): UsageScanParse {
  const text = output.endsWith("\n") ? output.slice(0, -1) : output;
  if (text === "") return { kind: "failed", message: "the reader helper printed no usage" };
  if (text.includes("\n")) return { kind: "failed", message: "the reader helper printed more than one line of usage" };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { kind: "failed", message: "the reader helper's usage is not JSON" };
  }
  if (!isFields(value)) return { kind: "failed", message: "the reader helper's usage is not an object" };
  const totals = helperTotalsOf(value);
  const recent = keysOf(value.recent);
  if (totals === undefined || recent === undefined || !isOffset(value.next))
    return { kind: "failed", message: "the reader helper's usage has a missing or malformed field" };
  return { kind: "scan", scan: { totals, next: value.next, recent } };
}

/**
 * Adds two totals field by field.
 *
 * @param {UsageTotals} first - One of the totals.
 * @param {UsageTotals} second - The other.
 * @returns {UsageTotals} The sums, each stopped at the largest exact number rather than losing precision.
 */
export function addUsageTotals(first: UsageTotals, second: UsageTotals): UsageTotals {
  return {
    messages: capped(first.messages + second.messages),
    input: capped(first.input + second.input),
    output: capped(first.output + second.output),
    cacheRead: capped(first.cacheRead + second.cacheRead),
    cacheWrite: capped(first.cacheWrite + second.cacheWrite),
  };
}

/**
 * Writes a checkpoint as the text that is kept.
 *
 * @param {UsageCheckpoint} checkpoint - The checkpoint.
 * @returns {string} JSON that `parseUsageCheckpoint` reads back as the same checkpoint.
 */
export function serializeUsageCheckpoint(checkpoint: UsageCheckpoint): string {
  return JSON.stringify({
    version: checkpoint.version,
    machine: checkpoint.machine,
    transcript: checkpoint.transcript,
    offsets: [...checkpoint.offsets],
    recent: checkpoint.recent,
    totals: checkpoint.totals,
  });
}

/** The offsets of a list of `[path, offset]` pairs, each file once; undefined for anything else. */
function offsetsOf(value: unknown): Map<string, number> | undefined {
  if (!Array.isArray(value)) return undefined;
  const offsets = new Map<string, number>();
  for (const pair of value) {
    if (!Array.isArray(pair) || pair.length !== 2) return undefined;
    const [path, offset] = pair as unknown[];
    if (typeof path !== "string" || !isOffset(offset) || offsets.has(path)) return undefined;
    offsets.set(path, offset);
  }
  return offsets;
}

/** The kept totals: five exact, non-negative whole numbers; undefined for anything else. */
function keptTotalsOf(value: unknown): UsageTotals | undefined {
  if (!isFields(value)) return undefined;
  const { messages, input, output, cacheRead, cacheWrite } = value;
  return isOffset(messages) && isOffset(input) && isOffset(output) && isOffset(cacheRead) && isOffset(cacheWrite)
    ? { messages, input, output, cacheRead, cacheWrite }
    : undefined;
}

/**
 * Reads a kept checkpoint, trusting it only for the session it was made for.
 *
 * @param {string} text - The kept text.
 * @param {UsageIdentity} identity - The machine and transcript of the session being read.
 * @returns {UsageCheckpoint | undefined} The checkpoint; undefined for text over 1 MiB, text that is not JSON, a
 *   version that is not this one, another machine or transcript, an offset that is negative or not whole, a file
 *   listed twice, keys that are not well-formed, or totals that are not whole non-negative numbers.
 */
export function parseUsageCheckpoint(text: string, identity: UsageIdentity): UsageCheckpoint | undefined {
  if (text.length > MAX_CHECKPOINT_CHARS) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isFields(value) || value.version !== USAGE_CHECKPOINT_VERSION) return undefined;
  if (value.machine !== identity.machine || value.transcript !== identity.transcript) return undefined;
  const offsets = offsetsOf(value.offsets);
  const recent = keysOf(value.recent);
  const totals = keptTotalsOf(value.totals);
  if (offsets === undefined || recent === undefined || totals === undefined) return undefined;
  return { version: USAGE_CHECKPOINT_VERSION, ...identity, offsets, recent, totals };
}

/**
 * The files of a session in the order they are scanned, so that the keys one scan ends with reach the next.
 *
 * @param {string} transcript - The session's transcript.
 * @param {Iterable<string>} agentIds - The ids of the session's sub-agents, in any order.
 * @returns {string[]} The session's transcript, then each sub-agent's own transcript in the order of its id; an id
 *   that is not a plain one is left out and one given twice is listed once. Only the transcript when it is not a
 *   session's.
 */
export function usageScanOrder(transcript: string, agentIds: Iterable<string>): string[] {
  const subAgents = [...new Set(agentIds)].sort().flatMap((id) => {
    const path = subAgentTranscript(transcript, id);
    return path === undefined ? [] : [path];
  });
  return [transcript, ...subAgents];
}
