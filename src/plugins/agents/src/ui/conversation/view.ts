// What the chat view's root program draws: the screen it was lent, drawing the state the session last reported. The drawing
// itself is the screen's, so the view needs only the shape of what it was lent.
import type { Element } from "gpui-kit";
import type { SessionState } from "#chat-view/session.ts";
import type { ComposerModel, ComposerMsg } from "#ui/composer/model.ts";
import type { Model, Msg } from "#ui/conversation/model.ts";

/**
 * The retained host objects the root program draws through: the screen, which draws a state of the session and the
 * composer's model, and is lent the way to send the input card's messages to the program.
 */
export type ScreenHandles = {
  readonly screen: {
    draw(session: SessionState, composer: ComposerModel, send: (msg: ComposerMsg) => void): Element;
  };
};

/**
 * Draws the conversation the model holds.
 *
 * @param {Model} model - The state the session last reported.
 * @param {ScreenHandles} handles - The screen that draws it.
 * @param {(msg: Msg) => void} dispatch - Sends a message to the program, which the card's messages travel through.
 * @returns {Element} The chat's root element.
 */
export const conversationView = (model: Model, handles: ScreenHandles, dispatch: (msg: Msg) => void): Element =>
  handles.screen.draw(model.session, model.composer, (msg) => dispatch({ type: "composer", msg }));
