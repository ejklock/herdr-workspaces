// The chat view's root program as data: what the model holds, the messages that change it and the commands it asks for.
// Pure: it imports no Herdr and no kit (the session's types are type-only), so it runs under Node.
import type { SessionState, ShownTerminal } from "#chat-view/session.ts";

/**
 * What the chat saw of the app at a draw: the terminal it shows, the address of every terminal that exists, and whether
 * the session is due to be looked at again.
 */
export type Seen = {
  /** The terminal shown; undefined while the chat is not laid out or the app lists none. */
  readonly shown: ShownTerminal | undefined;
  readonly open: readonly string[];
  /** True once the session's recheck is due: the session asks about the terminal again at the next look. */
  readonly recheck: boolean;
};

/** The state the session last reported, and the last reading of the app that the session was told about. */
export type Model = {
  readonly session: SessionState;
  /** Undefined until the first reading, which is always passed to the session. */
  readonly seen: Seen | undefined;
};

/** What reaches the root program. */
export type Msg =
  /** The session's state changed because something finished; always a new model, so each change is drawn once. */
  | { readonly type: "sessionChanged"; readonly state: SessionState }
  /** What the session said after it was told what the chat sees; the same model when it says what is shown. */
  | { readonly type: "sessionRead"; readonly state: SessionState }
  /** The reading of the app, taken at each draw and sent when it differs from the last. */
  | { readonly type: "seen"; readonly seen: Seen }
  | { readonly type: "commandFailed"; readonly command: string; readonly why: string };

/** What the program asks of the host: tell the session what the chat sees, after the draw that showed it. */
export type Command = {
  readonly type: "observe";
  readonly shown: ShownTerminal | undefined;
  readonly open: readonly string[];
};

/** The model before the session has said anything. */
export const initialModel: Model = { session: { kind: "no-conversation" }, seen: undefined };
