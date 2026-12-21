// What the Changes list keeps of the kit for its life: the commit field and the two input rows' fields on the kit's retained text
// state, the focus target of the frame the keyboard rests on, and the clipboard. This is the one place that makes them; the program
// reaches them only through the ports in `../ports.ts`.
import type { AsyncContext, Element, FocusHandle } from "gpui-kit";
import { Input, InputState } from "gpui-base";
import type { RowId } from "../model.ts";
import type { FieldEvents, Ports, TextField } from "../ports.ts";

/** What the view draws from: the ports the program uses, with the elements that draw the fields and the frame's focus target. */
export type ChangesHandles = Omit<Ports, "frame"> & {
  /** The frame that tracks the keyboard's focus; the view draws it as the window's root. */
  readonly frame: FocusHandle;
  /** Makes the element that draws the commit field. */
  readonly input: () => Element;
  /** Makes the element that draws an input row's field. */
  readonly rowInput: (row: RowId) => Element;
};

/** A text field on the kit's retained state, with the element that draws it. */
type Field = { readonly field: TextField; readonly input: () => Element };

/** Makes a field that sends its events to whoever listens now. */
function makeField(placeholder: string): Field {
  const state = InputState.new({ placeholder });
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
      focus: () => state.focus(),
    },
    input: () => Input.new(state),
  };
}

/**
 * Makes what the view keeps for its life.
 *
 * @param {AsyncContext} cx - The root context the host gave the view's `init`.
 * @returns {ChangesHandles} The fields, the frame's focus target and the clipboard.
 */
export function makeChangesHandles(cx: AsyncContext): ChangesHandles {
  const commit = makeField("Commit message");
  const name = makeField("New branch name");
  const stash = makeField("Stash message (optional)");
  const inputs = { name: name.input, stash: stash.input };
  return {
    field: commit.field,
    input: commit.input,
    rows: { name: name.field, stash: stash.field },
    rowInput: (row) => inputs[row](),
    frame: cx.focus_handle(),
    copy: (text) => cx.write_to_clipboard(text),
  };
}
