// What `gpui-base` answers under test: the layout helpers, the resizable split, the button and toggle, the Markdown text, the
// virtual list with its scrollbar and scroll handle, and the text fields (the input's retained state and its frame, the code
// editor's state and its element), recording what a view draws and what it does to a field and the list. Names are added as
// views use them.
import type { Element } from "gpui-kit";
import type { EditorState as KitEditorState, VirtualListScrollHandle as KitScrollHandle } from "gpui-base";
import { findNode, recordedElement } from "#view-program/testing/element-tree.ts";
import type { ElementNode } from "#view-program/testing/element-tree.ts";

export const h_flex = (): unknown => recordedElement("h_flex");
export const v_flex = (): unknown => recordedElement("v_flex");

/** A column of panes with dividers; it keeps the id it was built with. */
export const v_resizable = (id: string): unknown => recordedElement("v_resizable", [id]);

/** One pane of a resizable split. */
export const resizable_panel = (): unknown => recordedElement("resizable_panel");

/** The button keeps the id it was built with. */
export const Button = { new: (id: string): unknown => recordedElement("Button", [id]) };

/** The toggle keeps the id it was built with. */
export const Toggle = { new: (id: string): unknown => recordedElement("Toggle", [id]) };

/** The Markdown and HTML text keep the id and the text they were built with. */
export const TextView = {
  markdown: (id: string, text: string): unknown => recordedElement("TextView", [id, text]),
  html: (id: string, text: string): unknown => recordedElement("TextView", [id, text]),
};

/** The code editor's element keeps the state it was made around. */
export const Editor = { new: (state: unknown): unknown => recordedElement("Editor", [state]) };

/** The virtual list keeps the arguments it was built with (id, count, row size, key reader, row builder) and builds no row. */
export const v_virtual_list = (...args: unknown[]): unknown => recordedElement("v_virtual_list", args);

/** The scrollbar keeps the id of the list it is paired with. */
export const Scrollbar = {
  new: (id: string | number): unknown => recordedElement("Scrollbar", [id]),
  horizontal: (id: string | number): unknown => recordedElement("Scrollbar", [id]),
  vertical: (id: string | number): unknown => recordedElement("Scrollbar", [id]),
};

/** Where the kit places a row it is asked to show: `"top"` or `"center"`. */
export type ScrollAlign = NonNullable<Parameters<KitScrollHandle["scroll_to_item"]>[1]>;

/** One scroll a view asked of a list: the row and how it is placed. */
export type RecordedScroll = { readonly index: number; readonly align: ScrollAlign };

/** A scroll handle the stand-in made, with the scrolls it was asked for. */
export type RecordedScrollHandle = { readonly scrolls: readonly RecordedScroll[] };

/**
 * The part of the kit's `VirtualListScrollHandle` the stand-in answers: `scroll_to_item` and `release`. It leaves out
 * `scroll_to_bottom` and the position readings `offset`, `content_size` and `viewport_size`, because a draw with no layout has
 * no position to give; the type is taken from the kit's declaration, so a change there reaches this one.
 */
export type StandinScrollHandle = Pick<KitScrollHandle, "scroll_to_item" | "release">;

let madeHandles: { scrolls: RecordedScroll[] }[] = [];

export const VirtualListScrollHandle = {
  new: (): StandinScrollHandle => {
    const handle = { scrolls: [] as RecordedScroll[] };
    madeHandles.push(handle);
    return {
      scroll_to_item: (index: number, align: ScrollAlign = "top"): void => {
        handle.scrolls.push({ index, align });
      },
      release: (): boolean => true,
    };
  },
};

/** The handle of a plain scroll area, recorded as a virtual list's is; its rows have no alignment to choose, so each scroll is "top". */
export const ScrollHandle = VirtualListScrollHandle;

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

/**
 * Refuses making a retained state while a view draws, as the kit does.
 *
 * @param {string} maker - What was called, for the message.
 * @returns {void}
 */
function refuseWhileDrawing(maker: string): void {
  if (isDrawing) throw new Error(`${maker} is refused during render`);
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

  protected constructor(value: string) {
    this.#value = value;
  }

  /**
   * Makes a field's state.
   *
   * @param {{ value?: string }} [options] - What the field starts with; no text when none is given.
   * @returns {InputState} The state.
   */
  static new(options: { readonly value?: string; readonly placeholder?: string } = {}): InputState {
    refuseWhileDrawing("InputState.new()");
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

/** What the kit's code editor state is made with. */
export type EditorStateOptions = Parameters<typeof KitEditorState.new>[0];

/**
 * The retained state of the code editor: the text state above, with the options it was made with and whether it was released.
 * A test reads `options` to see how a view set the field up.
 */
export class RecordedEditorState extends InputState {
  /** What the state was made with. */
  readonly options: EditorStateOptions;
  /** Whether the view released the state. */
  released = false;

  constructor(options: EditorStateOptions) {
    super(options?.value ?? "");
    this.options = options;
  }

  release(): boolean {
    this.released = true;
    return true;
  }
}

export const EditorState = {
  new: (options?: EditorStateOptions): RecordedEditorState => {
    refuseWhileDrawing("EditorState.new()");
    return new RecordedEditorState(options);
  },
};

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
