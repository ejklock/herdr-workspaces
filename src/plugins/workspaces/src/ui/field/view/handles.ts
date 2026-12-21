// The text field on the kit's retained text state, and the handles a view with a field keeps. This is the one place that makes
// the kit's `InputState`; the dialogs and the folder chooser reach it only through the port in `../field.ts`.
import type { AsyncContext, Element, FocusHandle } from "gpui-kit";
import { Input, InputState } from "gpui-base";
import type { FieldEvents, TextField } from "../field.ts";

/** What a view with a text field keeps for its life: the focus handle of its frame, and the field with the element that draws it. */
export type FieldHandles = {
  /** The target the view's frame tracks, so a key pressed in the field reaches the frame's handler. */
  readonly frame: FocusHandle;
  readonly field: TextField & { readonly element: () => Element };
};

/**
 * Makes a text field holding `text` selected, so typing replaces it, with the keyboard, and the focus handle of the view's frame.
 *
 * @param {AsyncContext} cx - The root context the host gave the view's `init`.
 * @param {string} text - What the field starts with.
 * @returns {FieldHandles} The handles of the view.
 */
export function makeFieldHandles(cx: AsyncContext, text: string): FieldHandles {
  const state = InputState.new({ value: text });
  if (text) state.set_selected_range({ start: 0, end: text.length });
  state.focus();
  // The kit offers no way to remove a handler, so the handlers stay and send to whoever listens now.
  let events: FieldEvents | undefined;
  state.on("change", () => events?.changed(state.value()));
  state.on("submit", () => events?.submitted());
  state.on("focus", () => events?.focused(true));
  state.on("blur", () => events?.focused(false));
  return {
    frame: cx.focus_handle(),
    field: {
      set: (next) => state.set_value(next),
      focus: () => state.focus(),
      listen: (listener) => {
        events = listener;
        return () => {
          if (events === listener) events = undefined;
        };
      },
      element: () => Input.new(state),
    },
  };
}
