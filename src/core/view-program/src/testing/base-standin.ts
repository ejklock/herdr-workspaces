// What `gpui-base` answers under test: the layout helpers, the virtual list with its scrollbar and scroll handle, and the text
// field (its retained state and the frame that draws it), recording what a view draws and what it does to the field and the
// list. Names are added as views use them.
import type { Element } from "gpui-kit";
import { findNode, recordedElement } from "#view-program/testing/element-tree.ts";
import type { ElementNode } from "#view-program/testing/element-tree.ts";

export const h_flex = (): unknown => recordedElement("h_flex");
export const v_flex = (): unknown => recordedElement("v_flex");

/** The virtual list keeps the arguments it was built with (id, count, row size, key reader, row builder) and builds no row. */
export const v_virtual_list = (...args: unknown[]): unknown => recordedElement("v_virtual_list", args);

/** The scrollbar keeps the id of the list it is paired with. */
export const Scrollbar = {
  new: (id: string | number): unknown => recordedElement("Scrollbar", [id]),
  horizontal: (id: string | number): unknown => recordedElement("Scrollbar", [id]),
  vertical: (id: string | number): unknown => recordedElement("Scrollbar", [id]),
};

/** One scroll a view asked of a list: the row and how it is placed. */
export type RecordedScroll = { readonly index: number; readonly align: string };

/** A scroll handle the stand-in made, with the scrolls it was asked for. */
export type RecordedScrollHandle = { readonly scrolls: readonly RecordedScroll[] };

let madeHandles: { scrolls: RecordedScroll[] }[] = [];

export const VirtualListScrollHandle = {
  new: () => {
    const handle = { scrolls: [] as RecordedScroll[] };
    madeHandles.push(handle);
    return {
      scroll_to_item: (index: number, align: string = "top"): void => {
        handle.scrolls.push({ index, align });
      },
      release: (): boolean => true,
    };
  },
};

/**
 * The scroll handles the stand-in made since the last `forgetScrollHandles`, in the order they were made.
 *
 * @returns {readonly RecordedScrollHandle[]} Each handle with the scrolls it was asked for.
 */
export function scrollHandles(): readonly RecordedScrollHandle[] {
  return madeHandles;
}

/**
 * Drops the scroll handles recorded so far, so a test reads only what its own view made.
 *
 * @returns {void}
 */
export function forgetScrollHandles(): void {
  madeHandles = [];
}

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
