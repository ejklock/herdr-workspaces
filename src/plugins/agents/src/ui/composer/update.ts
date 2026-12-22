// The composer's part of the program: which command each action of the card or its field asks for, under its guard, and what
// the field needs once what the chat reads of it changes. The model counts the changes of the store and of the field's
// text, keeps whether a send was pressed and whether the field has the keyboard, and holds the completion menu, which
// `menu-update.ts` moves, where the arrows stand among the sent messages, which `history-update.ts` moves, and the entry of
// the list of sub-agents the keys highlighted and the time of the last Esc, which `list-update.ts` moves.
import { sessionKey, type Shown } from "#chat-view/pending.ts";
import type { SessionState } from "#chat-view/session.ts";
import { editedField, isHistoryMsg, updateHistory } from "#ui/composer/history-update.ts";
import { isListMsg, updateList, withoutHighlight } from "#ui/composer/list-update.ts";
import { followed, isMenuMsg, pressedKey, updateMenu } from "#ui/composer/menu-update.ts";
import type {
  ComposerCommand,
  ComposerModel,
  ComposerMsg,
  ComposerStep as Step,
  FieldCommand,
  FieldSeen,
} from "#ui/composer/model.ts";
type Conversation = Extract<SessionState, { kind: "conversation" }>;
type Sending = Extract<ComposerMsg, { type: "press" | "sendAnyway" | "submit" | "submitOther" }>;
type Action = Extract<ComposerMsg, { terminal: string | undefined }>;

/** The messages that send the draft, which switch the card's Send off until the store reports a change. */
const SENDS: ReadonlySet<ComposerMsg["type"]> = new Set(["press", "sendAnyway", "submit", "submitOther"]);

/** What the chat shows, for the store to keep a message it sends as pending until the transcript holds it. */
const shownOf = (conversation: Conversation): Shown => ({
  session: sessionKey(conversation.source),
  turns: conversation.turns,
  ...(conversation.askedAt === undefined ? {} : { askedAt: conversation.askedAt }),
});

/** The command of an action that sends the draft: the terminal, status, text and button at the press, and the session's shell prefix and shown turns. */
const sending = (msg: Sending & { terminal: string }, conversation: Conversation): ComposerCommand => ({
  type: `composer.${msg.type}` as const,
  terminal: msg.terminal,
  status: msg.status,
  text: msg.text,
  button: msg.button,
  shellPrefix: conversation.shellPrefix,
  shown: shownOf(conversation),
});

/** The command of an action that needs a conversation to be asked for; none for any other action. */
function inConversation(msg: Action, terminal: string, conversation: Conversation): ComposerCommand | undefined {
  switch (msg.type) {
    case "press":
    case "sendAnyway":
    case "submit":
    case "submitOther":
      return sending({ ...msg, terminal }, conversation);
    case "sendQueuedNow":
      return {
        type: "composer.sendQueuedNow",
        terminal,
        id: msg.id,
        status: msg.status,
        shown: shownOf(conversation),
      };
    case "pasteWithoutText":
      return { type: "composer.pasteWithoutText", terminal };
    default:
      return undefined;
  }
}

/** The command of an action that needs only a terminal; none for an action that needs a conversation too. */
function onTerminal(msg: Action, terminal: string): ComposerCommand | undefined {
  switch (msg.type) {
    case "setMode":
      return { type: "composer.setMode", terminal, mode: msg.mode };
    case "editQueued":
      return { type: "composer.editQueued", terminal, id: msg.id };
    case "removeQueued":
      return { type: "composer.removeQueued", terminal, id: msg.id };
    case "choose":
      return { type: "composer.choose", terminal };
    case "drop":
      return { type: "composer.drop", terminal, paths: msg.paths };
    case "detach":
      return { type: "composer.detach", terminal, path: msg.path };
    default:
      return undefined;
  }
}

/** The command an action asks for under its guard, or none: every action needs a terminal, and the ones that send also a conversation. */
function commandFor(msg: Action, parent: SessionState): ComposerCommand | undefined {
  const { terminal } = msg;
  if (terminal === undefined) return undefined;
  return (
    (parent.kind === "conversation" ? inConversation(msg, terminal, parent) : undefined) ?? onTerminal(msg, terminal)
  );
}

/**
 * What the field needs for what the chat reads of it. A field that is not the shown terminal's is filled with that
 * terminal's draft. An empty field made for another placeholder is made again only when it needs no fill and the keyboard
 * does not hold it back on a drawn conversation: a field made again while the keyboard is asked for, or given to the field
 * and not yet said by it to be there, would not get it, and both are followed by a new reading. A field whose text is not
 * its terminal's draft is left: it takes the draft when the store reports a change.
 *
 * @param {Extract<FieldMsg, { type: "fieldSeen" }>} msg - What the chat read, and whether the keyboard holds the remake.
 * @param {boolean} focused - Whether the field has the keyboard now, which a field made again takes back.
 * @returns {readonly FieldCommand[]} The commands, in the order to run.
 */
function fieldCommands(
  { seen, keyboardDue }: Extract<FieldMsg, { type: "fieldSeen" }>,
  focused: boolean,
): readonly FieldCommand[] {
  const fill = textCommands(seen);
  const keyboardOnItsWay = keyboardDue && seen.shown !== undefined && seen.conversation;
  return fill.length > 0 || keyboardOnItsWay ? fill : remakeCommands(seen, focused);
}

/** The command that fills the field with the draft of the terminal shown, when the field holds another's or none. */
function textCommands({ shown, field }: FieldSeen): readonly FieldCommand[] {
  if (shown !== undefined && field.terminal !== shown) return [{ type: "composer.fillField", terminal: shown }];
  return [];
}

/** The command that makes an empty field again for the placeholder wanted; none while it says it, holds text or none is wanted. */
function remakeCommands({ placeholder, field }: FieldSeen, focused: boolean): readonly FieldCommand[] {
  if (placeholder === undefined || placeholder === field.placeholder || field.text !== "") return [];
  return [{ type: "composer.remakeField", placeholder, focus: focused }];
}

/**
 * The model after one message of the card or its field and the commands it asks for. A change of the store clears the
 * press and is a new model, so the card is drawn again; so is a change of the field's text. An action asks for its
 * command, which the store answers with a change; a send also switches the card's Send off from the press, and a send
 * pressed again before the store's change is dropped, which is for the drawing: the store alone refuses a text it already
 * sent or queued, whatever reaches it. The completion menu follows what the field holds in the same update as the edit or
 * the submit that carries it, so Enter picks from the rows of what is typed now; an edit also ends a walk through the
 * sent messages that it leaves no message of, and a text that is not empty clears the list's highlight.
 *
 * @param {ComposerModel} model - The model before the message.
 * @param {ComposerMsg} msg - What the card or the field sent.
 * @param {SessionState} parent - The session's state, which a send takes the shell prefix and the shown turns from.
 * @returns {ComposerStep} The model, the same object when nothing is to be drawn, and the commands to run after the draw.
 */
export function updateComposer(model: ComposerModel, msg: ComposerMsg, parent: SessionState): Step {
  if (msg.type === "changed") return [{ ...model, changes: model.changes + 1, pressed: false }, []];
  if (isFieldMsg(msg)) return updateField(model, msg);
  if (isMenuMsg(msg)) return updateMenu(model, msg);
  if (isHistoryMsg(msg)) return updateHistory(model, msg);
  if (isListMsg(msg)) return updateList(model, msg);
  if (model.pressed && SENDS.has(msg.type)) return [model, []];
  const command = commandFor(msg, parent);
  if (command === undefined) return [model, []];
  return [SENDS.has(msg.type) ? { ...model, pressed: true } : model, [command]];
}

/** What the field tells the program. */
type FieldMsg = Extract<ComposerMsg, { type: "fieldChanged" | "fieldSubmitted" | "fieldFocused" | "fieldSeen" }>;

const isFieldMsg = (msg: ComposerMsg): msg is FieldMsg => msg.type.startsWith("field");

/** The model after one message of the field and the commands it asks for. */
function updateField(model: ComposerModel, msg: FieldMsg): Step {
  switch (msg.type) {
    case "fieldChanged": {
      const edited = editedField(model, msg.terminal, msg.text);
      const next = followed(msg.text === "" ? edited : withoutHighlight(edited), msg.menu);
      return [{ ...next.model, changes: next.model.changes + 1 }, next.reads];
    }
    case "fieldFocused":
      return [msg.focused === model.focused ? model : { ...model, focused: msg.focused }, []];
    case "fieldSubmitted": {
      const next = followed(model, msg.menu);
      if (msg.shift) return [next.model, next.reads];
      const [after, commands] = pressedKey(next.model, "enter", msg.text);
      return [after, [...next.reads, ...commands]];
    }
    case "fieldSeen":
      return [model, fieldCommands(msg, model.focused)];
  }
}
