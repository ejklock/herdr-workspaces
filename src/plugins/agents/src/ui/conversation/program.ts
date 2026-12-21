// The chat view's root program: the session's changes arrive as the source `session`, the shared composer's as the source
// `composer`, the composer's text field's events as the source `field`, what the chat sees and what its field holds are read
// at each draw, the completion menu follows the field's caret on a tick of its own, the request card watches for an agent
// that waits on another, and the screen it was lent draws the state the session last reported.
import { reading, type Program, type SourceSub, type TickSub } from "@herdr-ade/view-program";
import type { FieldSeen, MenuSeen } from "#ui/composer/model.ts";
import { initialModel, type Command, type Model, type Msg, type Seen } from "#ui/conversation/model.ts";
import { update } from "#ui/conversation/update.ts";
import { conversationView, type ScreenHandles } from "#ui/conversation/view.ts";
import type { WaitingAgent } from "#ui/request/model.ts";

/** How often the completion menu follows the field, which tells the program of an edit but not of a caret that moved. */
export const MENU_FOLLOW_MS = 100;

/**
 * How often the request card looks at whether the agent the chat shows waits for the person, which no message of the host
 * says; the card reads the agent's screen only when a read is due.
 */
export const REQUEST_WATCH_MS = 100;

/** Names the tick of that watch among the program's subscriptions. */
const WATCH_TICK = "requestWatch";

/**
 * What the host lends the program: a way to look at what the chat sees, at what its field holds and at the agent that
 * waits for the person, and the sources of the session's, the composer's and the field's messages.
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
  /** The time each tick of that watch comes at. */
  readonly now: () => number;
  readonly session: SourceSub<Msg>;
  readonly composer: SourceSub<Msg>;
  readonly field: SourceSub<Msg>;
};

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
    toMsg: (): Msg => ({ type: "request", msg: { type: "watch", waiting: host.waiting(), now: host.now() } }),
  };
  return {
    init: () => [initialModel, []],
    update,
    view: (model, ctx) => conversationView(model, ctx.handles, ctx.dispatch),
    subscriptions: () => [
      host.session,
      host.composer,
      host.field,
      followMenu,
      watchRequest,
      reading("seen", host.seen, (seen): Msg => ({ type: "seen", seen })),
      reading("fieldSeen", host.fieldSeen, (seen): Msg => ({ type: "composer", msg: { type: "fieldSeen", seen } })),
    ],
    handles: () => handles,
  };
}
