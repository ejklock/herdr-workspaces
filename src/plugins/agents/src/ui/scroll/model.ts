// How the chat's main scroll area is followed: whether it stays at the newest row, whether the button back to it shows,
// where the next draw is to take it, which turn the person was at when earlier turns were asked for, and which turns have
// arrived and still have to make their entrance. Pure: it imports no Herdr and no kit.

/** The part of a scroll area on screen: how far it scrolled and how tall that part is, in the pixels a script writes. */
export type AreaSample = { readonly offset: number; readonly viewport: number };

/**
 * What one look at the main scroll area reads: where it is, how tall its whole content is, where the look before found it
 * (undefined for the first look at a conversation) and whether the area is the one drawn.
 */
export type AreaLook = AreaSample & {
  readonly content: number;
  readonly before: AreaSample | undefined;
  readonly tracked: boolean;
};

/** What a tick of the scroll's watch reads of the host. */
export type ScrollLook = { readonly area: AreaLook };

/** The turns seen, and the session's epoch they were seen in. */
export type SeenTurns = { readonly epoch: number | undefined; readonly seen: ReadonlySet<string> };

/**
 * A scroll the draw makes, so that the layout of that draw moves the area: to its newest row, or to the child at an
 * index. Each one asked has the next `seq`, by which it is made once.
 */
export type ScrollIntent = { readonly target: "newest" | number; readonly seq: number };

/** The scroll's state. Never changed in place: the update answers the model that follows. */
export type ScrollModel = {
  /** Whether the area follows the newest row. */
  readonly pinned: boolean;
  /** Whether the button back to the newest row shows. */
  readonly jump: boolean;
  /** The last scroll asked of a draw; undefined before the first. */
  readonly scrollTo: ScrollIntent | undefined;
  /** The session's epoch the area last kept its place for. */
  readonly epoch: number | undefined;
  /** How many turns there were when earlier turns were asked for, so the turn the person was at can be shown again. */
  readonly anchor: number | undefined;
  readonly arrivals: SeenTurns;
  /** The turns that arrived and are drawn at their start until their entrance. */
  readonly entering: ReadonlySet<string>;
  /** Whether the wait before that entrance was asked and has not ended. */
  readonly entranceWaiting: boolean;
};

export const initialScroll: ScrollModel = {
  pinned: true,
  jump: false,
  scrollTo: undefined,
  epoch: undefined,
  anchor: undefined,
  arrivals: { epoch: undefined, seen: new Set() },
  entering: new Set(),
  entranceWaiting: false,
};

/** What moves the state: a tick's look, a press of the button back, and what a command answers. */
export type ScrollMsg =
  | { readonly type: "look"; readonly look: ScrollLook }
  /** A press of the button back to the newest row. */
  | { readonly type: "latest" }
  /** Earlier turns were asked for while there were this many. */
  | { readonly type: "earlierAsked"; readonly anchor: number }
  /** The wait before the entrance of the turns that arrived ended. */
  | { readonly type: "entranceStarted" };

/** What the host is to do after a message, once the draw it asks for is done. */
export type ScrollCommand =
  /** Takes the area to its newest row, which grew under it. */
  | { readonly type: "scroll.toNewest" }
  /** Asks the session for earlier turns; `anchor` is how many there are now. */
  | { readonly type: "scroll.loadEarlier"; readonly anchor: number }
  /** Waits before the turns that arrived make their entrance. */
  | { readonly type: "scroll.enter" };

/** The model after a message, and the commands it asks for, in order. */
export type ScrollStep = readonly [ScrollModel, readonly ScrollCommand[]];
