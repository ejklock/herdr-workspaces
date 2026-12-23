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
 * Whether the field in use has the keyboard now, through the fields made one after another: as its own focus and blur
 * events last said, or as a remake that gave it the keyboard did, until its focus event, which Herdr sends only after a
 * draw attached it. It is read as a remake runs, since the loop may hold that command for some frames after the draw
 * that asked for it.
 */
class FieldKeyboard {
  held = false;
  /** Whether the last remake's give still waits for the field's word. */
  unanswered = false;

  /** The field in use said that it gained or lost the keyboard. */
  said(held: boolean): void {
    this.held = held;
    this.unanswered = false;
  }

  /** The field in use was replaced: whether the new one is to be given the keyboard. */
  passOn(): boolean {
    this.unanswered = this.held;
    return this.held;
  }

  /** A give still unanswered is over: whether the field is to be given the keyboard again, which it is only `here`. */
  settle(here: boolean): boolean {
    if (!this.unanswered) return false;
    this.said(here);
    return here;
  }
}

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
  const keyboard = new FieldKeyboard();

  const make = (text: string): TextareaState => {
    const made = TextareaState.new({ placeholder: text });
    made.set_auto_grow(1, maxRows);
    // A field that was replaced can still be told it gained or lost the keyboard; that is no news of the field in use.
    const said = (held: boolean) => (): void => {
      if (made !== state) return;
      keyboard.said(held);
      events?.focused(held);
    };
    made.on("focus", said(true));
    made.on("blur", said(false));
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
    remake: (next) => {
      says = next;
      state.release();
      state = make(next);
      if (keyboard.passOn()) state.focus();
    },
    unanswered: () => keyboard.unanswered,
    settle: (here) => {
      if (keyboard.settle(here)) state.focus();
    },
    listen: (listener) => {
      events = listener;
      return () => {
        events = undefined;
      };
    },
  };
}
