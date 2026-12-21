// The chat view's root program: the session's changes arrive as the source `session`, what the chat sees is read at each
// draw, and the screen it was lent draws the state the session last reported.
import { reading, type Program, type SourceSub } from "@herdr-ade/view-program";
import { initialModel, type Command, type Model, type Msg, type Seen } from "#ui/conversation/model.ts";
import { update } from "#ui/conversation/update.ts";
import { conversationView, type ScreenHandles } from "#ui/conversation/view.ts";

/** What the host lends the program: a way to look at what the chat sees, and the source of the session's changes. */
export type ConversationHost = {
  /** Reads the terminal shown, the terminals open and whether the session is due, from Herdr, now. */
  readonly seen: () => Seen;
  readonly session: SourceSub<Msg>;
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
    view: (model, ctx) => conversationView(model, ctx.handles),
    subscriptions: () => [host.session, reading("seen", host.seen, (seen): Msg => ({ type: "seen", seen }))],
    handles: () => handles,
  };
}
