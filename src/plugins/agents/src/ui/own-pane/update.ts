// The pane part's `update`, and the decisions it and the claim's adapter share: which pane a copy holds after a look, how
// long a proof that the focused pane is its own lasts, when the keyboard is asked for and when the shared claims have to
// change. The claim's answer says whether the copy holds the pane: held, it asks a keyboard that waits; not held, it lets
// the pane go.
//
// A proof is spent only by a claim answered as held, or by its expiry; a likely one also by claims that give the copy the
// focused pane already, since no claim is asked for that. A look that takes a pane on a proof binds the proof to it, so
// that it counts for no other pane while the answer is awaited, a focus move included. A refusal unbinds it and keeps it,
// so that it counts for the pane focused next. A "focus" command's proof takes its pane over and is never refused, so a
// refusal that finds it bound answers an earlier claim and leaves it bound.
//
// A look or an answer that changes nothing gives back the same model, so nothing is drawn for it. Pure: it imports no
// Herdr and no kit.
import type {
  OwnPaneAsk,
  OwnPaneCommand,
  OwnPaneInput,
  OwnPaneModel,
  OwnPaneMsg,
  OwnPaneStep,
  PaneClaims,
  PaneLook,
  PaneProof,
} from "#ui/own-pane/model.ts";

/** How long a "focus" command, a click or a first draw counts as proof that the focused pane is this copy's. */
const PROOF_MS = 1500;

/**
 * The claims read from the shared value: only pane ids mapped to tokens; anything else reads as none.
 *
 * @param {unknown} value - The shared value as Herdr gives it.
 * @returns {PaneClaims} The claims.
 */
export function claimsOf(value: unknown): PaneClaims {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
  );
}

/**
 * The pane the copy holds after this look: the one it held while it is listed and no other copy claims it; the focused chat
 * pane on a sure proof; on a likely one, the focused chat pane when the copy holds none and no other copy claims it.
 *
 * @param {OwnPaneInput} input - What the copy knows at this look.
 * @returns {string | undefined} The pane id, or undefined while the copy does not know its pane.
 */
export function ownPaneAfter(input: OwnPaneInput): string | undefined {
  const own =
    input.own !== undefined && input.chatPanes.includes(input.own) && !claimedByOther(input, input.own)
      ? input.own
      : undefined;
  const focusedPane = input.focusedPane ?? undefined;
  return focusedPane !== undefined && input.chatPanes.includes(focusedPane) && provedOwn(input, own, focusedPane)
    ? focusedPane
    : own;
}

/** Whether another copy claims the pane. */
function claimedByOther(input: OwnPaneInput, pane: string): boolean {
  const holder = input.claims[pane];
  return holder !== undefined && holder !== input.token;
}

/** Whether the proof makes the focused chat pane this copy's: a sure one always; a likely one only for a copy holding none, on a pane no other copy claims. */
function provedOwn(input: OwnPaneInput, own: string | undefined, focusedPane: string): boolean {
  if (input.proof === "sure") return true;
  return input.proof === "likely" && own === undefined && !claimedByOther(input, focusedPane);
}

/**
 * The claims with this copy's pane: its earlier claim and the claims of panes not among those listed dropped.
 *
 * @param {PaneClaims} claims - The claims read.
 * @param {string} token - This copy's token.
 * @param {string | undefined} own - The pane this copy holds; undefined drops its claim.
 * @param {readonly string[]} chatPanes - The panes whose claims stay: the chat panes listed, as far as the caller knows.
 * @returns {PaneClaims} The claims to share.
 */
export function claimsWith(
  claims: PaneClaims,
  token: string,
  own: string | undefined,
  chatPanes: readonly string[],
): PaneClaims {
  const kept: Record<string, string> = Object.fromEntries(
    Object.entries(claims).filter(([pane, holder]) => holder !== token && chatPanes.includes(pane)),
  );
  if (own !== undefined) kept[own] = token;
  return kept;
}

/**
 * Whether two claims say the same, so a copy writes the shared value only when it changes.
 *
 * @param {PaneClaims} a - One claims.
 * @param {PaneClaims} b - The other.
 * @returns {boolean} True when they hold the same panes for the same tokens.
 */
export function sameClaims(a: PaneClaims, b: PaneClaims): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((pane) => a[pane] === b[pane]);
}

/**
 * Whether the focus just arrived at the copy's pane, from another pane or from nowhere.
 *
 * @param {string | undefined} own - The pane the copy holds.
 * @param {string | null | undefined} before - The pane focused at the look before.
 * @param {string | null | undefined} now - The pane focused now.
 * @returns {boolean} True at the look the focus moves to the copy's pane.
 */
export function focusArrived(
  own: string | undefined,
  before: string | null | undefined,
  now: string | null | undefined,
): boolean {
  return own !== undefined && now === own && before !== own;
}

/** The state with a new proof, which a likely one is not while a sure one still counts. */
function proved(model: OwnPaneModel, kind: Exclude<PaneProof, "none">, at: number): OwnPaneModel {
  if (kind === "likely" && model.proof?.kind === "sure" && at < model.proof.until) return model;
  return { ...model, proof: { kind, until: at + PROOF_MS } };
}

/** How sure the proof makes the copy at this look: none once expired, or away from the pane it already proved. */
function counted(proof: OwnPaneModel["proof"], { focused, now }: PaneLook): PaneProof {
  if (proof === undefined || now >= proof.until) return "none";
  return proof.pane === undefined || proof.pane === focused ? proof.kind : "none";
}

/** The proof after a look that left the copy this pane: spent, bound to the focused pane, or left as it is, a bound one always. */
function proofLeft(proof: OwnPaneModel["proof"], own: string | undefined, look: PaneLook): OwnPaneModel["proof"] {
  if (proof === undefined || proof.pane !== undefined || own === undefined || own !== look.focused) return proof;
  if (proof.kind === "likely" && look.claims[own] === look.token) return undefined;
  return { ...proof, pane: own };
}

/** The state that follows with these fields: the same model when none differs. */
function moved(model: OwnPaneModel, next: OwnPaneModel): OwnPaneModel {
  return next.own === model.own && next.proof === model.proof && next.arrived === model.arrived ? model : next;
}

/**
 * The keyboard at a look: asked for when the focus arrived at a pane the claims read give the copy; at one they do not
 * give yet, the ask waits, as long as the focus stays there, for the claims or for the claim's answer.
 */
function keyboardAt(
  model: OwnPaneModel,
  own: string | undefined,
  { token, claims, focused, before }: PaneLook,
): { readonly asks: readonly OwnPaneAsk[]; readonly arrived: string | undefined } {
  const nothing = { asks: [], arrived: undefined };
  if (own === undefined || own !== focused) return nothing;
  if (!focusArrived(own, before, focused) && model.arrived !== own) return nothing;
  return claims[own] === token
    ? { asks: [{ type: "pane.needsKeyboard" }], arrived: undefined }
    : { asks: [], arrived: own };
}

/** The claim a look asks for: while the claims read do not say what the copy holds, and while a "focus" command's proof takes the focused pane. */
function claimAt(
  own: string | undefined,
  proof: PaneProof,
  { token, claims, chatPanes, focused }: PaneLook,
): readonly OwnPaneCommand[] {
  const takes = own !== undefined && own === focused && proof === "sure";
  if (!takes && sameClaims(claims, claimsWith(claims, token, own, chatPanes))) return [];
  const closed = Object.keys(claims).filter((pane) => !chatPanes.includes(pane));
  return [{ type: "pane.claim", token, own, closed, takes }];
}

/** A look: the click or first draw since the look before is counted, then the pane held, the keyboard and the claim are decided. */
function looked(model: OwnPaneModel, look: PaneLook): OwnPaneStep {
  const held = look.likelyAt === undefined ? model : proved(model, "likely", look.likelyAt);
  const { token, claims, chatPanes, focused } = look;
  const proof = counted(held.proof, look);
  const own = ownPaneAfter({ own: held.own, token, claims, chatPanes, focusedPane: focused, proof });
  const { asks, arrived } = keyboardAt(held, own, look);
  const next = { own, proof: proofLeft(held.proof, own, look), arrived };
  return [moved(model, next), [...asks, ...claimAt(own, proof, look)]];
}

/** The proof after a claim's answer for a pane, which changes only the one bound to that pane. */
function proofAfter(proof: OwnPaneModel["proof"], pane: string, held: boolean): OwnPaneModel["proof"] {
  if (proof?.pane !== pane) return proof;
  if (held) return undefined;
  return proof.kind === "sure" ? proof : { kind: proof.kind, until: proof.until };
}

/**
 * A claim's answer for a pane. Held, the copy holds that pane, also one a later look let go of while the claim waited to
 * be written, and the keyboard that waited for it is asked for. A pane that closed meanwhile is held until the next look,
 * which reads the panes listed and drops it and its claim. Not held, the pane is let go and nothing is asked.
 */
function answered(model: OwnPaneModel, pane: string, held: boolean): OwnPaneStep {
  const waited = model.arrived === pane;
  const lost = model.own === pane ? undefined : model.own;
  const next = {
    own: held ? (model.own ?? pane) : lost,
    proof: proofAfter(model.proof, pane, held),
    arrived: waited ? undefined : model.arrived,
  };
  return [moved(model, next), held && waited ? [{ type: "pane.needsKeyboard" }] : []];
}

/**
 * The state after a message, and what it asks for.
 *
 * @param {OwnPaneModel} model - The state now.
 * @param {OwnPaneMsg} msg - What happened.
 * @returns {OwnPaneStep} The state that follows and the commands in order; a message that changes nothing gives back the
 *   same model.
 */
export function updateOwnPane(model: OwnPaneModel, msg: OwnPaneMsg): OwnPaneStep {
  switch (msg.type) {
    case "look":
      return looked(model, msg.look);
    case "focusCommanded":
      return [proved(model, "sure", msg.at), [{ type: "pane.needsKeyboard" }]];
    case "claimed":
      return msg.ok && msg.pane !== undefined ? answered(model, msg.pane, msg.held) : [model, []];
  }
}
