// Which pane the copy renders in, whether it is on screen, and when it stamps itself, as pure steps over the model. The rules
// of the claim itself are `#pane/claims.ts`; this file only reads Herdr's snapshot through them.
import { claimPane, claimsEqual, focusProof, stampDue } from "#pane/claims.ts";
import type { BrowserCommand, BrowserModel, Claim, HostSnapshot } from "./model.ts";

/** A model and the commands a step asked for. */
export type Step = readonly [BrowserModel, readonly BrowserCommand[]];

/**
 * Whether a pane is on screen: its window is shown and its tab is the active tab of the active space. A pane whose tab Herdr
 * does not list counts as shown, and so does a copy with no pane, which follows the window alone.
 *
 * @param {HostSnapshot} host - What Herdr reports.
 * @param {string | undefined} paneId - The pane the copy holds, if any.
 * @returns {boolean} True when the pane is on screen.
 */
export function paneShown(host: HostSnapshot, paneId: string | undefined): boolean {
  if (!host.windowVisible) return false;
  if (paneId === undefined) return true;
  const tab = host.tabOfPane[paneId];
  return tab === undefined ? true : (host.tabShown[tab] ?? true);
}

/** Whether the claim is to be settled at the next reading: the copy has no pane, or its own focus waits to be proven. */
export function claimIsOpen(claim: Claim): boolean {
  return claim.paneId === undefined || claim.pendingProof;
}

/**
 * The claims with the copy's own entry in them: a reading taken before the copy's claim was written does not show it yet.
 * An entry the copy does not own, or one for a pane that has closed, is never overridden.
 */
function withOwnClaim(
  claims: Readonly<Record<string, string>>,
  token: string,
  paneId: string | undefined,
): Record<string, string> {
  return paneId !== undefined && claims[paneId] === undefined ? { ...claims, [paneId]: token } : { ...claims };
}

/** The pane Herdr supplies, or else the focused open pane when the copy's own focus waits to be proven. */
function proofOf(claim: Claim, host: HostSnapshot): string | undefined {
  if (host.suppliedPane !== undefined) return host.suppliedPane;
  return claim.pendingProof ? focusProof(true, { pane: host.focusedPane ?? null }, host.openPanes) : undefined;
}

const sameClaim = (left: Claim, right: Claim): boolean =>
  left.paneId === right.paneId &&
  left.displaced === right.displaced &&
  left.pendingProof === right.pendingProof &&
  left.lastStampAt === right.lastStampAt;

/**
 * Stamps the copy when its stamp is due: only a copy that holds a pane is stamped, once right after it takes the pane and
 * then once each period.
 *
 * @param {Claim} claim - The copy's claim.
 * @param {string} token - The copy's token.
 * @param {number} now - Epoch milliseconds.
 * @returns {readonly [Claim, readonly BrowserCommand[]]} The claim, with the stamp's time when one is due, and the write.
 */
export function stampedClaim(claim: Claim, token: string, now: number): readonly [Claim, readonly BrowserCommand[]] {
  if (!stampDue({ holdsPane: claim.paneId !== undefined, now, lastStampAt: claim.lastStampAt })) return [claim, []];
  return [{ ...claim, lastStampAt: now }, [{ type: "writeStamp", token, now }]];
}

/**
 * Settles which pane the copy holds from what Herdr reports: it keeps a pane it still owns, takes one it can prove, writes
 * the claims when they change, stamps itself when it holds a pane and asks for the copies it displaced to be reaped. The
 * proof of the focus is used up.
 *
 * @param {BrowserModel} model - The pane's model.
 * @param {HostSnapshot} host - What Herdr reports now.
 * @param {number} now - Epoch milliseconds.
 * @returns {Step} The model, the same object when the claim did not change, and the commands.
 */
export function syncClaim(model: BrowserModel, host: HostSnapshot, now: number): Step {
  const { claim, token } = model;
  const next = claimPane({
    open: host.openPanes,
    claims: withOwnClaim(host.claims, token, claim.paneId),
    token,
    current: claim.paneId,
    proof: proofOf(claim, host),
    displaced: claim.displaced,
    stamps: host.stamps,
    now,
  });
  const taken: Claim = {
    paneId: next.paneId,
    displaced: next.displaced,
    pendingProof: false,
    lastStampAt: next.paneId === undefined ? undefined : claim.lastStampAt,
  };
  const [stamped, stampCommands] = stampedClaim(taken, token, now);
  const commands: BrowserCommand[] = [];
  if (!claimsEqual({ ...host.claims }, next.claims)) commands.push({ type: "writeClaims", claims: next.claims });
  commands.push(...stampCommands);
  if (next.evicted.length > 0) commands.push({ type: "reapCopies", tokens: next.evicted });
  return [sameClaim(claim, stamped) ? model : { ...model, claim: stamped }, commands];
}
