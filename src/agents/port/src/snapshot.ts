// The usage snapshot: the one document a usage watch computes for a terminal's agent, whatever the agent, and the usage
// mod publishes to every mod. Its fields are JSON, so a part the agent does not report is null rather than absent.

/** The only snapshot version this reader knows; any other is read as no snapshot. */
export const SNAPSHOT_VERSION = 1;

/** The longest snapshot text read, in characters; a longer one is refused before it is parsed. */
export const MAX_SNAPSHOT_CHARS = 256 * 1024;

/**
 * The shared key a consumer sets to the list of terminals whose usage it shows. Each entry holds `terminal` (Herdr's
 * id), `machine` (the machine the terminal runs on, null or absent for this computer) and `program` (the key of the
 * terminal's program in Herdr's program table, which picks the agent whose usage is read); an entry with no program,
 * or one whose agent's usage is not computed, is left out.
 */
export const WANT_KEY = "usage.want";

/** The shared key holding each wanted terminal's snapshot, keyed by Herdr's terminal id; a failed read is absent. */
export const BY_TERMINAL_KEY = "usage.byTerminal";

export type ContextUse = { used: number; size: number };

export type TokenTally = { input: number; output: number; cacheRead: number; cacheWrite: number };

/** A rate-limit window, such as the five-hour or seven-day one; `usedPercent` may pass 100 when the limit is exceeded. */
export type LimitWindow = {
  id: string;
  label: string;
  usedPercent: number;
  resetsAt: string | null;
  minutes: number | null;
};

export type UsageSnapshot = {
  version: typeof SNAPSHOT_VERSION;
  agent: string;
  terminal: string;
  at: string;
  model: string | null;
  context: ContextUse | null;
  tokens: TokenTally | null;
  costUsd: number | null;
  /** Why the windows are not the account's now: the last read failed (the windows are the last read) or the account
   * has none to show; null when the windows are the last read's. */
  limitsNote: string | null;
  windows: LimitWindow[];
};

type Fields = Record<string, unknown>;

/** Marks a field whose value breaks the schema, so the whole snapshot is refused. */
const INVALID = Symbol("invalid");
type Read<T> = T | typeof INVALID;

const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

const isFields = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const isName = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const isTime = (value: unknown): value is string =>
  typeof value === "string" && ISO_TIME.test(value) && !Number.isNaN(Date.parse(value));

/** A field that may be null or absent (read as null), else must pass `read`. */
function nullable<T>(value: unknown, read: (value: unknown) => Read<T>): Read<T | null> {
  return value === undefined || value === null ? null : read(value);
}

function readContext(value: unknown): Read<ContextUse | null> {
  if (!isFields(value) || !isCount(value.used) || !isCount(value.size)) return INVALID;
  // A size of 0 is an agent that does not know its window yet: no context rather than a division by zero.
  return value.size === 0 ? null : { used: value.used, size: value.size };
}

function readTokens(value: unknown): Read<TokenTally> {
  if (!isFields(value)) return INVALID;
  const { input, output, cacheRead, cacheWrite } = value;
  if (!isCount(input) || !isCount(output) || !isCount(cacheRead) || !isCount(cacheWrite)) return INVALID;
  return { input, output, cacheRead, cacheWrite };
}

function readWindow(value: unknown): LimitWindow | undefined {
  if (!isFields(value) || !isName(value.id) || typeof value.label !== "string" || !isCount(value.usedPercent))
    return undefined;
  const resetsAt = nullable(value.resetsAt, (time) => (isTime(time) ? time : INVALID));
  const minutes = nullable(value.minutes, (count) => (isCount(count) ? count : INVALID));
  if (resetsAt === INVALID || minutes === INVALID) return undefined;
  return { id: value.id, label: value.label, usedPercent: value.usedPercent, resetsAt, minutes };
}

/** The windows the agent reported well; a window it got wrong is left out, never the whole snapshot. */
function readWindows(value: unknown): Read<LimitWindow[]> {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) return INVALID;
  return value.map(readWindow).filter((window) => window !== undefined);
}

type Measures = Pick<UsageSnapshot, "model" | "context" | "tokens" | "costUsd" | "limitsNote" | "windows">;

/** The parts an agent may leave out; undefined when one it reported breaks the schema. */
function readMeasures(fields: Fields): Measures | undefined {
  const model = nullable(fields.model, (name) => (typeof name === "string" ? name : INVALID));
  const context = nullable(fields.context, readContext);
  const tokens = nullable(fields.tokens, readTokens);
  const costUsd = nullable(fields.costUsd, (cost) => (isCount(cost) ? cost : INVALID));
  const limitsNote = nullable(fields.limitsNote, (note) => (typeof note === "string" ? note : INVALID));
  const windows = readWindows(fields.windows);
  if (
    model === INVALID ||
    context === INVALID ||
    tokens === INVALID ||
    costUsd === INVALID ||
    limitsNote === INVALID ||
    windows === INVALID
  )
    return undefined;
  return { model, context, tokens, costUsd, limitsNote, windows };
}

function readFields(fields: Fields): UsageSnapshot | undefined {
  const { agent, terminal, at } = fields;
  if (fields.version !== SNAPSHOT_VERSION || !isName(agent) || !isName(terminal) || !isTime(at)) return undefined;
  const measures = readMeasures(fields);
  return measures === undefined ? undefined : { version: SNAPSHOT_VERSION, agent, terminal, at, ...measures };
}

/**
 * Reads a snapshot file's text against the one version this reader knows, keeping only the fields of that version.
 *
 * @param {string} text - The file's text as the agent's adapter wrote it.
 * @returns {UsageSnapshot | undefined} The snapshot; undefined for text over the size cap, text that is not JSON, an
 *   unknown version, or a field that breaks the schema (a negative or non-finite count, a time that is not ISO).
 *   A malformed limit window is dropped and the rest kept.
 */
export function parseSnapshot(text: string): UsageSnapshot | undefined {
  if (text.length > MAX_SNAPSHOT_CHARS) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  return isFields(value) ? readFields(value) : undefined;
}
