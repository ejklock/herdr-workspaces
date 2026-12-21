// The composer's text field on the kit's retained multi-line state. This is the one place that makes the kit's `TextareaState`
// for the input card; the program reaches it only through the port in `../field.ts`.
import { TextareaState } from "gpui-base";
import type { ComposerField, FieldEvents } from "../field.ts";

/** The composer's field with the kit's state behind it, which the card draws and the completion menu and the history read. */
export type ComposerFieldHandle = ComposerField & {
  /** The kit's state of the field in use now; another one after the field was made again. */
  readonly state: () => TextareaState;
  /** Frees the field in use. */
  readonly release: () => void;
};

/**
 * Makes the field of the input card: one row that grows with its text up to `maxRows`, empty and holding no terminal's
 * draft until it is filled.
 *
 * @param {string} placeholder - What the field says while it is empty. Herdr gives a field its placeholder only when it is made, so another text means another field.
 * @param {number} maxRows - The most rows the field grows to before it scrolls.
 * @returns {ComposerFieldHandle} The handle, which sends the events of every field it makes to whoever listens.
 */
export function makeComposerField(placeholder: string, maxRows: number): ComposerFieldHandle {
  // The kit offers no way to remove a handler, so the handlers stay and send to whoever listens now.
  let events: FieldEvents | undefined;
  let holds: string | undefined;
  let says = placeholder;
  // Whether the field in use has the keyboard now: as its own focus and blur events last said, or as a remake that gave it
  // the keyboard did, until its focus event, which Herdr may send a frame later. What the program was told may be a frame behind.
  let holdsKeyboard = false;

  const make = (text: string): TextareaState => {
    const made = TextareaState.new({ placeholder: text });
    made.set_auto_grow(1, maxRows);
    // A field that was replaced can still be told it gained or lost the keyboard; that is no news of the field in use.
    made.on("focus", () => {
      if (made !== state) return;
      holdsKeyboard = true;
      events?.focused(true);
    });
    made.on("blur", () => {
      if (made !== state) return;
      holdsKeyboard = false;
      events?.focused(false);
    });
    made.on("change", () => events?.changed(made.value()));
    made.on("submit", (event) => events?.submitted(event.shift === true, made.value()));
    made.on("paste_other", () => events?.pastedOther());
    return made;
  };
  let state = make(placeholder);

  return {
    state: () => state,
    release: () => void state.release(),
    holds: () => holds,
    value: () => state.value(),
    placeholder: () => says,
    fill: (terminal, text) => {
      holds = terminal;
      state.set_value(text);
    },
    caret: () => {
      const range = state.selected_range();
      return range.start === range.end ? range.end : 0;
    },
    set: (text, caret) => {
      state.set_value(text);
      if (caret !== undefined) state.set_selected_range({ start: caret, end: caret });
    },
    placeCaret: (caret) => state.set_selected_range({ start: caret, end: caret }),
    focus: () => state.focus(),
    remake: (next, focused) => {
      // The keyboard is passed on only if the field still has it: `focused` is what the program last heard, and the keyboard
      // may have gone to another element since.
      const keyboard = focused && holdsKeyboard;
      says = next;
      state.release();
      state = make(next);
      // The new field holds the keyboard from the moment it is given it, so a remake before its focus event passes it on.
      holdsKeyboard = keyboard;
      if (keyboard) state.focus();
    },
    listen: (listener) => {
      events = listener;
      return () => {
        events = undefined;
      };
    },
  };
}
