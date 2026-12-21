// The input card's actions as data: the messages the card and its text field send, the commands they ask for (a method of
// the shared composer, or something done to the field), and the model that tells the root program the composer changed.
// Pure: it imports no Herdr and no kit.
import type { CommandsAnswer, FilesAnswer } from "@herdr-ade/agent-port";
import type { Button, SendMode } from "#ui/composer/store.ts";
import type { Shown } from "#chat-view/pending.ts";
import type { Status } from "#chat-view/state.ts";
import type { Browse, HistoryKey } from "#ui/composer/input-history.ts";
import { initialMenu, type MenuKey, type MenuModel, type ReadTicket } from "#ui/composer/menu.ts";
import type { ListKey } from "#chat-view/subagent-keys.ts";

/**
 * What the program holds of the composer: the completion menu, where the arrows stand among the sent messages for each
 * terminal, and nothing else the card draws of its own, since the composer's own store keeps every draft, file and queue
 * and the card reads it at each draw. A change of the store, or of what the field holds, is a new model, so that each one
 * is drawn once.
 */
export type ComposerModel = {
  /** How many changes of the store and of the field's text the program has seen. */
  readonly changes: number;
  /** True from a press of a send until the store reports its next change: the card's Send is off meanwhile, and another send is dropped. */
  readonly pressed: boolean;
  /** Whether the field has the keyboard, so a field made anew for another placeholder takes it back. */
  readonly focused: boolean;
  /** What the slash and the at sign complete: the rows, the highlight and the lists read for each terminal. */
  readonly menu: MenuModel;
  /**
   * Where ↑ and ↓ stand among the sent messages, by the terminal whose draft the field held when the arrow brought a
   * message back. An entry holds only while the field shows the message it brought; it is dropped once the person edits it.
   */
  readonly browsing: ReadonlyMap<string, Browse>;
};

/** The composer before the store reported anything, before the field had the keyboard, with the menu closed and no arrow pressed. */
export const initialComposer: ComposerModel = {
  changes: 0,
  pressed: false,
  focused: false,
  menu: initialMenu,
  browsing: new Map(),
};

/**
 * Where the arrows stand for a terminal.
 *
 * @param {ComposerModel} model - The composer.
 * @param {string | undefined} terminal - The terminal whose browsing is asked for.
 * @returns {Browse} The browsing; undefined while the person is not browsing there.
 */
export const browseOf = (model: ComposerModel, terminal: string | undefined): Browse =>
  terminal === undefined ? undefined : model.browsing.get(terminal);

/**
 * What the menu follows, as it was when a message was sent: the terminal the menu follows, the text in the field, the
 * caret's offset in it and the time, which the lists' freshness is told by.
 */
export type MenuSeen = {
  /** The terminal whose draft the field holds while the chat draws its conversation; undefined otherwise, and the menu is closed. */
  readonly terminal: string | undefined;
  /** The text the menu follows: what the field holds, empty while a shell command is typed. The follow reads a message the arrows brought back, shown unchanged, as empty. */
  readonly draft: string;
  /** The caret's offset in the field's text, in UTF-16 units; 0 while a selection is held. */
  readonly caret: number;
  /** The time, in milliseconds. */
  readonly now: number;
};

/**
 * What the chat reads of the field and of what decides its terminal, its placeholder and its keyboard, at each draw. The
 * text the field holds is not asked for here: it takes the store's draft when the store reports a change.
 */
export type FieldSeen = {
  /** The terminal the chat shows; undefined while it is not laid out or the app lists none. */
  readonly shown: string | undefined;
  /** Whether the session draws a conversation, which the keyboard and the placeholder wait for. */
  readonly conversation: boolean;
  /** Whether the chat asks for the field to take the keyboard. */
  readonly keyboard: boolean;
  /** What the empty field should say now; undefined while the card has no state to say it for. */
  readonly placeholder: string | undefined;
  /** What the field is now. */
  readonly field: {
    /** The terminal whose draft the field holds; undefined until it was filled once. */
    readonly terminal: string | undefined;
    readonly text: string;
    /** What the field says while empty, as it was made. */
    readonly placeholder: string;
  };
};

/** The terminal an action acts on, as the card names it at the press: undefined while the card acts for none. */
type Terminal = { readonly terminal: string | undefined };

/** A terminal and the agent's status there, both read at the press. */
type Target = Terminal & { readonly status: Status | undefined };

/** A press of the card: the target, the text the field held and the button the card showed at the press. */
type Press = Target & { readonly text: string; readonly button: Button };

/**
 * What an arrow or a key of the list read of the field and of the conversation at the press: the terminal the card acts
 * for, the field's text and its selection, in UTF-16 units, and the messages the arrows can bring back, newest first.
 */
export type HistoryReading = {
  readonly terminal: string | undefined;
  readonly text: string;
  readonly selection: { readonly start: number; readonly end: number };
  readonly sent: readonly string[];
};

/** What reaches the composer's part of the program. */
export type ComposerMsg =
  /** The store reported a change, or an action finished that the store reports none for: the card is drawn again. */
  | { readonly type: "changed" }
  /** The field's text changed, as the field holding the draft of `terminal` heard it: the card is drawn again, a browsing the edit ends is dropped, and the menu follows what the field holds now. */
  | {
      readonly type: "fieldChanged";
      readonly terminal: string | undefined;
      readonly text: string;
      readonly menu: MenuSeen;
    }
  /** Enter in the field, with the text it held and what the menu follows; Shift and Enter breaks the line and sends nothing. */
  | {
      readonly type: "fieldSubmitted";
      readonly shift: boolean;
      readonly text: string;
      readonly menu: MenuSeen;
    }
  /** The menu follows what the field holds now: sent on each tick of the follow and after a change nobody else reports. */
  | { readonly type: "menuFollow"; readonly seen: MenuSeen }
  /** A key the menu may take before the text box: with the text the field held, which a send carries when the menu leaves Enter. */
  | { readonly type: "menuKey"; readonly key: MenuKey; readonly text: string; readonly seen: MenuSeen }
  /** A click on the row drawn at the index among the rows in view. */
  | { readonly type: "menuRow"; readonly index: number }
  /** A list read ended, with its answer and the time it came. */
  | {
      readonly type: "menuAnswered";
      readonly ticket: ReadTicket;
      readonly answer: CommandsAnswer | FilesAnswer;
      readonly now: number;
    }
  /** A pick was asked of the field and ended: written (landed) or dropped, with what the menu follows after it. */
  | { readonly type: "menuPicked"; readonly landed: boolean; readonly seen: MenuSeen }
  /** The terminals the app still has, so that the menu forgets what it read for the others. */
  | { readonly type: "menuRetain"; readonly terminals: readonly string[] }
  /** ↑ or ↓ in the field while it takes them for the sent messages. */
  | ({ readonly type: "historyKey"; readonly key: HistoryKey } & HistoryReading)
  /** One of the list's keys in the empty field, with the entry the list had highlighted at the press: ↑ brings back a sent message while none is highlighted. */
  | ({
      readonly type: "listKey";
      readonly key: ListKey;
      readonly highlighted: string | undefined;
    } & HistoryReading)
  /** A message was asked of the field and ended: written (landed) or dropped, with the browsing that came before, and what the menu follows after it. */
  | {
      readonly type: "historyRecalled";
      readonly terminal: string;
      readonly landed: boolean;
      readonly before: Browse;
      readonly seen: MenuSeen;
    }
  /** A caret was placed in the field and the card is drawn again, with what the menu follows after it. */
  | { readonly type: "historyPlaced"; readonly seen: MenuSeen }
  /** The field gained or lost the keyboard. */
  | { readonly type: "fieldFocused"; readonly focused: boolean }
  /** What the chat read of the field changed. */
  | { readonly type: "fieldSeen"; readonly seen: FieldSeen }
  /** The card's Send or Stop button. */
  | ({ readonly type: "press" } & Press)
  /** The notice's action: send although the terminal's prompt holds text. */
  | ({ readonly type: "sendAnyway" } & Press)
  /** Enter in the field: send, never stop. */
  | ({ readonly type: "submit" } & Press)
  /** Cmd or Ctrl and Enter in the field: the send Enter does not do. */
  | ({ readonly type: "submitOther" } & Press)
  /** A queued row's Send now. */
  | ({ readonly type: "sendQueuedNow"; readonly id: number } & Target)
  /** Esc on a working agent. */
  | ({ readonly type: "interrupt" } & Target)
  /** A paste that held no text. */
  | ({ readonly type: "pasteWithoutText" } & Terminal)
  /** A side of the Steer and Queue switch. */
  | ({ readonly type: "setMode"; readonly mode: SendMode } & Terminal)
  /** A queued row's Edit. */
  | ({ readonly type: "editQueued"; readonly id: number } & Terminal)
  /** A queued row's Remove. */
  | ({ readonly type: "removeQueued"; readonly id: number } & Terminal)
  /** The attach button. */
  | ({ readonly type: "choose" } & Terminal)
  /** Files dropped on the card. */
  | ({ readonly type: "drop"; readonly paths: readonly string[] } & Terminal)
  /** A chip's x. */
  | ({ readonly type: "detach"; readonly path: string } & Terminal);

/** What a command that sends carries from the session at the press. */
type Sending = {
  readonly terminal: string;
  readonly status: Status | undefined;
  /** What the field held at the press, which the store acts on only while it is the terminal's draft. */
  readonly text: string;
  /** The button the card showed at the press, which the store acts on only while its own card shows it. */
  readonly button: Button;
  /** What the agent expects before a message that is a shell command. */
  readonly shellPrefix: string;
  /** What the chat showed at the press, which the store keeps a sent message as pending against. */
  readonly shown: Shown;
};

/**
 * What the composer's part of the program asks of the host's store: each command starts one method of the shared
 * composer. The names are prefixed so that no command of another part of the program shares one.
 */
export type ComposerCommand =
  | ({ readonly type: "composer.press" } & Sending)
  | ({ readonly type: "composer.sendAnyway" } & Sending)
  | ({ readonly type: "composer.submit" } & Sending)
  | ({ readonly type: "composer.submitOther" } & Sending)
  | {
      readonly type: "composer.sendQueuedNow";
      readonly terminal: string;
      readonly id: number;
      readonly status: Status | undefined;
      readonly shown: Shown;
    }
  | { readonly type: "composer.interrupt"; readonly terminal: string; readonly status: Status | undefined }
  | { readonly type: "composer.pasteWithoutText"; readonly terminal: string }
  | { readonly type: "composer.setMode"; readonly terminal: string; readonly mode: SendMode }
  | { readonly type: "composer.editQueued"; readonly terminal: string; readonly id: number }
  | { readonly type: "composer.removeQueued"; readonly terminal: string; readonly id: number }
  | { readonly type: "composer.choose"; readonly terminal: string }
  | { readonly type: "composer.drop"; readonly terminal: string; readonly paths: readonly string[] }
  | { readonly type: "composer.detach"; readonly terminal: string; readonly path: string };

/** What the composer's part of the program asks of the text field and of what draws around it. */
export type FieldCommand =
  /** Makes the field the terminal's, holding the draft the store keeps for it. */
  | { readonly type: "composer.fillField"; readonly terminal: string }
  /** Makes the empty field again, for the placeholder it was not made with. */
  | { readonly type: "composer.remakeField"; readonly placeholder: string; readonly focus: boolean }
  /** Gives the keyboard to what holds it now: the field, or the view while it shows no field. */
  | { readonly type: "composer.takeKeyboard" }
  /** Enter that the completion menu left to the card: it sends the text the field held. */
  | { readonly type: "composer.enterKey"; readonly text: string };

/** The composer after one message, and the commands to run after the draw that shows it. */
export type ComposerStep = readonly [
  ComposerModel,
  readonly (ComposerCommand | FieldCommand | MenuCommand | HistoryCommand)[],
];

/** What the composer's part of the program asks of the sent messages' arrows and of the list's keys. */
export type HistoryCommand =
  /**
   * Writes a message and its caret into the field of the terminal, keeps it as the terminal's draft and clears the list's
   * highlight, when the field still holds `from` there; answers `historyRecalled`, with `before`, the browsing the press replaced.
   */
  | {
      readonly type: "composer.recall";
      readonly terminal: string;
      readonly from: string;
      readonly text: string;
      readonly caret: number;
      readonly before: Browse;
    }
  /** Puts the caret in the field, with the text as it is; answers `historyPlaced`. */
  | { readonly type: "composer.placeCaret"; readonly caret: number }
  /** Runs a key of the list of sub-agents, which the screen still owns; answers that the card is drawn again. */
  | { readonly type: "composer.listKey"; readonly key: ListKey };

/** What the composer's part of the program asks of the completion menu's reads and of the field a pick is written into. */
export type MenuCommand =
  /** Reads the list the ticket asks for, and answers `menuAnswered` whatever the read comes to. */
  | { readonly type: "composer.readList"; readonly ticket: ReadTicket }
  /** Writes a picked draft and its caret into the field of the terminal, when the field still holds `from` there; answers `menuPicked`. */
  | {
      readonly type: "composer.pickRow";
      readonly terminal: string;
      readonly from: string;
      readonly text: string;
      readonly caret: number;
    };
