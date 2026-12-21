// What the chat view's root program draws: the screen it was lent, drawing the state the session last reported. The drawing
// itself is the screen's, so the view needs only the shape of what it was lent.
import type { Element } from "gpui-kit";
import type { SessionState } from "#chat-view/session.ts";
import type { ComposerModel, ComposerMsg } from "#ui/composer/model.ts";
import type { Model, Msg } from "#ui/conversation/model.ts";
import type { RequestModel, RequestMsg } from "#ui/request/model.ts";

/** One child of the program as the screen is lent it: its part of the model and the way to send it a message. */
export type Lent<ChildModel, ChildMsg> = { readonly model: ChildModel; readonly send: (msg: ChildMsg) => void };

/**
 * The retained host objects the root program draws through: the screen, which draws a state of the session with the
 * composer's model and the request card's, and is lent the way to send each of the two its messages.
 */
export type ScreenHandles = {
  readonly screen: {
    draw(
      session: SessionState,
      composer: Lent<ComposerModel, ComposerMsg>,
      request: Lent<RequestModel, RequestMsg>,
    ): Element;
  };
};

/**
 * Draws the conversation the model holds.
 *
 * @param {Model} model - The state the session last reported.
 * @param {ScreenHandles} handles - The screen that draws it.
 * @param {(msg: Msg) => void} dispatch - Sends a message to the program, which the messages of the two cards travel through.
 * @returns {Element} The chat's root element.
 */
export const conversationView = (model: Model, handles: ScreenHandles, dispatch: (msg: Msg) => void): Element =>
  handles.screen.draw(
    model.session,
    { model: model.composer, send: (msg) => dispatch({ type: "composer", msg }) },
    { model: model.request, send: (msg) => dispatch({ type: "request", msg }) },
  );
