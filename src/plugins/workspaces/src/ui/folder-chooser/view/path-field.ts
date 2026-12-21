// The path field on the kit's retained text state, and the handles the chooser's view keeps. This is where the kit's `InputState`
// is made: the role gives it to the program, so the program and its tests never load the kit's field.
import type { AsyncContext } from "gpui-kit";
import { Input, InputState } from "gpui-base";
import { START_FOLDER } from "../model.ts";
import type { FieldEvents } from "../field.ts";
import type { ChooserHandles } from "../view.ts";

/**
 * Makes the path field, holding the start folder selected and with the keyboard, and the focus handle of the dialog's frame.
 *
 * @param {AsyncContext} cx - The root context the host gave the view's `init`.
 * @returns {ChooserHandles} The handles of the view.
 */
export function makeHandles(cx: AsyncContext): ChooserHandles {
  const state = InputState.new({ value: START_FOLDER });
  state.set_selected_range({ start: 0, end: START_FOLDER.length });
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
      set: (text) => state.set_value(text),
      focus: () => state.focus(),
      listen: (listener) => {
        events = listener;
        return () => {
          events = undefined;
        };
      },
      element: () => Input.new(state),
    },
  };
}
