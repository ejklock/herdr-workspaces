// The commit field on the kit's retained text state. This is the one place that makes the kit's `InputState`; the program reaches the
// field only through the port in `../ports.ts`.
import type { Element } from "gpui-kit";
import { Input, InputState } from "gpui-base";
import type { Colors } from "#list/view-kit.ts";
import type { FieldEvents, TextField } from "../ports.ts";

/** What the program keeps for its life besides what the list lends: the field the program hears, and the element that draws it. */
export type FieldHandles = {
  readonly field: TextField;
  /** Makes the element that draws the field. */
  readonly input: () => Element;
};

/** The retained handles of the view: the commit field, and the list's rows of inputs for a branch name and a stash message. */
export type ChangesHandles = FieldHandles & {
  /** The input rows the list draws above the sections while one is open; none while both are closed. */
  readonly inputRows: (colors: Colors) => Element | undefined;
};

/**
 * Makes the commit field.
 *
 * @returns {FieldHandles} The handles of the field.
 */
export function makeChangesHandles(): FieldHandles {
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
