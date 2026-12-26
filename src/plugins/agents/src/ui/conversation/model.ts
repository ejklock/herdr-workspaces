// The chat view's root program as data: what the model holds, the messages that change it and the commands it asks for.
// Pure: it imports no Herdr and no kit (the session's and the app's types are type-only), so it runs under Node.
import { Disclosure } from "#chat-view/rows.ts";
import type { SessionState, ShownTerminal } from "#chat-view/session.ts";
import type { TurnsSeen } from "#chat/looked-turn.ts";
import type { AgentRow, Status, StatusLists, TerminalProgram } from "#chat-view/state.ts";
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
import {
  initialOwnPane,
  type OwnPaneCommand,
  type OwnPaneModel,
  type OwnPaneMsg,
  type PaneLook,
} from "#ui/own-pane/model.ts";
import { initialPill, type PillModel } from "#ui/pill/model.ts";
import { initialRequest, type RequestHostCommand, type RequestModel, type RequestMsg } from "#ui/request/model.ts";
import {
  initialScroll,
  type ScrollCommand,
  type ScrollLook,
  type ScrollModel,
  type ScrollMsg,
} from "#ui/scroll/model.ts";
import { initialSubAgent, type SubAgentCommand, type SubAgentModel, type SubAgentMsg } from "#ui/sub-agent/model.ts";

/**
 * What the chat saw of the app at a draw: the terminal it shows, the address of every terminal that exists, and the key
 * of the session's due period.
 */
export type Seen = {
  /** The terminal shown; undefined while the chat is not laid out or the app lists none. */
  readonly shown: ShownTerminal | undefined;
  readonly open: readonly string[];
  /**
   * The key of the session's due period, which may be 0; undefined while no recheck is due. With a key the session asks
   * about the terminal again at the next look.
   */
  readonly recheck: number | undefined;
};

/** What the drawing reads of a terminal's row in the app's list: its address, its status word and its program. */
export type SeenRow = {
  readonly address: string;
  readonly status: string | undefined;
  readonly program: TerminalProgram | undefined;
};

/** What the drawing reads of a terminal's entry in the agent list: its address, its agent's status and program name. */
export type SeenAgent = Pick<AgentRow, "address" | "status" | "program">;

/**
 * What the drawing shows of the app, as read before a draw, narrowed to the terminal the pane's props name. It is compared
 * as text at each draw, so it holds no whole list.
 */
export type AppSeen = {
  /** The layout's options in Settings > Look. */
  readonly options: Readonly<Record<string, boolean | string>>;
  /** The theme's colors by name. */
  readonly theme: Readonly<Record<string, string>>;
  readonly zoom: number;
  /** The code font of the settings; empty when they name none. */
  readonly mono: string;
  /** The git branch of a pane that shows the terminal: null when that pane has none, undefined when no pane shows it. */
  readonly branch: string | null | undefined;
  /** The terminal's row in the terminal list; undefined when the app does not list it. */
  readonly row: SeenRow | undefined;
  /** The terminal's entry in the agent list; undefined when its agent reports nothing. */
  readonly agent: SeenAgent | undefined;
  /** The terminal's status, as its agent, else its pane, else the terminal list reports it. */
  readonly status: Status | undefined;
  /** The turns of the terminal's agent, and whether the window is the active one. */
  readonly turns: TurnsSeen;
  /** The machines that run on this computer, as last listed by any pane; undefined until a listing answered. */
  readonly local: readonly string[] | undefined;
};

/**
 * The keyboard on its way to the field: the field was given it and has not said so, which Herdr may tell a frame later.
 */
export type KeyboardLanding = {
  /** When the chat stops waiting for the field, on the clock of a look's time; undefined until a look sets it. */
  readonly expiresAt: number | undefined;
};

/**
 * The state the session last reported, the last reading of the app that the session was told about, the input card's part,
 * the request card's, the running pill's, the sub-agent's, the pictures', the scroll's and the pane's, the asks for the
 * keyboard, the keyboard on its way to the field, which rows are open, what the drawing shows of the app,
 * whether the chat is laid out and has entered, and the agent programs and local machines the app was asked for.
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
  /** How the main scroll area is followed, and which turns wait for their entrance. */
  readonly scroll: ScrollModel;
  /** Which pane this copy of the chat holds. */
  readonly ownPane: OwnPaneModel;
  /** Whether that pane is on screen, as last read: a chat that is not looks at the app less often. */
  readonly onScreen: boolean;
  /** The asks for the keyboard, and the one that waits for what is to take it to be drawn. */
  readonly keyboard: KeyboardAsks;
  /** The keyboard on its way to the field, which holds the field's remake; undefined while none is. */
  readonly keyboardLanding: KeyboardLanding | undefined;
  /** Which rows the person opened or closed, of the conversation and of its sub-agents' alike. */
  readonly disclosure: Disclosure;
  /** The terminal the pane's props name; undefined for a pane that names none. */
  readonly terminal: string | undefined;
  /** The last reading of what the drawing shows of the app, without the branch and the machines, which are held apart. */
  readonly app: Omit<AppSeen, "branch" | "local">;
  /** The turn of the agent the person looked at since this chat came to the front; undefined for none. */
  readonly lookedTurn: number | undefined;
  /** The branch last read from a pane that showed the terminal, which a parked terminal keeps; null until one named it. */
  readonly branch: string | null;
  /** Whether the window runs on macOS, which says how the key held with Enter is written. */
  readonly macOS: boolean;
  /** Whether the chat has been laid out. */
  readonly laidOut: boolean;
  /** Whether the chat's content has entered: it is drawn at its start until then. */
  readonly entered: boolean;
  /** The keys of the agent programs Herdr knows; empty until they are read. */
  readonly agentPrograms: readonly string[];
  /** The machines that run on this computer, as last listed by any pane; undefined until a listing answered. */
  readonly local: readonly string[] | undefined;
  /** How many times small views were made for the words that move with the clock, each of which asks for the draw that mounts them. */
  readonly clocksMade: number;
};

/**
 * The asks for the keyboard that no press makes itself: the opening's, a click's, the pane's part's, the request card's
 * and that of a sub-agent's view that had the keyboard when a conversation that does not name the sub-agent took it
 * away. Each is numbered, and a later one replaces one not applied yet. A press that asks for the card's own-words
 * field, which is not what the card gives the keyboard to, ends the one waiting. One the pane's part or the view left
 * made, in place of none or of another such one, also ends once a look finds the focus away from the chat's pane: on
 * another pane, or on a terminal in no pane.
 */
export type KeyboardAsks = {
  /** How many were made, which numbers the next one. */
  readonly asks: number;
  /** The number of the one not applied yet; undefined once it was applied or ended. */
  readonly due: number | undefined;
  /** Whether a click made the one not applied yet, or one it replaced: it is given even to what no frame has drawn. */
  readonly picked: boolean;
  /** Whether the one not applied yet ends once a look finds the focus away from the chat's pane; false while none waits. */
  readonly endsAtAnotherPane: boolean;
};

/**
 * What reaches the asks for the keyboard: a click anywhere in the chat, a frame that is to give the keyboard for the ask
 * of a number that waited, which drew what holds it or, for a click's, a conversation, that the ask of a number was
 * applied, and that what stood in place of the pane and was left had the keyboard.
 */
export type KeyboardMsg =
  | { readonly type: "asked" }
  | { readonly type: "viewHeld" }
  | { readonly type: "drawn"; readonly seq: number }
  | { readonly type: "applied"; readonly seq: number };

/** What the asks for the keyboard need of the host. */
export type KeyboardCommand =
  /**
   * Gives the keyboard for the ask of a number to what holds it in the frame drawn last. It runs with the commands asked
   * before it, and gives nothing once a press moved the keyboard to the card's own-words field after that frame, or a
   * later frame was drawn with no ask waiting. Nor while the focus is away from `tiedPane` as it runs, on another pane or
   * on a terminal in no pane, which leaves the ask waiting.
   */
  | {
      readonly type: "keyboard.give";
      readonly seq: number;
      /**
       * The pane the keyboard is given at, or with the focus nowhere: the chat's own, for an ask that ends at the focus
       * leaving it. Undefined for an ask given whatever has the focus, and while the chat does not know its pane.
       */
      readonly tiedPane: string | undefined;
    }
  /**
   * Reads whether what stood in place of the pane and was just left, a sub-agent's view or a message, had the keyboard,
   * which only the host knows: the person may be typing in another pane.
   */
  | { readonly type: "keyboard.viewLeft" };

/** What the input card's field is at a tick, and the time. */
export type FieldNow = {
  /** The terminal whose draft the field holds; undefined until it was filled once. */
  readonly held: string | undefined;
  readonly text: string;
  /** The caret's offset in the text, in UTF-16 units; 0 while a selection is held. */
  readonly caret: number;
  /** Whether a shell command is typed for that terminal. */
  readonly shell: boolean;
  readonly now: number;
};

/** What decides an agent's status at a tick, which no message of the host says, and the time. */
export type AgentNow = {
  /** The terminal whose draft the field holds; undefined until it was filled once. */
  readonly held: string | undefined;
  readonly lists: StatusLists;
  readonly at: number;
};

/** What the person does on the rows: a press on one that opens, or closes once open. */
export type RowsMsg = {
  readonly type: "toggled";
  readonly row: { readonly id: string; readonly defaultOpen: boolean };
};

/** Makes the small views of the words that move with the clock which the last draw has none for, and lets go of those it does not draw. */
export type ClocksCommand = { readonly type: "clocks.settle" };

/** What happened to the chat's place in the app, or was read of the app once as the pane opened. */
export type AppMsg =
  /** The chat was given a size. */
  | { readonly type: "laidOut" }
  /** The wait before the content's entrance ended. */
  | { readonly type: "entered" }
  /** The keys of the agent programs Herdr knows. */
  | { readonly type: "programs"; readonly keys: readonly string[] }
  /** The machines that run on this computer were listed and kept, which the reading taken at a draw then shows. */
  | { readonly type: "machines" }
  /** The Terminal button was pressed. */
  | { readonly type: "back" };

/**
 * What the program asks of the app: the wait before the content's entrance, the agent programs Herdr knows, the machines
 * that run on this computer, the mark on a turn the person looked at, and the chat toggle to turn this chat pane back into its terminal, which the command names
 * since the pane that has the focus when the click lands is not always this one.
 */
export type AppCommand =
  | { readonly type: "app.enter" }
  | { readonly type: "app.programs" }
  | { readonly type: "app.machines" }
  /** Marks a turn of the terminal's agent as looked at, for every client of its core. */
  | { readonly type: "app.markSeen"; readonly terminal: string; readonly turn: number }
  | { readonly type: "app.backToTerminal"; readonly terminal: string };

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
  /** What the request card's part of the program is sent: what the person does on the card and what its commands answered. */
  | { readonly type: "request"; readonly msg: RequestMsg }
  /** What the sub-agent's part of the program is sent; undefined for a reading that read nothing. */
  | { readonly type: "subAgent"; readonly msg: SubAgentMsg | undefined }
  /** What the pictures' part of the program is sent; undefined for a reading of a frame that shows none. */
  | { readonly type: "images"; readonly msg: ImagesMsg | undefined }
  /** What the scroll's part of the program is sent: the rows read before a draw, a press of its button and what its commands answered. */
  | { readonly type: "scroll"; readonly msg: ScrollMsg }
  /**
   * What a tick's look read. It carries only what the host says now, since a tick that runs does not see the model change:
   * the update joins it with the model. It is the main area for the scroll's part, the focus and the panes for the pane's,
   * whether the last draw's words that move with the clock are not the ones that have a small view, the field for the
   * completion menu of a chat on screen, and what decides the agent's status once the chat is laid out.
   */
  | {
      readonly type: "look";
      readonly scroll: ScrollLook;
      readonly pane: PaneLook;
      readonly clocksDue: boolean;
      readonly field?: FieldNow;
      readonly agent?: AgentNow;
    }
  /** The reading of a chat off screen, taken at each draw: whether it is on screen, with the agent's status once it is. */
  | { readonly type: "screen"; readonly agent: AgentNow | undefined }
  /** Small views were made for words that move with the clock, which a draw is to mount in place of the words. */
  | { readonly type: "clocksMade" }
  /** What the person does on the rows of the conversation, a sub-agent's alike. */
  | { readonly type: "rows"; readonly msg: RowsMsg }
  /** What the pane's part of the program is sent: a "focus" command of the host and what its commands answered. */
  | { readonly type: "pane"; readonly msg: OwnPaneMsg }
  /** What is sent to the asks for the keyboard. */
  | { readonly type: "keyboard"; readonly msg: KeyboardMsg }
  /** The reading of what the drawing shows of the app, taken at each draw and sent when it differs from the last. */
  | { readonly type: "app"; readonly seen: AppSeen }
  /** What happened to the chat's place in the app, or what one of the app's commands answered. */
  | { readonly type: "appEvent"; readonly msg: AppMsg }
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
 * sub-agent's conversation by the list, what the request card asks of the terminal's screen, what the sub-agent's part asks, what
 * the pictures' part asks, what the scroll's part asks, what the pane's part asks, what the asks for the keyboard need,
 * the small views of the words that move with the clock or what the program asks of the app.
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
  | ImagesCommand
  | ScrollCommand
  | OwnPaneCommand
  | KeyboardCommand
  | ClocksCommand
  | AppCommand;

/** The model before the session has said anything. */
export const initialModel: Model = {
  session: { kind: "no-conversation" },
  seen: undefined,
  composer: initialComposer,
  request: initialRequest,
  pill: initialPill,
  subAgent: initialSubAgent,
  images: initialImages,
  scroll: initialScroll,
  ownPane: initialOwnPane,
  onScreen: true,
  // The opening's ask: the chat takes the keyboard once it first draws what holds it.
  keyboard: { asks: 1, due: 1, picked: false, endsAtAnotherPane: false },
  keyboardLanding: undefined,
  disclosure: new Disclosure(),
  terminal: undefined,
  app: {
    options: {},
    theme: {},
    zoom: 1,
    mono: "",
    row: undefined,
    agent: undefined,
    status: undefined,
    turns: { active: false, turn: undefined, seen: undefined },
  },
  lookedTurn: undefined,
  branch: null,
  macOS: false,
  laidOut: false,
  entered: false,
  agentPrograms: [],
  local: undefined,
  clocksMade: 0,
};
