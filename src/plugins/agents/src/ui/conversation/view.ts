// What the chat view's root program draws: the screen it was lent, drawing the state the session last reported. The drawing
// itself is the screen's, so the view needs only the shape of what it was lent.
import type { Element } from "gpui-kit";
import type { SessionState } from "#chat-view/session.ts";
import type { Model } from "#ui/conversation/model.ts";

/** The retained host objects the root program draws through: the screen, which draws a state of the session. */
export type ScreenHandles = { readonly screen: { draw(session: SessionState): Element } };

/**
 * Draws the conversation the model holds.
 *
 * @param {Model} model - The state the session last reported.
 * @param {ScreenHandles} handles - The screen that draws it.
 * @returns {Element} The chat's root element.
 */
export const conversationView = (model: Model, handles: ScreenHandles): Element => handles.screen.draw(model.session);
