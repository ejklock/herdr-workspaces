// The composer's part of the program: which command each action of the card or its field asks for, under its guard, and what
// the field needs once what the chat reads of it changes. The model only counts the changes of the store and of the field's
// text, and keeps whether a send was pressed and whether the field has the keyboard.
import { sessionKey, type Shown } from "#chat-view/pending.ts";
import type { SessionState } from "#chat-view/session.ts";
import type { ComposerCommand, ComposerModel, ComposerMsg, FieldCommand, FieldSeen } from "#ui/composer/model.ts";

type Step = readonly [ComposerModel, readonly (ComposerCommand | FieldCommand)[]];
type Conversation = Extract<SessionState, { kind: "conversation" }>;
type Sending = Extract<ComposerMsg, { type: "press" | "sendAnyway" | "submit" | "submitOther" }>;
type Action = Extract<ComposerMsg, { terminal: string | undefined }>;

/** The messages that send the draft, which switch the card's Send off until the store reports a change. */
const SENDS: ReadonlySet<ComposerMsg["type"]> = new Set(["press", "sendAnyway", "submit", "submitOther"]);

/** What the chat shows, for the store to keep a message it sends as pending until the transcript holds it. */
const shownOf = (conversation: Conversation): Shown => ({
  session: sessionKey(conversation.source),
  turns: conversation.turns,
});

/** The command of an action that sends the draft: the terminal, status and text at the press, and the session's shell prefix and shown turns. */
const sending = (msg: Sending & { terminal: string }, conversation: Conversation): ComposerCommand => ({
  type: `composer.${msg.type}` as const,
  terminal: msg.terminal,
  status: msg.status,
  text: msg.text,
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
    case "interrupt":
      return { type: "composer.interrupt", terminal, status: msg.status };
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
 * terminal's draft, and one that differs from its terminal's draft takes the draft; either way the keyboard goes to what
 * holds it once the conversation is drawn. Only when none of that is asked, an empty field made for another placeholder is
 * made again: each of the others is answered by a new reading, so the placeholder waits for the keyboard the field gets.
 *
 * @param {FieldSeen} seen - What the chat read.
 * @param {boolean} focused - Whether the field has the keyboard now, which a field made again takes back.
 * @returns {readonly FieldCommand[]} The commands, in the order to run.
 */
function fieldCommands(seen: FieldSeen, focused: boolean): readonly FieldCommand[] {
  const commands: FieldCommand[] = [...textCommands(seen)];
  if (seen.shown !== undefined && seen.keyboard && seen.conversation) commands.push({ type: "composer.takeKeyboard" });
  return commands.length > 0 ? commands : remakeCommands(seen, focused);
}

/** The command that makes the field's text its terminal's draft: the fill for the terminal shown, or the draft the store now keeps. */
function textCommands({ shown, field }: FieldSeen): readonly FieldCommand[] {
  if (shown !== undefined && field.terminal !== shown) return [{ type: "composer.fillField", terminal: shown }];
  if (field.terminal !== undefined && field.text !== field.draft)
    return [{ type: "composer.takeDraft", terminal: field.terminal }];
  return [];
}

/** The command that makes an empty field again for the placeholder wanted; none while it says it, holds text or none is wanted. */
function remakeCommands({ placeholder, field }: FieldSeen, focused: boolean): readonly FieldCommand[] {
  if (placeholder === undefined || placeholder === field.placeholder || field.text !== "") return [];
  return [{ type: "composer.remakeField", placeholder, focus: focused }];
}

/** The model once a send was pressed: the card's Send is off, and a second press of the same change leaves it as it is. */
const pressedModel = (model: ComposerModel): ComposerModel => (model.pressed ? model : { ...model, pressed: true });

/**
 * The model after one message of the card or its field and the commands it asks for. A change of the store clears the
 * press and is a new model, so the card is drawn again; so is a change of the field's text. An action asks for its
 * command, which the store answers with a change; a send also switches the card's Send off from the press.
 *
 * @param {ComposerModel} model - The model before the message.
 * @param {ComposerMsg} msg - What the card or the field sent.
 * @param {SessionState} parent - The session's state, which a send takes the shell prefix and the shown turns from.
 * @returns {readonly [ComposerModel, readonly (ComposerCommand | FieldCommand)[]]} The model, the same object when nothing is to be drawn, and the commands to run after the draw.
 */
export function updateComposer(model: ComposerModel, msg: ComposerMsg, parent: SessionState): Step {
  if (msg.type === "changed") return [{ ...model, changes: model.changes + 1, pressed: false }, []];
  if (isFieldMsg(msg)) return updateField(model, msg);
  const command = commandFor(msg, parent);
  if (command === undefined) return [model, []];
  return [SENDS.has(msg.type) ? pressedModel(model) : model, [command]];
}

/** What the field tells the program. */
type FieldMsg = Extract<ComposerMsg, { type: "fieldChanged" | "fieldSubmitted" | "fieldFocused" | "fieldSeen" }>;

const isFieldMsg = (msg: ComposerMsg): msg is FieldMsg => msg.type.startsWith("field");

/** The model after one message of the field and the commands it asks for. */
function updateField(model: ComposerModel, msg: FieldMsg): Step {
  switch (msg.type) {
    case "fieldChanged":
      return [{ ...model, changes: model.changes + 1 }, []];
    case "fieldFocused":
      return [msg.focused === model.focused ? model : { ...model, focused: msg.focused }, []];
    case "fieldSubmitted":
      return [model, msg.shift ? [] : [{ type: "composer.enterKey", text: msg.text }]];
    case "fieldSeen":
      return [model, fieldCommands(msg.seen, model.focused)];
  }
}
