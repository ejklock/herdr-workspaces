// The chat view's root program: the session's changes arrive as the source `session`, the shared composer's as the source
// `composer` and the composer's text field's events as the source `field`; the store of the pictures' source is kept as a
// source of its own, and the host's "focus" commands are a source too. Ticks of their own look at the main scroll area,
// the focus and the panes, have the completion menu follow the field's caret, watch for an agent that waits on the request
// card, watch the agent's status for the running pill and, in a pane opened for a sub-agent, look for it. Read at each
// draw: what the chat sees, what its field holds, the rows of the messages not yet shown, what the view of a sub-agent and
// the pictures of a frame are about to show, and what the drawing shows of the app, which is also read as the pane opens.
// The agent programs Herdr knows and the local machines are asked for as the pane opens. The screen lent to the program
// draws the state the session last reported.
import { subAgentsOf } from "@herdr-ade/agent-port";
import { reading, type Program, type SourceSub, type Sub, type TickSub } from "@herdr-ade/view-program";
import type { ImageSource } from "#chat-view/images.ts";
import type { PendingMessage } from "#chat-view/pending.ts";
import type { SessionState } from "#chat-view/session.ts";
import type { FieldSeen, MenuSeen } from "#ui/composer/model.ts";
import { keyboardHolder } from "#ui/conversation/keyboard.ts";
import { initialModel, type AppSeen, type Command, type Model, type Msg, type Seen } from "#ui/conversation/model.ts";
import { update } from "#ui/conversation/update.ts";
import { conversationView, type ScreenHandles } from "#ui/conversation/view.ts";
import type { FramedPictures } from "#ui/images/model.ts";
import type { PaneLook } from "#ui/own-pane/model.ts";
import type { PillLook } from "#ui/pill/model.ts";
import type { WaitingAgent } from "#ui/request/model.ts";
import type { ScrollLook } from "#ui/scroll/model.ts";
import type { PinnedLook, SubAgentDrawn } from "#ui/sub-agent/model.ts";

/**
 * How often the scroll area is looked at, to pin it to the newest row and to see when the top is reached, and with it the
 * focus and the panes, from which the copy learns its pane.
 */
export const SCROLL_POLL_MS = 100;

/** Names the tick of that look among the program's subscriptions. */
const SCROLL_TICK = "scroll";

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
 * Whether an ask for the keyboard waits that keeps the field from being made again. An ask for the sub-agent's view in
 * place of the pane keeps it only while the conversation names that sub-agent, whose view then draws no field: one it does
 * not name draws the field, which must not keep an old placeholder for a view that will not come.
 */
function holdsRemake(model: Model): boolean {
  if (model.keyboard.due === undefined) return false;
  if (keyboardHolder(model) !== "pane") return true;
  const { session, subAgent } = model;
  return session.kind === "conversation" && subAgentsOf(session.turns).some((agent) => agent.callId === subAgent.shown);
}

/**
 * What the host lends the program: a way to look at what the chat sees, at what its field holds, at what the drawing shows
 * of the app, at the main scroll area, at the focus and the panes, at the machines last listed, at the agent that waits for
 * the person, at the status the running pill follows, at the sub-agent shown and at the pictures a frame shows, the sources
 * of the session's, the composer's, the field's and the host commands' messages, the source of the pictures' store, and the
 * platform the window runs on.
 */
export type ConversationHost = {
  /** Reads the terminal shown, the terminals open and whether the session is due, from Herdr, now. */
  readonly seen: () => Seen;
  /** Reads what the drawing shows of the app now, from Herdr, narrowed to that terminal. */
  readonly app: (terminal: string | undefined) => AppSeen;
  /** Reads the machines that run on this computer as last listed, as the pane opens; undefined until they were once. */
  readonly local: () => readonly string[] | undefined;
  /** Whether the window runs on macOS, read once when the view is mounted. */
  readonly macOS: boolean;
  /** Reads what decides the field's text and placeholder, and what the field is now. */
  readonly fieldSeen: () => FieldSeen;
  /** The main scroll area, looked at on each tick of the scroll's watch, which first does what the host does as often. */
  readonly scroll: { readonly look: () => ScrollLook };
  /** Reads the focused pane, the chat panes and the shared claims, at each tick of the scroll's watch. */
  readonly pane: () => PaneLook;
  /** Reads the messages sent that the conversation of this state does not show yet, as the clock judges them now. */
  readonly pending: (session: SessionState) => readonly PendingMessage[];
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
  /**
   * Reads the pictures a draw of this state shows, of the sub-agent shown or of the main conversation; undefined for a
   * state with no conversation and for a pane opened for a sub-agent that draws none of it.
   */
  readonly framePictures: (session: SessionState, shown: string | undefined) => FramedPictures | undefined;
  /** The source that keeps the store of the pictures of one source, told apart by its generation. */
  readonly images: (shown: ImageSource, generation: number) => SourceSub<Msg>;
  readonly session: SourceSub<Msg>;
  readonly composer: SourceSub<Msg>;
  readonly field: SourceSub<Msg>;
  readonly focusCommands: SourceSub<Msg>;
};

/** A prop that names something: a text that is not empty. */
const nameOf = (value: unknown): string | undefined => (typeof value === "string" && value !== "" ? value : undefined);

/**
 * The terminal the pane was opened for, as the props Herdr gave the view name it.
 *
 * @param {unknown} props - What the host gave the view.
 * @returns {string | undefined} The terminal's address; undefined for a pane that names none.
 */
export function terminalNamedBy(props: unknown): string | undefined {
  return nameOf(typeof props === "object" && props !== null && "terminal" in props ? props.terminal : undefined);
}

/**
 * The sub-agent the pane was opened for, as the props Herdr gave the view name it.
 *
 * @param {unknown} props - What the host gave the view.
 * @returns {string | undefined} The call id of the sub-agent; undefined for a pane opened for none.
 */
export function pinnedBy(props: unknown): string | undefined {
  return nameOf(typeof props === "object" && props !== null && "subAgent" in props ? props.subAgent : undefined);
}

/**
 * Makes the root program.
 *
 * @param {ConversationHost} host - What the program reads and listens to.
 * @param {ScreenHandles} handles - The screen the program draws through, and the keyboard's handles it lends the screen.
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
  const watchScroll: TickSub<Msg> = {
    key: SCROLL_TICK,
    kind: "tick",
    ms: SCROLL_POLL_MS,
    toMsg: (): Msg => ({ type: "look", scroll: host.scroll.look(), pane: host.pane() }),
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
  // Numbered too: a fold opened or closed changes which pictures a frame shows without changing the state read.
  const framedReading = (session: SessionState, shown: string | undefined): Sub<Msg> =>
    reading(
      "images.framed",
      () => ({ draw: (draws += 1), framed: host.framePictures(session, shown) }),
      ({ framed }): Msg => ({ type: "images", msg: framed && { type: "framed", ...framed } }),
    );
  // The store outlives a state with no conversation: it goes only when another source is shown.
  const imagesSubs = ({ session, subAgent, images }: Model): Sub<Msg>[] => [
    ...(session.kind === "conversation" ? [framedReading(session, subAgent.shown)] : []),
    ...(images.source === undefined ? [] : [host.images(images.source, images.generation)]),
  ];
  const appMsg = (seen: AppSeen): Msg => ({ type: "app", seen });
  return {
    init: (props) => {
      const terminal = terminalNamedBy(props);
      // Read now and not at the first draw alone: the terminal may be parked by then, with no pane left to name its branch.
      // The machines another pane listed already let this one draw its terminal before its own listing answers.
      const born = { ...initialModel, terminal, macOS: host.macOS, local: host.local() };
      const [opened] = update(born, appMsg(host.app(terminal)));
      const [pinned, commands] = update(opened, { type: "subAgent", msg: { type: "pin", callId: pinnedBy(props) } });
      return [pinned, [...commands, { type: "app.programs" }, { type: "app.machines" }]];
    },
    update,
    view: (model, ctx) => conversationView(model, ctx.handles, ctx.dispatch),
    subscriptions: (model) => [
      host.session,
      host.composer,
      host.field,
      host.focusCommands,
      watchScroll,
      followMenu,
      watchRequest,
      watchPill,
      reading("seen", host.seen, (seen): Msg => ({ type: "seen", seen })),
      reading("app", () => host.app(model.terminal), appMsg),
      // Taken before the view, so the row of a message just sent is in the same draw.
      reading(
        "pending",
        () => host.pending(model.session),
        (pending): Msg => ({ type: "scroll", msg: { type: "pending", pending } }),
      ),
      // Read with whether an ask holds the field's remake, so that the field is looked at again once it was applied.
      reading(
        "fieldSeen",
        () => ({ seen: host.fieldSeen(), keyboardDue: holdsRemake(model) }),
        (read): Msg => ({ type: "composer", msg: { type: "fieldSeen", ...read } }),
      ),
      ...subAgentSubs(model),
      ...imagesSubs(model),
    ],
    handles: () => handles,
  };
}
