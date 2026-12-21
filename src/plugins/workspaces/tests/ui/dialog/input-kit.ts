// What `gpui-base` answers under the dialogs' tests: the layout helpers as recording elements, and a text field whose state
// a test can type into and whose events it can fire. The kit stand-in of the shared loop has no text field yet, so the dialogs'
// tests register this one in front of it (see `kit.ts`).
import { div } from "gpui-kit";

/** What a field's event handler is given besides the event: the context whose `notify` asks the host to draw again. */
export type EventContext = { readonly notify: () => void };

type Handler = (event: object, cx: EventContext) => void;

/** The text state of a field, as the dialogs use it: its text and selection, the keyboard, and its events. */
export class FieldState {
  /** How many times the field was given the keyboard. */
  focusCalls = 0;
  /** The selection the field was given, none until it is set. */
  selection: { readonly start: number; readonly end: number } | undefined;
  #text: string;
  readonly #handlers = new Map<string, Handler[]>();

  constructor(text: string) {
    this.#text = text;
  }

  value(): string {
    return this.#text;
  }

  set_value(next: string): void {
    this.#text = next;
  }

  set_selected_range(range: { readonly start: number; readonly end: number }): void {
    this.selection = range;
  }

  focus(): void {
    this.focusCalls += 1;
  }

  on(event: string, handler: Handler): boolean {
    this.#handlers.set(event, [...(this.#handlers.get(event) ?? []), handler]);
    return true;
  }

  /** A person types: the text becomes `text` and the field says it changed. */
  type(text: string, cx: EventContext): void {
    this.#text = text;
    this.emit("change", cx);
  }

  /** The field fires an event, as the host does for Enter (`submit`), the keyboard arriving (`focus`) or leaving (`blur`). */
  emit(event: "change" | "submit" | "focus" | "blur", cx: EventContext): void {
    for (const handler of this.#handlers.get(event) ?? []) handler({}, cx);
  }
}

const element = (): ReturnType<typeof div> => div();

export const h_flex = element;
export const v_flex = element;

export const InputState = {
  new: (options: { readonly value?: string } = {}): FieldState => new FieldState(options.value ?? ""),
};

/** The frame of a field: an element that records the state it was made around, in a call named `input_state`. */
export const Input = {
  new: (state: FieldState): unknown =>
    (element() as { input_state: (state: FieldState) => unknown }).input_state(state),
};
