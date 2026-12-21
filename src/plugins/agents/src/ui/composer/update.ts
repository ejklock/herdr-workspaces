// The composer's part of the program: which command each action of the card asks for, under its guard. The model only
// counts the store's changes, since the store keeps every draft, file and queue and the card reads it at each draw.
import { sessionKey, type Shown } from "#chat-view/pending.ts";
import type { SessionState } from "#chat-view/session.ts";
import type { ComposerCommand, ComposerModel, ComposerMsg } from "#ui/composer/model.ts";

type Step = readonly [ComposerModel, readonly ComposerCommand[]];
type Conversation = Extract<SessionState, { kind: "conversation" }>;
type Sending = Extract<ComposerMsg, { type: "press" | "sendAnyway" | "submit" | "submitOther" }>;

/** What the chat shows, for the store to keep a message it sends as pending until the transcript holds it. */
const shownOf = (conversation: Conversation): Shown => ({
  session: sessionKey(conversation.source),
  turns: conversation.turns,
});

/** The command of an action that sends the draft: the terminal and status at the press, and the session's shell prefix and shown turns. */
const sending = (msg: Sending & { terminal: string }, conversation: Conversation): ComposerCommand => ({
  type: `composer.${msg.type}` as const,
  terminal: msg.terminal,
  status: msg.status,
  shellPrefix: conversation.shellPrefix,
  shown: shownOf(conversation),
});

type Action = Exclude<ComposerMsg, { type: "changed" }>;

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
 * The model after one message of the card and the commands it asks for. A change of the store is a new model, so the card
 * is drawn again; an action leaves the model as it is and asks for its command, which the store answers with a change.
 *
 * @param {ComposerModel} model - The model before the message.
 * @param {ComposerMsg} msg - What the card sent.
 * @param {SessionState} parent - The session's state, which a send takes the shell prefix and the shown turns from.
 * @returns {readonly [ComposerModel, readonly ComposerCommand[]]} The model, the same object when nothing is to be drawn, and the commands to run after the draw.
 */
export function updateComposer(model: ComposerModel, msg: ComposerMsg, parent: SessionState): Step {
  if (msg.type === "changed") return [{ changes: model.changes + 1 }, []];
  const command = commandFor(msg, parent);
  return [model, command === undefined ? [] : [command]];
}
