// Which pane a copy of the chat view is, as data. Herdr tells a mod copy neither its pane nor when its pane takes the
// focus, and sends a focusable pane "focus" only for pane.go, so a copy learns its pane from the focus: the pane focused
// when a "focus" command arrives is surely its own; the one focused right after a click in it, or at its first draw,
// likely is. Each copy claims its pane in a value every copy reads, so a likely guess never takes a pane another copy
// holds, and a sure one takes it over. The panes the chat toggle opened are also named with their terminals: a copy never
// holds one named for another terminal, and one with a pane named for its own holds that pane or none, whatever a proof
// says of the focused one. It takes it with no proof, which asks for the keyboard while that pane has the focus. A claim is
// written after the look that asks for it, so what a copy does on winning a pane waits for the claim's answer. Pure: it
// imports no Herdr and no kit.

/** The pane each copy of the chat view holds, by pane id: a token that copy made for itself. */
export type PaneClaims = Readonly<Record<string, string>>;

/** How sure a copy is that the focused pane is its own: a "focus" command proves it; a click or a first draw likely does. */
export type PaneProof = "none" | "likely" | "sure";

/** What the chat toggle's [chat pane, terminal] pairs say of the panes of the chat view listed, to one copy. */
export type NamedPanes = {
  /** The one listed pane named for the copy's terminal; undefined while none is, or more than one is. */
  readonly named: string | undefined;
  /** The listed panes named for another terminal: every named one for a copy that has no terminal of its own. */
  readonly namedForOthers: readonly string[];
};

/**
 * What `ownPaneAfter` decides from: the pane held, the token, the claims, the chat panes listed, the ones among them the
 * pairs name, and the focused pane.
 */
export type OwnPaneInput = NamedPanes & {
  own: string | undefined;
  token: string;
  claims: PaneClaims;
  chatPanes: readonly string[];
  focusedPane: string | null | undefined;
  proof: PaneProof;
};

/**
 * The host's focus, as far as leaving a pane goes. A terminal pane has both; a terminal block of the layout and a terminal
 * in a window have a terminal and no pane.
 */
export type HostFocus = {
  readonly pane: string | null | undefined;
  readonly terminal: string | null | undefined;
};

/** What a tick's look reads of the host and of what the copy keeps beside it. */
export type PaneLook = NamedPanes & {
  /** This copy's token in the claims. */
  readonly token: string;
  /** The pane focused now; undefined while none is. */
  readonly focused: string | undefined;
  /** The pane focused at the look before. */
  readonly before: string | undefined;
  /** The terminal that has the focus now in no pane; undefined while none does. */
  readonly terminalInNoPane: string | undefined;
  /** When the chat was clicked or first laid out since the look before; undefined when it was not. */
  readonly likelyAt: number | undefined;
  /** The panes of the chat view listed now. */
  readonly chatPanes: readonly string[];
  /** The claims every copy shares, as read now. */
  readonly claims: PaneClaims;
  /** Whether the pane the copy claims is on screen; a copy that claims none counts as on screen. */
  readonly onScreen: boolean;
  readonly now: number;
};

/** The pane's state. Never changed in place: the update answers the model that follows. */
export type OwnPaneModel = {
  /** The pane the copy holds; undefined while it does not know its pane. */
  readonly own: string | undefined;
  /**
   * The last proof that the focused pane is the copy's, and when it stops counting; undefined once spent. A look that
   * takes a pane on it names the pane, the only one it counts for while named; a refused claim takes a click's or first
   * draw's name off.
   */
  readonly proof:
    | { readonly kind: Exclude<PaneProof, "none">; readonly until: number; readonly pane?: string }
    | undefined;
  /**
   * The pane the focus arrived at, or that the copy came to hold as the one named for it while it had the focus, while the
   * claims read did not give it to the copy; the keyboard is asked for once the claim is answered as held. Undefined while
   * no ask waits.
   */
  readonly arrived: string | undefined;
};

export const initialOwnPane: OwnPaneModel = { own: undefined, proof: undefined, arrived: undefined };

/** What reaches the part: a tick's look, a "focus" command and what became of a claim. */
export type OwnPaneMsg =
  | { readonly type: "look"; readonly look: PaneLook }
  /** A "focus" command arrived at this time. */
  | { readonly type: "focusCommanded"; readonly at: number }
  /** A claim command ended without the shared value being read or written. */
  | { readonly type: "claimed"; readonly ok: false }
  /** A claim command ended: the pane it was for, if any, and whether the copy holds it in the claims after the write. */
  | { readonly type: "claimed"; readonly ok: true; readonly pane: string | undefined; readonly held: boolean };

/** What the host is to do after a message, once the draw it asks for is done: write a claim. */
export type OwnPaneCommand =
  /**
   * This copy's change to the shared claims: the pane it holds now, or none, and the claimed panes that are no longer
   * listed. With `takes`, the pane is taken from a copy that claims it when the claim is written; without, that copy keeps
   * it.
   */
  | {
      readonly type: "pane.claim";
      readonly token: string;
      readonly own: string | undefined;
      readonly closed: readonly string[];
      readonly takes: boolean;
    };

/**
 * What the part asks for after a message: what the host is to do, and the keyboard for the chat, which the root program
 * takes itself, in the same step.
 */
export type OwnPaneAsk = OwnPaneCommand | { readonly type: "pane.needsKeyboard" };

export type OwnPaneStep = readonly [OwnPaneModel, readonly OwnPaneAsk[]];
