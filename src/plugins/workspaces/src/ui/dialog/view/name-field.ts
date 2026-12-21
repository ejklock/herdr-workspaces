// The name field of the dialogs: the retained text state and focus handle a view draws, made once when the view starts. Its
// events cannot reach `update` from here, so each leaves what happened in `seen` and asks the host for a draw; the program
// reads `seen` and the field's text as subscriptions on that draw.
import type { AsyncContext, FocusHandle } from "gpui-kit";
import { InputState } from "gpui-base";

/** What the field's events leave for the program's readings. */
export type FieldEvents = {
  /** Whether the field holds the keyboard. */
  focused: boolean;
  /** How many times Enter was pressed in the field. */
  submits: number;
};

/** The retained host objects of a dialog with a name field. */
export type NameField = {
  readonly input: InputState;
  /** The target the dialog's frame tracks, so a key pressed in the field reaches the frame's handler. */
  readonly frame: FocusHandle;
  readonly seen: FieldEvents;
};

/**
 * Makes the field with the text it starts with (selected, so typing replaces it) and gives it the keyboard.
 *
 * @param {AsyncContext} cx - The root context the host gave the view.
 * @param {string} text - The text the field starts with.
 * @returns {NameField} The field and its handle.
 */
export function makeNameField(cx: AsyncContext, text: string): NameField {
  const seen: FieldEvents = { focused: true, submits: 0 };
  const input = InputState.new({ value: text });
  if (text) input.set_selected_range({ start: 0, end: text.length });
  input.on("change", (_event, here) => here.notify());
  input.on("submit", (_event, here) => {
    seen.submits += 1;
    here.notify();
  });
  input.on("focus", (_event, here) => {
    seen.focused = true;
    here.notify();
  });
  input.on("blur", (_event, here) => {
    seen.focused = false;
    here.notify();
  });
  input.focus();
  return { input, frame: cx.focus_handle(), seen };
}
