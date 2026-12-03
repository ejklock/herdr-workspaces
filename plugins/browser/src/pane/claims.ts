import { parseJob } from "../kernel/process.ts";
import type { Job } from "../kernel/process.ts";

/** Inputs for deciding which open browser pane a copy owns; `proof` is the pane the host showed this copy renders in. */
export type ClaimInput = {
  open: readonly string[];
  claims: Record<string, string>;
  token: string;
  current?: string | undefined;
  proof?: string | undefined;
  /** True once another copy took this copy's pane; such a copy never takes a pane without proof. */
  displaced?: boolean | undefined;
};

/** Proven pane identity (when known), the updated pane-to-token claims map and the tokens whose copies are gone. */
export type ClaimResult = {
  paneId: string | undefined;
  claims: Record<string, string>;
  evicted: string[];
  displaced: boolean;
};

/** What the host reports as focused: the pane holding the keyboard, or no pane at all. */
export type FocusReading = { pane: string | null } | null | undefined;

/** Effects of the sweep that removes what copies with no live browser left behind. */
export type LeftoverPorts = {
  listFrames: () => Promise<string[]>;
  jobTokens: () => string[];
  alive: (token: string) => Promise<boolean>;
  removeJob: (token: string) => void;
  removeFrames: (token: string) => Promise<void>;
};

const FRAME_NAME = /^(.+)-f\d+\.jpg$/;
const JOB_KEY_PREFIX = "browser.job:";

/** Effects needed to remove everything a dead copy left behind. */
export type ReapPorts = {
  readJob: (token: string) => string | undefined;
  removeJob: (token: string) => void;
  stop: (job: Job) => Promise<void>;
  removeFrames: (token: string) => Promise<void>;
};

const asPlainObject = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;

/**
 * Parses an untrusted shared claims value into a validated pane-to-token map.
 *
 * @param {unknown} raw - Raw value read from shared host state.
 * @returns {Record<string, string>} Sanitized map containing only non-empty pane IDs and owner tokens.
 */
export function parseClaims(raw: unknown): Record<string, string> {
  const record = asPlainObject(raw);
  if (record === undefined) return {};
  const result: Record<string, string> = {};
  for (const [paneId, owner] of Object.entries(record)) {
    if (paneId !== "" && typeof owner === "string" && owner !== "") result[paneId] = owner;
  }
  return result;
}

/**
 * Checks whether two pane-to-token claim maps have identical entries.
 *
 * @param {Record<string, string>} left - First claim map.
 * @param {Record<string, string>} right - Second claim map.
 * @returns {boolean} True when both maps hold the exact same pane IDs and tokens.
 */
export function claimsEqual(left: Record<string, string>, right: Record<string, string>): boolean {
  const leftKeys = Object.keys(left);
  if (leftKeys.length !== Object.keys(right).length) return false;
  return leftKeys.every((key) => Object.hasOwn(right, key) && right[key] === left[key]);
}

function pruneClaims(claims: Record<string, string>, openSet: ReadonlySet<string>): Record<string, string> {
  const live: Record<string, string> = {};
  for (const [paneId, owner] of Object.entries(claims)) {
    if (paneId !== "" && openSet.has(paneId) && owner !== "") live[paneId] = owner;
  }
  return live;
}

function withoutToken(claims: Record<string, string>, token: string): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [paneId, owner] of Object.entries(claims)) {
    if (owner !== token) next[paneId] = owner;
  }
  return next;
}

function closedOwners(claims: Record<string, string>, pruned: Record<string, string>, token: string): string[] {
  const kept = new Set(Object.keys(pruned));
  return Object.entries(claims)
    .filter(([paneId, owner]) => !kept.has(paneId) && owner !== token)
    .map(([, owner]) => owner);
}

/**
 * A copy renders in exactly one pane, so while it still owns its current pane, a focus reading that names a different
 * pane held by another token is wrong by construction and must not take that live copy's pane.
 */
function contradictsOwnPane(proof: string, pruned: Record<string, string>, token: string, current: string | undefined): boolean {
  if (current === undefined || proof === current || pruned[current] !== token) return false;
  const holder = pruned[proof];
  return holder !== undefined && holder !== token;
}

function provenPane(input: ClaimInput, displaced: boolean, pruned: Record<string, string>): string | undefined {
  const { open, current, proof, token } = input;
  if (proof !== undefined && open.includes(proof)) return contradictsOwnPane(proof, pruned, token, current) ? undefined : proof;
  if (current === undefined && !displaced && open.length === 1) return open[0];
  return undefined;
}

function lostPane(pruned: Record<string, string>, token: string, current: string | undefined): boolean {
  if (current === undefined) return false;
  const owner = pruned[current];
  return owner !== undefined && owner !== token;
}

/**
 * Resolves the pane a copy proves from the host's focus.
 *
 * Reads the pane the host reports as focused only when this copy's own input or viewport gained focus since the
 * last read (`pending`), and only when it names an open browser pane.
 *
 * @param {boolean} pending - True when this copy's own focus is waiting to be proven.
 * @param {FocusReading} focus - What the host reports as focused now.
 * @param {readonly string[]} open - Open browser pane IDs.
 * @returns {string | undefined} The focused open browser pane, or undefined when there is no proof.
 */
export function focusProof(pending: boolean, focus: FocusReading, open: readonly string[]): string | undefined {
  const pane = focus?.pane;
  return pending && typeof pane === "string" && open.includes(pane) ? pane : undefined;
}

/**
 * Prunes closed panes from the claims map and resolves the pane this copy renders in, from proof only.
 *
 * A proof (or the only open pane) wins over any other claim on that pane; the displaced token and every token
 * whose pane closed come back in `evicted`. Without proof a copy keeps a pane it still owns and never guesses;
 * a copy that lost its pane to another token never takes the only open pane back without proof, and a copy that
 * still owns its pane ignores a proof naming another token's pane.
 *
 * @param {ClaimInput} input - Open pane IDs, existing claims, copy token, current pane, proven pane and displaced flag.
 * @returns {ClaimResult} Proven pane ID (or undefined), updated claims, evicted tokens and the displaced flag.
 */
export function claimPane(input: ClaimInput): ClaimResult {
  const { open, claims, token, current } = input;
  const pruned = pruneClaims(claims, new Set(open));
  const evicted = new Set(closedOwners(claims, pruned, token));
  const displaced = input.displaced === true || lostPane(pruned, token, current);
  if (token === "") return { paneId: undefined, claims: pruned, evicted: [...evicted], displaced };
  const target = provenPane(input, displaced, pruned);
  if (target === undefined) {
    const owned = current !== undefined && pruned[current] === token;
    return { paneId: owned ? current : undefined, claims: pruned, evicted: [...evicted], displaced };
  }
  const taken = pruned[target];
  if (taken !== undefined && taken !== token) evicted.add(taken);
  return { paneId: target, claims: { ...withoutToken(pruned, token), [target]: token }, evicted: [...evicted], displaced: false };
}

/**
 * Removes every claim owned by the given copy token, leaving other panes untouched.
 *
 * @param {Record<string, string>} claims - Current pane-to-token claims map.
 * @param {string} token - Token of the closing copy.
 * @returns {Record<string, string>} Updated claims map without entries owned by `token`.
 */
export function releaseClaim(claims: Record<string, string>, token: string): Record<string, string> {
  return withoutToken(claims, token);
}

/**
 * Derives the `localStorage` key of one copy's job record.
 *
 * @param {string} token - Unique copy token.
 * @returns {string} Storage key owned by that copy alone.
 */
export function jobKeyFor(token: string): string {
  return `browser.job:${token}`;
}

/**
 * Stops a dead copy's browser job and removes its job record and frames; a failing stop never blocks the removal.
 *
 * @param {string} token - Token of the dead copy.
 * @param {ReapPorts} ports - Storage, process and frame effects.
 * @returns {Promise<void>} Resolves once the copy's leftovers are gone.
 */
export async function reapToken(token: string, ports: ReapPorts): Promise<void> {
  const stored = ports.readJob(token);
  const job = stored === undefined ? undefined : parseJob(stored);
  if (job !== undefined) await ports.stop(job).catch(() => undefined);
  ports.removeJob(token);
  await ports.removeFrames(token).catch(() => undefined);
}

/**
 * The frame files one copy wrote.
 *
 * @param {readonly string[]} entries - File names in the frames folder.
 * @param {string} token - Copy token.
 * @returns {string[]} Names of the form `<token>-f<n>.jpg`; a name with another prefix, a longer token, a missing number or a trailing suffix is not the copy's.
 */
export function framesOf(entries: readonly string[], token: string): string[] {
  return entries.filter((entry) => {
    const match = FRAME_NAME.exec(entry);
    return match !== null && match[1] === token;
  });
}

function frameTokens(entries: readonly string[]): string[] {
  const tokens = new Set<string>();
  for (const entry of entries) {
    const match = FRAME_NAME.exec(entry);
    if (match?.[1] !== undefined) tokens.add(match[1]);
  }
  return [...tokens];
}

/**
 * Extracts the copy token from a job record key.
 *
 * @param {string} key - A storage key.
 * @returns {string | undefined} The token when the key is a job record key.
 */
export function tokenOfJobKey(key: string): string | undefined {
  return key.startsWith(JOB_KEY_PREFIX) && key.length > JOB_KEY_PREFIX.length ? key.slice(JOB_KEY_PREFIX.length) : undefined;
}

async function sweepToken(token: string, ports: LeftoverPorts): Promise<void> {
  try {
    if (await ports.alive(token)) return;
    ports.removeJob(token);
    await ports.removeFrames(token);
  } catch {
    // A token whose state cannot be read or removed is left for the next sweep.
  }
}

/**
 * Removes the frames and job record of every copy, other than this one, whose browser is gone.
 *
 * @param {string} own - Token of the calling copy, never touched.
 * @param {LeftoverPorts} ports - Listing, liveness and removal effects.
 * @returns {Promise<void>} Resolves once every dead token was handled; a failure on one token leaves it and continues.
 */
export async function sweepLeftovers(own: string, ports: LeftoverPorts): Promise<void> {
  const entries = await ports.listFrames().catch(() => []);
  const recorded = (() => {
    try {
      return ports.jobTokens();
    } catch {
      return [];
    }
  })();
  const tokens = new Set([...frameTokens(entries), ...recorded]);
  tokens.delete(own);
  for (const token of tokens) await sweepToken(token, ports);
}
