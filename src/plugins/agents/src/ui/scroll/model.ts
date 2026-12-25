// How the chat's main scroll area is followed: whether it stays at the newest row, whether the button back to it shows,
// where the next draw is to take it, which turn the person was at when earlier turns were asked for, which turns have
// arrived and still have to make their entrance, and which rows of messages sent but not yet shown stand after the turns.
// Pure: it imports no Herdr and no kit (the pending message's type is type-only).
import type { PendingMessage } from "#chat-view/pending.ts";

/** The part of a scroll area on screen: how far it scrolled and how tall that part is, in the pixels a script writes. */
export type AreaSample = { readonly offset: number; readonly viewport: number };

/** Where an area stands: how far it scrolled, how tall its part on screen is and how tall its whole content is. */
export type AreaStanding = AreaSample & { readonly content: number };

/**
 * What one look at a scroll area, the main one or a sub-agent's, reads: where it is, how tall its whole content is, where
 * the look before found it (undefined for the first look at a conversation) and whether the area is the one drawn.
 */
export type AreaLook = AreaSample & {
  readonly content: number;
  readonly before: AreaStanding | undefined;
  readonly tracked: boolean;
};

/**
 * What a tick of the scroll's watch reads of the host: the main area and that of the sub-agent shown, the messages not yet
 * shown as the clock judges them now, whether the session is due to be asked about its terminal again, and whether the
 * look before already found that same due period.
 */
export type ScrollLook = {
  readonly area: AreaLook;
  readonly subAgentArea: AreaLook;
  readonly pending: readonly PendingMessage[];
  readonly recheckDue: boolean;
  readonly dueBefore: boolean;
  /** Whether the main area is to be drawn again, as other turns are now near the screen or came to rest. */
  readonly nearDue: boolean;
};

/** The turns seen, and the session's epoch they were seen in. */
export type SeenTurns = { readonly epoch: number | undefined; readonly seen: ReadonlySet<string> };

/**
 * A scroll the draw makes, so that the layout of that draw moves the area: to its newest row, or to the child at an
 * index. Each one asked has the next `seq`, by which it is made once.
 */
export type ScrollIntent = { readonly target: "newest" | number; readonly seq: number };

/** What an area that follows its newest row keeps of the scrolls it asked. */
export type FollowAsks = {
  /** The last scroll asked of a draw; undefined before the first. */
  readonly scrollTo: ScrollIntent | undefined;
  /** Where the area stood when a look last asked a draw to follow it; undefined before the first such look. */
  readonly followedAt: AreaStanding | undefined;
};

/** The scroll's state. Never changed in place: the update answers the model that follows. */
export type ScrollModel = FollowAsks & {
  /** Whether the area follows the newest row. */
  readonly pinned: boolean;
  /** Whether the button back to the newest row shows. */
  readonly jump: boolean;
  /** The session's epoch the area last kept its place for. */
  readonly epoch: number | undefined;
  /** How many turns there were when earlier turns were asked for, so the turn the person was at can be shown again. */
  readonly anchor: number | undefined;
  readonly arrivals: SeenTurns;
  /** The turns that arrived, and the rows of messages just sent (`sentRowKey`), drawn at their start until their entrance. */
  readonly entering: ReadonlySet<string>;
  /** Whether the wait before that entrance was asked and has not ended. */
  readonly entranceWaiting: boolean;
  /** The messages sent that the conversation does not show yet, drawn as rows after the turns, in the order sent. */
  readonly pending: readonly PendingMessage[];
};

/**
 * What the row of a message just sent is called among the rows that enter.
 *
 * @param {Pick<PendingMessage, "id">} message - The message the conversation does not show yet.
 * @returns {string} A name apart from every turn's id.
 */
export const sentRowKey = ({ id }: Pick<PendingMessage, "id">): string => `sent-row-${id}`;

export const initialScroll: ScrollModel = {
  pinned: true,
  jump: false,
  scrollTo: undefined,
  followedAt: undefined,
  epoch: undefined,
  anchor: undefined,
  arrivals: { epoch: undefined, seen: new Set() },
  entering: new Set(),
  entranceWaiting: false,
  pending: [],
};

/** What moves the state: a tick's look, the rows read before a draw, a press of the button back, and what a command answers. */
export type ScrollMsg =
  | { readonly type: "look"; readonly look: ScrollLook }
  /** The messages not yet shown, as read before a draw, so that a send's row is in the draw that follows it. */
  | { readonly type: "pending"; readonly pending: readonly PendingMessage[] }
  /** A press of the button back to the newest row. */
  | { readonly type: "latest" }
  /** Earlier turns were asked for while there were this many. */
  | { readonly type: "earlierAsked"; readonly anchor: number }
  /** The wait before the entrance of the turns that arrived ended. */
  | { readonly type: "entranceStarted" };

/** What the host is to do after a message, once the draw it asks for is done. */
export type ScrollCommand =
  /** Asks the session for earlier turns; `anchor` is how many there are now. */
  | { readonly type: "scroll.loadEarlier"; readonly anchor: number }
  /** Waits before the rows that arrived make their entrance. */
  | { readonly type: "scroll.enter" }
  /** Tells the session when the messages not yet shown were sent; none once every one is shown or gone. */
  | { readonly type: "scroll.awaitSent"; readonly sentAt: readonly number[] }
  /** Asks for the draw whose reading of what the chat sees has the session asked about its terminal again. */
  | { readonly type: "scroll.drawRecheck" }
  /** Asks for the draw that builds the turns now near the screen. */
  | { readonly type: "scroll.drawNear" };

/** The model after a message, and the commands it asks for, in order. */
export type ScrollStep = readonly [ScrollModel, readonly ScrollCommand[]];
