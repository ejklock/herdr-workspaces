// The commit field on the kit's retained text state. This is the one place that makes the kit's `InputState`; the program reaches the
// field only through the port in `../ports.ts`.
import type { Element } from "gpui-kit";
import { Input, InputState } from "gpui-base";
import type { FieldEvents, TextField } from "../ports.ts";

/** What the column keeps for its life: the field the program hears, and the element that draws it. */
export type ChangesHandles = {
  readonly field: TextField;
  /** Makes the element that draws the field. */
  readonly input: () => Element;
};

/**
 * Makes the commit field.
 *
 * @returns {ChangesHandles} The handles of the view.
 */
export function makeChangesHandles(): ChangesHandles {
  const state = InputState.new({ placeholder: "Commit message" });
  // The kit offers no way to remove a handler, so the handlers stay and send to whoever listens now.
  let listener: FieldEvents | undefined;
  state.on("change", () => listener?.changed(state.value()));
  state.on("submit", () => listener?.submitted());
  state.on("focus", () => listener?.focused(true));
  state.on("blur", () => listener?.focused(false));
  return {
    field: {
      listen: (events) => {
        listener = events;
        return () => {
          if (listener === events) listener = undefined;
        };
      },
      set: (text) => state.set_value(text),
    },
    input: () => Input.new(state),
  };
}
