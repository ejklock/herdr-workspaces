// What `gpui-base` answers under test: the layout helpers, and the text field (its retained state and the frame that draws it),
// recording what a view draws and what it does to the field. Names are added as views use them.
import type { Element } from "gpui-kit";
import { findNode, recordedElement } from "#view-program/testing/element-tree.ts";
import type { ElementNode } from "#view-program/testing/element-tree.ts";

export const h_flex = (): unknown => recordedElement("h_flex");
export const v_flex = (): unknown => recordedElement("v_flex");

let isDrawing = false;

/**
 * Tells the stand-in whether a view is being drawn, so that making a text state there is refused as the kit refuses it. The
 * scripted host calls it as its call phase changes.
 *
 * @param {boolean} on - True while a view draws.
 * @returns {void}
 */
export function drawing(on: boolean): void {
  isDrawing = on;
}

/** A selection of the field's text, as the kit counts it. */
export type SelectedRange = { readonly start: number; readonly end: number };

/** The events a field's state reports. */
export type FieldEvent = "change" | "submit" | "focus" | "blur" | "paste_other";

type Handler = (event: object, cx: unknown) => void;

/**
 * The retained text state of a field, as a view uses it: its text and selection, the keyboard, and the handlers it registers.
 * A test types by setting the value and then fires the event with `emit`, giving the context the host would give.
 */
export class InputState {
  /** How many times the field was given the keyboard. */
  focusCalls = 0;
  #value: string;
  #range: SelectedRange = { start: 0, end: 0 };
  readonly #handlers = new Map<FieldEvent, Handler[]>();

  private constructor(value: string) {
    this.#value = value;
  }

  /**
   * Makes a field's state.
   *
   * @param {{ value?: string }} [options] - What the field starts with; no text when none is given.
   * @returns {InputState} The state.
   */
  static new(options: { readonly value?: string; readonly placeholder?: string } = {}): InputState {
    if (isDrawing) throw new Error("InputState.new() is refused during render");
    return new InputState(options.value ?? "");
  }

  value(): string {
    return this.#value;
  }

  set_value(next: string): void {
    this.#value = next;
  }

  set_selected_range(range: SelectedRange): void {
    this.#range = range;
  }

  selected_range(): SelectedRange {
    return this.#range;
  }

  focus(): void {
    this.focusCalls += 1;
  }

  on(event: FieldEvent, handler: Handler): boolean {
    this.#handlers.set(event, [...(this.#handlers.get(event) ?? []), handler]);
    return true;
  }

  /**
   * Fires an event as the host does: every handler added for it runs, in the order added, with the context given.
   *
   * @param {FieldEvent} event - The event: `change`, `submit`, `focus`, `blur` or `paste_other`.
   * @param {unknown} cx - The context the handlers are given.
   */
  emit(event: FieldEvent, cx: unknown): void {
    for (const handler of this.#handlers.get(event) ?? []) handler({}, cx);
  }
}

/** The frame that draws a text state: an element that keeps the state it was made around in its `args`, tagged `Input`. */
export const Input = {
  new: (state: InputState): Element => recordedElement("Input", [state]) as Element,
};

/**
 * The text state a drawn tree frames, for a test to type into and fire events from.
 *
 * @param {ElementNode | string} tree - What a view drew.
 * @returns {InputState | undefined} The state of the first `Input` in the tree, or `undefined` when it draws none.
 */
export function inputStateOf(tree: ElementNode | string): InputState | undefined {
  const frame = findNode(tree, (node) => node.tag === "Input");
  return frame === undefined ? undefined : (frame.args?.[0] as InputState);
}
