// The chat view's root program: the session's changes arrive as the source `session`, the shared composer's as the source
// `composer`, the composer's text field's events as the source `field`, what the chat sees and what its field holds are read
// at each draw, and the screen it was lent draws the state the session last reported.
import { reading, type Program, type SourceSub } from "@herdr-ade/view-program";
import type { FieldSeen } from "#ui/composer/model.ts";
import { initialModel, type Command, type Model, type Msg, type Seen } from "#ui/conversation/model.ts";
import { update } from "#ui/conversation/update.ts";
import { conversationView, type ScreenHandles } from "#ui/conversation/view.ts";

/**
 * What the host lends the program: a way to look at what the chat sees and at what its field holds, and the sources of
 * the session's, the composer's and the field's messages.
 */
export type ConversationHost = {
  /** Reads the terminal shown, the terminals open and whether the session is due, from Herdr, now. */
  readonly seen: () => Seen;
  /** Reads what decides the field's text, placeholder and keyboard, and what the field is now. */
  readonly fieldSeen: () => FieldSeen;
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
  return {
    init: () => [initialModel, []],
    update,
    view: (model, ctx) => conversationView(model, ctx.handles, ctx.dispatch),
    subscriptions: () => [
      host.session,
      host.composer,
      host.field,
      reading("seen", host.seen, (seen): Msg => ({ type: "seen", seen })),
      reading("fieldSeen", host.fieldSeen, (seen): Msg => ({ type: "composer", msg: { type: "fieldSeen", seen } })),
    ],
    handles: () => handles,
  };
}
