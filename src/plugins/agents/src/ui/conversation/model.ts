// The chat view's root program as data: what the model holds, the messages that change it and the commands it asks for.
// Pure: it imports no Herdr and no kit (the session's types are type-only), so it runs under Node.
import type { SessionState, ShownTerminal } from "#chat-view/session.ts";
import {
  initialComposer,
  type ComposerCommand,
  type ComposerModel,
  type ComposerMsg,
  type FieldCommand,
  type HistoryCommand,
  type ListCommand,
  type MenuCommand,
} from "#ui/composer/model.ts";
import { initialImages, type ImagesCommand, type ImagesModel, type ImagesMsg } from "#ui/images/model.ts";
import { initialPill, type PillLook, type PillModel } from "#ui/pill/model.ts";
import { initialRequest, type RequestHostCommand, type RequestModel, type RequestMsg } from "#ui/request/model.ts";
import { initialSubAgent, type SubAgentCommand, type SubAgentModel, type SubAgentMsg } from "#ui/sub-agent/model.ts";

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

/**
 * The state the session last reported, the last reading of the app that the session was told about, the input card's part,
 * the request card's, the running pill's, the sub-agent's and the pictures'.
 */
export type Model = {
  readonly session: SessionState;
  /** Undefined until the first reading, which is always passed to the session. */
  readonly seen: Seen | undefined;
  readonly composer: ComposerModel;
  readonly request: RequestModel;
  readonly pill: PillModel;
  readonly subAgent: SubAgentModel;
  readonly images: ImagesModel;
};

/** What reaches the root program. */
export type Msg =
  /** The session's state changed because something finished; always a new model, so each change is drawn once. */
  | { readonly type: "sessionChanged"; readonly state: SessionState }
  /** What the session said after it was told what the chat sees; the same model when it says what is shown. */
  | { readonly type: "sessionRead"; readonly state: SessionState }
  /** The reading of the app, taken at each draw and sent when it differs from the last. */
  | { readonly type: "seen"; readonly seen: Seen }
  /** What the input card's part of the program is sent: an action of the card, or a change of the shared composer. */
  | { readonly type: "composer"; readonly msg: ComposerMsg }
  /** What the request card's part of the program is sent: the watch of a waiting agent, what the person does on the card and what its commands answered. */
  | { readonly type: "request"; readonly msg: RequestMsg }
  /** What a tick of the running pill's watch read; undefined while the chat is not laid out, when nothing is noted. */
  | { readonly type: "pill"; readonly look: PillLook | undefined }
  /** What the sub-agent's part of the program is sent; undefined for a reading or a tick that read nothing. */
  | { readonly type: "subAgent"; readonly msg: SubAgentMsg | undefined }
  /** What the pictures' part of the program is sent; undefined for a reading of a frame that shows none. */
  | { readonly type: "images"; readonly msg: ImagesMsg | undefined }
  | { readonly type: "commandFailed"; readonly command: string; readonly why: string };

/** Tell the session what the chat sees, after the draw that showed it. */
export type ObserveCommand = {
  readonly type: "observe";
  readonly shown: ShownTerminal | undefined;
  readonly open: readonly string[];
};

/**
 * What the program asks of the host: the session's look, a method of the shared composer, something done to the composer's
 * field, a read or a pick of the completion menu, a recall or a caret of the sent messages' arrows, the showing of a
 * sub-agent's conversation by the list, what the request card asks of the screen, what the sub-agent's part asks or what
 * the pictures' part asks.
 */
export type Command =
  | ObserveCommand
  | ComposerCommand
  | FieldCommand
  | MenuCommand
  | HistoryCommand
  | ListCommand
  | RequestHostCommand
  | SubAgentCommand
  | ImagesCommand;

/** The model before the session has said anything. */
export const initialModel: Model = {
  session: { kind: "no-conversation" },
  seen: undefined,
  composer: initialComposer,
  request: initialRequest,
  pill: initialPill,
  subAgent: initialSubAgent,
  images: initialImages,
};
