// The chat view's root program: the session's changes arrive as the source `session`, the shared composer's as the source
// `composer` and the composer's text field's events as the source `field`; the store of the pictures' source is kept as a
// source of its own, and the host's "focus" commands are a source too. Ticks of their own look at the main scroll area,
// the focus and the panes, have the completion menu follow the field's caret and, once the chat is laid out, watch the
// agent's status for the request card and the running pill and, in a pane opened for a sub-agent, look for it. Read at each
// draw: what the chat sees, what its field holds, the rows of the messages not yet shown, what the view of a sub-agent and
// the pictures of a frame are about to show, and what the drawing shows of the app, which is also read as the pane opens.
// The agent programs Herdr knows and the local machines are asked for as the pane opens. The view is given to it and not
// imported, so its tests run with no kit.
import { reading, type Drawn, type Program, type SourceSub, type Sub, type TickSub } from "@herdr-ade/view-program";
import type { ImageSource } from "#chat-view/images.ts";
import type { PendingMessage } from "#chat-view/pending.ts";
import type { Disclosure } from "#chat-view/rows.ts";
import type { SessionState } from "#chat-view/session.ts";
import type { FieldSeen } from "#ui/composer/model.ts";
import {
  initialModel,
  type AgentNow,
  type AppSeen,
  type Command,
  type FieldNow,
  type Model,
  type Msg,
  type Seen,
} from "#ui/conversation/model.ts";
import { update } from "#ui/conversation/update.ts";
import type { FramedPictures } from "#ui/images/model.ts";
import type { PaneLook } from "#ui/own-pane/model.ts";
import type { ScrollLook } from "#ui/scroll/model.ts";
import type { SubAgentDrawn } from "#ui/sub-agent/model.ts";

/**
 * How often the scroll area is looked at, to pin it to the newest row and to see when the top is reached, and with it the
 * focus and the panes, from which the copy learns its pane, and the words that move with the clock, for their small views.
 */
export const SCROLL_POLL_MS = 100;

/** Names the tick of that look among the program's subscriptions. */
const SCROLL_TICK = "scroll";

/** How often the completion menu follows the field, which tells the program of an edit but not of a caret that moved. */
export const MENU_FOLLOW_MS = 100;

/**
 * How often the agent's status is looked at, which no message of the host says: the request card shows once the agent
 * waits for the person and asks for a read of its screen at each look, of which its adapter makes one only when due, and
 * the running pill follows the status and its own Done time.
 */
export const AGENT_WATCH_MS = 100;

/** Names the tick of that watch among the program's subscriptions. */
const WATCH_TICK = "agentWatch";

/** How often a pane opened for a sub-agent looks for it in the main conversation. */
export const PINNED_WATCH_MS = 100;

/**
 * How often a chat looks at all of this while its pane is off screen, in another tab or behind a hidden window: in one tick,
 * since each one wakes the app, and with no look at the caret, which moves in no hidden field. The draw that brings the pane
 * back starts the frequent ticks again. It is less than the second without a look after which the other copies take the
 * pane's claim for one of a copy that is gone.
 */
export const OFF_SCREEN_LOOK_MS = 500;

/**
 * What the host lends the program: a way to look at what the chat sees, at what its field holds, at what the drawing shows
 * of the app, at the main scroll area, at the focus and the panes, at the machines last listed, at what decides the agent's
 * status, at the sub-agent shown and at the pictures a frame shows, the sources
 * of the session's, the composer's, the field's and the host commands' messages, the source of the pictures' store, and the
 * platform the window runs on.
 */
export type ConversationHost = {
  /** Reads the terminal shown, the terminals open and whether the session is due, from Herdr, now. */
  readonly seen: (model: Model) => Seen;
  /** Reads what the drawing shows of the app now, from Herdr, narrowed to that terminal. */
  readonly app: (terminal: string | undefined) => AppSeen;
  /** Reads the machines that run on this computer as last listed, as the pane opens; undefined until they were once. */
  readonly local: () => readonly string[] | undefined;
  /** Whether the window runs on macOS, read once when the view is mounted. */
  readonly macOS: boolean;
  /** Reads what decides the field's text and placeholder, and what the field is now. */
  readonly fieldSeen: (model: Model) => FieldSeen;
  /** The main scroll area, looked at on each tick of the scroll's watch. */
  readonly scroll: { readonly look: () => ScrollLook };
  /** Reads the focus, the chat panes and the shared claims, at each tick of the scroll's watch. */
  readonly pane: () => PaneLook;
  /** Whether the pane is on screen, read at each draw of a chat last seen off it. */
  readonly onScreen: () => boolean;
  /** Looks at the agents for the messages queued behind a turn, at each tick of the scroll's watch; it never throws. */
  readonly lookAtQueue: () => void;
  /** Whether the last draw's words that move with the clock are not the ones that have a small view, at each such tick. */
  readonly clocksDue: () => boolean;
  /** Reads the messages sent that the conversation of this model does not show yet, as the clock judges them now. */
  readonly pending: (model: Model) => readonly PendingMessage[];
  /** Reads what the field is now, with the time, at each tick of the completion menu's follow. */
  readonly fieldNow: () => FieldNow;
  /** Reads what decides the agent's status now, with the time, at each tick of its watch. */
  readonly agentNow: () => AgentNow;
  /** Reads what a draw of this state shows of the sub-agent's view; undefined while it shows none of that sub-agent. */
  readonly subAgentDrawn: (session: SessionState, callId: string) => SubAgentDrawn | undefined;
  /**
   * Reads the pictures a draw of this state shows with these rows open, of the sub-agent shown or of the main
   * conversation; undefined for a state with no conversation and for a pane opened for a sub-agent that draws none of it.
   */
  readonly framePictures: (
    session: SessionState,
    shown: string | undefined,
    disclosure: Disclosure,
  ) => FramedPictures | undefined;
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

/** How the program is drawn: its view, and what each draw is made through. */
export type Drawing<Handles> = {
  readonly view: (model: Model, handles: Handles, dispatch: (msg: Msg) => void) => Drawn;
  readonly handles: Handles;
};

/**
 * Makes the root program.
 *
 * @param {ConversationHost} host - What the program reads and listens to.
 * @param {Drawing<Handles>} drawing - The view, the chat's own in a pane, and what it draws through.
 * @returns {Program<Model, Msg, Command, Handles>} The program, ready to be mounted.
 */
export function conversationProgram<Handles>(
  host: ConversationHost,
  { view, handles }: Drawing<Handles>,
): Program<Model, Msg, Command, Handles> {
  const followMenu: TickSub<Msg> = {
    key: "menuFollow",
    kind: "tick",
    ms: MENU_FOLLOW_MS,
    toMsg: (): Msg => ({ type: "watch", watch: { of: "menu", field: host.fieldNow() } }),
  };
  const watchAgent: TickSub<Msg> = {
    key: WATCH_TICK,
    kind: "tick",
    ms: AGENT_WATCH_MS,
    toMsg: (): Msg => ({ type: "watch", watch: { of: "agent", ...host.agentNow() } }),
  };
  const look = (): Extract<Msg, { type: "look" }> => {
    host.lookAtQueue();
    return { type: "look", scroll: host.scroll.look(), pane: host.pane(), clocksDue: host.clocksDue() };
  };
  const watchScroll: TickSub<Msg> = {
    key: SCROLL_TICK,
    kind: "tick",
    ms: SCROLL_POLL_MS,
    toMsg: look,
  };
  const watchOffScreen = ({ laidOut }: Model): TickSub<Msg> => ({
    key: "offScreen",
    kind: "tick",
    ms: OFF_SCREEN_LOOK_MS,
    toMsg: () => (laidOut ? { ...look(), agent: host.agentNow() } : look()),
  });
  let draws = 0;
  // Numbered, so that every draw is told, also one that shows what the last did: the update knows what was drawn before.
  const drawnReading = (session: SessionState, callId: string): Sub<Msg> =>
    reading(
      "subAgentDrawn",
      () => ({ draw: (draws += 1), drawn: host.subAgentDrawn(session, callId) }),
      ({ drawn }): Msg => ({ type: "subAgent", msg: drawn && { type: "drawn", ...drawn } }),
    );
  const watchPinned: TickSub<Msg> = {
    key: "pinnedWatch",
    kind: "tick",
    ms: PINNED_WATCH_MS,
    toMsg: (): Msg => ({ type: "watch", watch: { of: "pinned" } }),
  };
  // Wanted once the chat is laid out: a copy never drawn reads no list of the app for them and moves no card.
  const agentTicks = ({ laidOut, subAgent: { pinned } }: Model): TickSub<Msg>[] =>
    laidOut ? [watchAgent, ...(pinned === undefined ? [] : [watchPinned])] : [];
  const tickSubs = (model: Model): Sub<Msg>[] => {
    if (model.onScreen) return [watchScroll, followMenu, ...agentTicks(model)];
    const pinned: TickSub<Msg> = { ...watchPinned, key: "pinned.offScreen", ms: OFF_SCREEN_LOOK_MS };
    return [watchOffScreen(model), ...(model.subAgent.pinned === undefined ? [] : [pinned])];
  };
  // Only a chat on screen is drawn, so the first draw of one last seen off it is how it learns that it is back.
  const screenSubs = ({ onScreen }: Model): Sub<Msg>[] =>
    onScreen
      ? []
      : [
          reading(
            "screen",
            () => (host.onScreen() ? host.agentNow() : undefined),
            (agent): Msg => ({ type: "screen", agent }),
          ),
        ];
  const subAgentSubs = ({ session, subAgent: { shown } }: Model): Sub<Msg>[] =>
    shown === undefined ? [] : [drawnReading(session, shown)];
  // Numbered too: a fold opened or closed changes which pictures a frame shows without changing the state read.
  const framedReading = ({ session, subAgent: { shown }, disclosure }: Model): Sub<Msg> =>
    reading(
      "images.framed",
      () => ({ draw: (draws += 1), framed: host.framePictures(session, shown, disclosure) }),
      ({ framed }): Msg => ({ type: "images", msg: framed && { type: "framed", ...framed } }),
    );
  // The store outlives a state with no conversation: it goes only when another source is shown.
  const imagesSubs = (model: Model): Sub<Msg>[] => [
    ...(model.session.kind === "conversation" ? [framedReading(model)] : []),
    ...(model.images.source === undefined ? [] : [host.images(model.images.source, model.images.generation)]),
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
    view: (model, ctx) => view(model, ctx.handles, ctx.dispatch),
    handles: () => handles,
    onScreen: (model) => model.onScreen,
    subscriptions: (model) => [
      host.session,
      host.composer,
      host.field,
      host.focusCommands,
      ...tickSubs(model),
      ...screenSubs(model),
      reading(
        "seen",
        () => host.seen(model),
        (seen): Msg => ({ type: "seen", seen }),
      ),
      reading("app", () => host.app(model.terminal), appMsg),
      // Taken before the view, so the row of a message just sent is in the same draw.
      reading(
        "pending",
        () => host.pending(model),
        (pending): Msg => ({ type: "scroll", msg: { type: "pending", pending } }),
      ),
      // After the reading of the app, whose status, program and terminal the placeholder is made of.
      // Read with whether the keyboard holds the field's remake, so that the field is looked at again once no ask waits and
      // none is on its way to the field.
      reading(
        "fieldSeen",
        () => ({
          seen: host.fieldSeen(model),
          keyboardDue: model.keyboard.due !== undefined || model.keyboardLanding !== undefined,
        }),
        (read): Msg => ({ type: "composer", msg: { type: "fieldSeen", ...read } }),
      ),
      ...subAgentSubs(model),
      ...imagesSubs(model),
    ],
  };
}
