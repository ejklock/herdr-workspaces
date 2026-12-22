// The chat view's root program: the session's changes arrive as the source `session`, the shared composer's as the source
// `composer`, the composer's text field's events as the source `field`, what the chat sees and what its field holds are read
// at each draw, the completion menu follows the field's caret on a tick of its own, the request card watches for an agent
// that waits on another and the running pill for the agent's status on a third, what the view of a sub-agent is about to
// draw is read at each draw, a pane opened for one looks for it on a tick of its own, and the screen it was lent draws the
// state the session last reported.
import { reading, type Program, type SourceSub, type Sub, type TickSub } from "@herdr-ade/view-program";
import type { SessionState } from "#chat-view/session.ts";
import type { FieldSeen, MenuSeen } from "#ui/composer/model.ts";
import { initialModel, type Command, type Model, type Msg, type Seen } from "#ui/conversation/model.ts";
import { update } from "#ui/conversation/update.ts";
import { conversationView, type ScreenHandles } from "#ui/conversation/view.ts";
import type { PillLook } from "#ui/pill/model.ts";
import type { WaitingAgent } from "#ui/request/model.ts";
import type { PinnedLook, SubAgentDrawn } from "#ui/sub-agent/model.ts";

/** How often the completion menu follows the field, which tells the program of an edit but not of a caret that moved. */
export const MENU_FOLLOW_MS = 100;

/**
 * How often the request card looks at whether the agent the chat shows waits for the person, which no message of the host
 * says; the card asks for a read of the agent's screen at each look, and its adapter makes one only when due.
 */
export const REQUEST_WATCH_MS = 100;

/** Names the tick of that watch among the program's subscriptions. */
const WATCH_TICK = "requestWatch";

/** How often the running pill looks at the agent's status, which no message of the host says, and at its Done time. */
export const PILL_WATCH_MS = 100;

/** How often a pane opened for a sub-agent looks for it in the main conversation. */
export const PINNED_WATCH_MS = 100;

/**
 * What the host lends the program: a way to look at what the chat sees, at what its field holds, at the agent that waits
 * for the person, at the status the running pill follows and at the sub-agent shown, and the sources of the session's, the
 * composer's and the field's messages.
 */
export type ConversationHost = {
  /** Reads the terminal shown, the terminals open and whether the session is due, from Herdr, now. */
  readonly seen: () => Seen;
  /** Reads what decides the field's text, placeholder and keyboard, and what the field is now. */
  readonly fieldSeen: () => FieldSeen;
  /** Reads what the completion menu follows, with the time, at each tick of the follow. */
  readonly menuSeen: () => MenuSeen;
  /** Reads the agent the chat shows while it waits for the person, at each tick of the request card's watch. */
  readonly waiting: () => WaitingAgent | undefined;
  /** Reads the shown agent's status and the time at each tick of the pill's watch; undefined until the chat is laid out. */
  readonly pillLook: () => PillLook | undefined;
  /** Reads what a draw of this state shows of the sub-agent's view; undefined while it shows none of that sub-agent. */
  readonly subAgentDrawn: (session: SessionState, callId: string) => SubAgentDrawn | undefined;
  /** Reads whether the main conversation names the sub-agent a pane was opened for, at each tick; undefined until the chat shows one. */
  readonly pinnedLook: (callId: string) => PinnedLook | undefined;
  readonly session: SourceSub<Msg>;
  readonly composer: SourceSub<Msg>;
  readonly field: SourceSub<Msg>;
};

/** The sub-agent the pane was opened for, as the props Herdr gave the view name it; undefined for a pane opened for none. */
function pinnedBy(props: unknown): string | undefined {
  const named = typeof props === "object" && props !== null && "subAgent" in props ? props.subAgent : undefined;
  return typeof named === "string" && named !== "" ? named : undefined;
}

/**
 * Makes the root program.
 *
 * @param {ConversationHost} host - What the program reads and listens to.
 * @param {ScreenHandles} handles - The screen the program draws through.
 * @returns {Program<Model, Msg, Command, ScreenHandles>} The program, ready to be mounted.
 */
export function conversationProgram(
  host: ConversationHost,
  handles: ScreenHandles,
): Program<Model, Msg, Command, ScreenHandles> {
  const followMenu: TickSub<Msg> = {
    key: "menuFollow",
    kind: "tick",
    ms: MENU_FOLLOW_MS,
    toMsg: (): Msg => ({ type: "composer", msg: { type: "menuFollow", seen: host.menuSeen() } }),
  };
  const watchRequest: TickSub<Msg> = {
    key: WATCH_TICK,
    kind: "tick",
    ms: REQUEST_WATCH_MS,
    toMsg: (): Msg => ({ type: "request", msg: { type: "watch", waiting: host.waiting() } }),
  };
  const watchPill: TickSub<Msg> = {
    key: "pillWatch",
    kind: "tick",
    ms: PILL_WATCH_MS,
    toMsg: (): Msg => ({ type: "pill", look: host.pillLook() }),
  };
  let draws = 0;
  // Numbered, so that every draw is told, also one that shows what the last did: the update knows what was drawn before.
  const drawnReading = (session: SessionState, callId: string): Sub<Msg> =>
    reading(
      "subAgentDrawn",
      () => ({ draw: (draws += 1), drawn: host.subAgentDrawn(session, callId) }),
      ({ drawn }): Msg => ({ type: "subAgent", msg: drawn && { type: "drawn", ...drawn } }),
    );
  const watchPinned = (callId: string): TickSub<Msg> => ({
    key: "pinnedWatch",
    kind: "tick",
    ms: PINNED_WATCH_MS,
    toMsg: (): Msg => {
      const look = host.pinnedLook(callId);
      return { type: "subAgent", msg: look && { type: "watch", ...look } };
    },
  });
  const subAgentSubs = ({ session, subAgent: { shown, pinned } }: Model): Sub<Msg>[] => [
    ...(shown === undefined ? [] : [drawnReading(session, shown)]),
    ...(pinned === undefined ? [] : [watchPinned(pinned)]),
  ];
  return {
    init: (props) => update(initialModel, { type: "subAgent", msg: { type: "pin", callId: pinnedBy(props) } }),
    update,
    view: (model, ctx) => conversationView(model, ctx.handles, ctx.dispatch),
    subscriptions: (model) => [
      host.session,
      host.composer,
      host.field,
      followMenu,
      watchRequest,
      watchPill,
      reading("seen", host.seen, (seen): Msg => ({ type: "seen", seen })),
      reading("fieldSeen", host.fieldSeen, (seen): Msg => ({ type: "composer", msg: { type: "fieldSeen", seen } })),
      ...subAgentSubs(model),
    ],
    handles: () => handles,
  };
}
