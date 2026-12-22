// What the chat view's root program draws: the screen it was lent, drawing the state the session last reported. The drawing
// itself is the screen's, so the view needs only the shape of what it was lent.
import type { Element } from "gpui-kit";
import type { SessionState } from "#chat-view/session.ts";
import type { ComposerModel, ComposerMsg } from "#ui/composer/model.ts";
import type { Model, Msg } from "#ui/conversation/model.ts";
import type { ImagesModel, ImagesMsg } from "#ui/images/model.ts";
import type { PillMark } from "#ui/pill/model.ts";
import type { RequestModel, RequestMsg } from "#ui/request/model.ts";
import type { SubAgentModel, SubAgentMsg } from "#ui/sub-agent/model.ts";

/** One child of the program as the screen is lent it: its part of the model and the way to send it a message. */
export type Lent<ChildModel, ChildMsg> = { readonly model: ChildModel; readonly send: (msg: ChildMsg) => void };

/**
 * The parts of the program's model the screen draws besides the session's state: the input card's, the request card's,
 * the sub-agent's and the pictures', each with the way to send it a message, and the running pill's mark and what the
 * drawing shows of the app, which take none.
 */
export type LentParts = {
  readonly composer: Lent<ComposerModel, ComposerMsg>;
  readonly request: Lent<RequestModel, RequestMsg>;
  readonly pill: PillMark;
  readonly subAgent: Lent<SubAgentModel, SubAgentMsg>;
  readonly images: Lent<ImagesModel, ImagesMsg>;
  readonly app: Pick<Model, "terminal" | "app" | "branch" | "macOS">;
};

/** The retained host objects the root program draws through: the screen, which draws a state of the session with those parts. */
export type ScreenHandles = {
  readonly screen: { draw(session: SessionState, parts: LentParts): Element };
};

/**
 * Draws the conversation the model holds.
 *
 * @param {Model} model - The state the session last reported.
 * @param {ScreenHandles} handles - The screen that draws it.
 * @param {(msg: Msg) => void} dispatch - Sends a message to the program, which the messages of the lent parts travel through.
 * @returns {Element} The chat's root element.
 */
export const conversationView = (model: Model, handles: ScreenHandles, dispatch: (msg: Msg) => void): Element =>
  handles.screen.draw(model.session, {
    composer: { model: model.composer, send: (msg) => dispatch({ type: "composer", msg }) },
    request: { model: model.request, send: (msg) => dispatch({ type: "request", msg }) },
    pill: model.pill.mark,
    subAgent: { model: model.subAgent, send: (msg) => dispatch({ type: "subAgent", msg }) },
    images: { model: model.images, send: (msg) => dispatch({ type: "images", msg }) },
    app: model,
  });
