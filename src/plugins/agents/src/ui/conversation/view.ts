// What the chat view's root program draws: the screen it was lent, drawing the model, after the frame it was lent took
// that model for the code that runs until the next draw.
import type { Element, FocusHandle } from "gpui-kit";
import type { TextareaState } from "gpui-base";
import type { ComposerFieldHandle } from "#ui/composer/view/handles.ts";
import type { DrawnFrame } from "#ui/conversation/drawn-frame.ts";
import type { Model, Msg } from "#ui/conversation/model.ts";

/**
 * The places the chat's keyboard can be, made by the view that mounts the program, which releases them as it closes: the
 * input card's field, the handles of the completion menu's wrapper, of a sub-agent's view in place of the pane and of the
 * request card, and the field for the person's own words.
 */
export type KeyboardHandles = {
  readonly field: ComposerFieldHandle;
  readonly menu: FocusHandle;
  readonly pane: FocusHandle;
  readonly request: FocusHandle;
  readonly ownField: TextareaState;
};

/** The retained objects the root program draws through: the frame drawn last, and the screen, which draws a model. */
export type ScreenHandles = {
  readonly frame: Pick<DrawnFrame, "begin">;
  readonly screen: { draw(model: Model): Element };
};

/**
 * Draws the conversation the model holds.
 *
 * @param {Model} model - What is drawn.
 * @param {ScreenHandles} handles - The frame that takes it and the screen that draws it.
 * @param {(msg: Msg) => void} dispatch - Sends a message to the program, which the presses of the frame travel through.
 * @returns {Element} The chat's root element.
 */
export function conversationView(model: Model, handles: ScreenHandles, dispatch: (msg: Msg) => void): Element {
  handles.frame.begin(model, dispatch);
  return handles.screen.draw(model);
}
