// What the pane removes of the copies that are gone: it stops their browsers and removes their job records, stamps and frames,
// both for the copies it displaced and, by a sweep, for every copy whose browser is gone.
import type { Exec } from "@herdr-ade/kernel";
import { reapToken, sweepLeftovers } from "#pane/claims.ts";
import type { LeftoverPorts, ReapPorts } from "#pane/claims.ts";
import { parseJob, stopBrowser } from "#kernel/process.ts";
import { listFrames, removeFramesOf } from "./frames.ts";
import type { SharedState } from "./shared-state.ts";

/** What removing the leftovers works through: the copies' shared state, the machine and the frames folder. */
export type LeftoverDeps = {
  readonly shared: SharedState;
  readonly exec: Exec;
  /** The frames folder, read when it is used. */
  readonly folder: () => string;
};

/** How long a check that a browser's profile folder still exists may take, in milliseconds. */
const PROFILE_CHECK_TIMEOUT_MS = 10_000;

function reapPorts(deps: LeftoverDeps): ReapPorts {
  return {
    readJob: (token) => deps.shared.jobs()[token],
    removeJob: (token) => deps.shared.storeJob(token, undefined),
    removeStamp: (token) => deps.shared.removeStamp(token),
    stop: (job) => stopBrowser(deps.exec, job),
    removeFrames: (token) => removeFramesOf(deps.folder(), token),
  };
}

/** Whether the profile folder of a copy's browser exists; it throws when the machine cannot tell. */
function hasLiveProfile(deps: LeftoverDeps): (token: string) => Promise<boolean> {
  return async (token) => {
    const stored = deps.shared.jobs()[token];
    const job = stored === undefined ? undefined : parseJob(stored);
    if (job === undefined) return false;
    const result = await deps.exec("test", ["-d", job.profile], { timeout: PROFILE_CHECK_TIMEOUT_MS });
    if (result.code === 0) return true;
    if (result.code === 1) return false;
    throw new Error(`cannot tell whether ${job.profile} exists (exit ${result.code})`);
  };
}

function leftoverPorts(deps: LeftoverDeps): LeftoverPorts {
  return {
    listFrames: () => listFrames(deps.folder()),
    jobTokens: () => Object.keys(deps.shared.jobs()),
    stampTokens: () => Object.keys(deps.shared.stamps()),
    claimedTokens: () => Object.values(deps.shared.claims()),
    alive: hasLiveProfile(deps),
    removeJob: (token) => deps.shared.storeJob(token, undefined),
    removeStamp: (token) => deps.shared.removeStamp(token),
    removeFrames: (token) => removeFramesOf(deps.folder(), token),
  };
}

/**
 * Reaps copies that are gone: each one's browser is stopped, its job record, stamp and frames removed; a failing stop never
 * blocks the removal.
 *
 * @param {readonly string[]} tokens - The copies to reap.
 * @param {LeftoverDeps} deps - The shared state, the machine and the frames folder.
 * @returns {Promise<void>} Settles once every copy was reaped.
 */
export async function reapCopies(tokens: readonly string[], deps: LeftoverDeps): Promise<void> {
  await Promise.all(tokens.map((token) => reapToken(token, reapPorts(deps))));
}

/**
 * Removes what copies whose browser is gone left behind, except this copy's own and any copy that holds a pane claim.
 *
 * @param {string} own - This copy's token.
 * @param {LeftoverDeps} deps - The shared state, the machine and the frames folder.
 * @returns {Promise<void>} Settles once every dead copy was handled.
 */
export function sweepDeadCopies(own: string, deps: LeftoverDeps): Promise<void> {
  return sweepLeftovers(own, leftoverPorts(deps));
}
