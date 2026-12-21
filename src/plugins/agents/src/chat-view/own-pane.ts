// Which pane a copy of the chat view is. Herdr tells a mod copy neither its pane nor when its pane takes the focus, and
// sends a focusable pane "focus" only for pane.go, so a copy learns its pane from the focus: the pane focused when a
// "focus" command arrives is surely its own; the one focused right after a click in it, or at its first draw, likely is.
// Each copy claims its pane in a value every copy reads, so a likely guess never takes a pane another copy holds, and a
// sure one takes it over. Pure: the view reads focused(), panes() and the shared claims, and writes the claims back.

/** The pane each copy of the chat view holds, by pane id: a token that copy made for itself. */
export type PaneClaims = Readonly<Record<string, string>>;

/** How sure a copy is that the focused pane is its own: a "focus" command proves it; a click or a first draw likely does. */
export type PaneProof = "none" | "likely" | "sure";

/** What the copy knows on a tick: the pane it holds, its token, the claims, the chat panes listed and the focused pane. */
export type OwnPaneInput = {
  own: string | undefined;
  token: string;
  claims: PaneClaims;
  chatPanes: readonly string[];
  focusedPane: string | null | undefined;
  proof: PaneProof;
};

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
 * The pane the copy holds after this tick: the one it held while it is listed and no other copy claims it; the focused chat
 * pane on a sure proof; on a likely one, the focused chat pane when the copy holds none and no other copy claims it.
 *
 * @param {OwnPaneInput} input - What the copy knows on this tick.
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
 * The claims with this copy's pane: its earlier claim and the claims of panes no longer listed dropped.
 *
 * @param {PaneClaims} claims - The claims read.
 * @param {string} token - This copy's token.
 * @param {string | undefined} own - The pane this copy holds; undefined drops its claim.
 * @param {readonly string[]} chatPanes - The chat panes listed now.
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
 * @param {string | null | undefined} before - The pane focused on the tick before.
 * @param {string | null | undefined} now - The pane focused now.
 * @returns {boolean} True on the tick the focus moves to the copy's pane.
 */
export function focusArrived(
  own: string | undefined,
  before: string | null | undefined,
  now: string | null | undefined,
): boolean {
  return own !== undefined && now === own && before !== own;
}
