// The pane part's `update`, and the decisions it and the adapter share: which panes the chat toggle's pairs name for a
// copy and for others, which pane a copy holds after a look, how long a proof that the focused pane is its own lasts, when
// the keyboard is asked for, when the focus is away from a pane and when the shared claims have to change. The claim's
// answer says whether the copy holds the pane: held, it asks a keyboard that waits; not held, it lets the pane go.
//
// A proof is spent only by a claim answered as held, or by its expiry; a likely one also by claims that give the copy the
// focused pane already, since no claim is asked for that. A look that takes a pane on a proof binds the proof to it, so
// that it counts for no other pane while the answer is awaited, a focus move included. A refusal unbinds it and keeps it,
// so that it counts for the pane focused next. A "focus" command's proof takes its pane over and is never refused, so a
// refusal that finds it bound answers an earlier claim and leaves it bound.
//
// A look or an answer that changes nothing gives back the same model, so nothing is drawn for it. Pure: it imports no
// Herdr and no kit.
import type { ChatPanePair } from "@herdr-ade/kernel";
import type {
  HostFocus,
  NamedPanes,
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
 * Which listed chat panes the chat toggle's pairs name for a copy, and which for others.
 *
 * @param {readonly ChatPanePair[]} pairs - The [chat pane, terminal] pairs the toggle shares.
 * @param {readonly string[]} chatPanes - The panes of the chat view listed now.
 * @param {string | undefined} terminal - The terminal the copy's pane is for; undefined for a copy that no pair can name.
 * @returns {NamedPanes} The one pane named for that terminal, if only one is, and the panes named for another.
 */
export function namedPanes(
  pairs: readonly ChatPanePair[],
  chatPanes: readonly string[],
  terminal: string | undefined,
): NamedPanes {
  const namedWhere = (matches: (named: string) => boolean): string[] =>
    chatPanes.filter((pane) => pairs.some(([chatPane, named]) => chatPane === pane && matches(named)));
  const mine = namedWhere((named) => named === terminal);
  return {
    named: mine.length === 1 ? mine[0] : undefined,
    namedForOthers: namedWhere((named) => named !== terminal),
  };
}

/**
 * The pane the copy holds after this look. A pane named for another terminal is never it. With a pane named for the copy,
 * that one or none: it holds it while no other copy claims it, or when a sure proof finds it focused. With none named: the
 * focused chat pane on a sure proof; else the one held while it is listed and no other copy claims it; else, on a likely
 * proof, the focused chat pane no other copy claims.
 *
 * @param {OwnPaneInput} input - What the copy knows at this look.
 * @returns {string | undefined} The pane id, or undefined while the copy does not know its pane.
 */
export function ownPaneAfter(input: OwnPaneInput): string | undefined {
  const focused = focusedChatPane(input);
  const sure = input.proof === "sure" ? focused : undefined;
  const { named, own } = input;
  if (named !== undefined) return sure === named || isFree(input, named) ? named : undefined;
  if (sure !== undefined) return sure;
  if (isFree(input, own)) return own;
  return input.proof === "likely" && isFree(input, focused) ? focused : undefined;
}

/** The focused pane when it is a listed chat pane not named for another terminal. */
function focusedChatPane({ focusedPane, chatPanes, namedForOthers }: OwnPaneInput): string | undefined {
  const pane = focusedPane ?? undefined;
  return pane !== undefined && chatPanes.includes(pane) && !namedForOthers.includes(pane) ? pane : undefined;
}

/** Whether the copy may hold the pane with no sure proof: listed, not named for another terminal and claimed by no other copy. */
function isFree(input: OwnPaneInput, pane: string | undefined): boolean {
  if (pane === undefined || !input.chatPanes.includes(pane) || input.namedForOthers.includes(pane)) return false;
  return !isAnothers(input.claims[pane], input.token);
}

/** What a token holds before its first dot: the load of the mod its copy was made in. */
const loadOf = (token: string): string => token.slice(0, Math.max(0, token.indexOf(".")));

/**
 * Whether a claim keeps a copy from a pane. A mods reload makes every copy again and may end the earlier ones where they
 * wait, with no closing, and the claims outlive the app: one made in another load of the mod keeps no copy from its pane.
 *
 * @param {string | undefined} holder - The token that claims the pane; undefined while none does.
 * @param {string} token - The copy's token.
 * @returns {boolean} True for the claim of another copy of the same load.
 */
export function isAnothers(holder: string | undefined, token: string): boolean {
  return holder !== undefined && holder !== token && loadOf(holder) === loadOf(token);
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

/**
 * Whether the host's focus is away from a pane: on another pane, or on a terminal in no pane. A focused pane decides by its
 * id alone, since a terminal pane has a terminal too. With neither a pane nor a terminal the focus is nowhere, which is not
 * away.
 *
 * @param {string} own - The pane asked about.
 * @param {HostFocus | null | undefined} focus - The host's focus; null or undefined while the host names none.
 * @returns {boolean} True when the focus is somewhere other than that pane.
 */
export function focusIsAway(own: string, focus: HostFocus | null | undefined): boolean {
  if (typeof focus?.pane === "string") return focus.pane !== own;
  return typeof focus?.terminal === "string";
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
 * give yet, the ask waits, as long as the focus stays there, for the claims or for the claim's answer. Coming to hold the
 * pane named for the copy while it has the focus counts as an arrival there, however long the focus has been on it, except
 * on a sure proof, whose "focus" command asked for the keyboard already.
 */
function keyboardAt(
  model: OwnPaneModel,
  { own, proof }: { readonly own: string | undefined; readonly proof: PaneProof },
  { token, claims, named, focused, before }: PaneLook,
): { readonly asks: readonly OwnPaneAsk[]; readonly arrived: string | undefined } {
  const nothing = { asks: [], arrived: undefined };
  if (own === undefined || own !== focused) return nothing;
  const cameToNamed = own === named && model.own !== own && proof !== "sure";
  if (!cameToNamed && !focusArrived(own, before, focused) && model.arrived !== own) return nothing;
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
  const { token, claims, chatPanes, named, namedForOthers, focused } = look;
  const proof = counted(held.proof, look);
  const read = { token, claims, chatPanes, named, namedForOthers, focusedPane: focused, proof };
  const own = ownPaneAfter({ own: held.own, ...read });
  const { asks, arrived } = keyboardAt(held, { own, proof }, look);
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
