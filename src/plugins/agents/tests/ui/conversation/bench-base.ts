// A stand-in for "gpui-base" for the frame-time bench: the layout helpers and widgets build recording elements, and the
// scroll area and the field hold the little state the chat reads from them. It shows nothing and measures nothing.
import { div } from "gpui-kit";
import { events, takeKeyboard, type KeyboardHolder } from "./bench-events.ts";

export const v_flex = (): unknown => div();
export const h_flex = (): unknown => div();

const widget = { new: (): unknown => div(), markdown: (): unknown => div() };
export const Button = widget;
export const Textarea = widget;
export const TextView = widget;
export const Scrollbar = { vertical: (): unknown => div() };

export const ScrollHandle = {
  new: () => {
    /** The child each `scroll_to_item` asked the area to show, in order. */
    const scrolls: number[] = [];
    /** Where the area is, which a test sets as a layout would: how far it scrolled, what it shows of and how much it holds. */
    const place = { y: 0, shown: 600, held: 600 };
    return {
      scrolls,
      place,
      offset: () => ({ x: 0, y: place.y }),
      viewport_size: () => ({ width: 800, height: place.shown }),
      content_size: () => ({ width: 800, height: place.held }),
      scroll_to_item: (index: number) => void scrolls.push(index),
      release: () => {
        events.push("screen released");
        return true;
      },
    };
  },
};

type FieldHandler = (event: unknown, cx: unknown) => void;

/** A field as the chat made it, with what was done to it: its text, the values it was set to and the events it listens to. */
export type RecordedField = {
  readonly placeholder: string;
  text: string;
  /** Every value `set_value` was given, in order. */
  readonly sets: string[];
  focuses: number;
  released: boolean;
  /** The listener the chat registered for each event; a test types into the field by calling `change`'s. */
  readonly handlers: Map<string, FieldHandler>;
  /** The chat view whose field this is, so two panes of one terminal each find their own. */
  readonly owner: unknown;
};

const holders = new WeakMap<RecordedField, KeyboardHolder>();

/**
 * What `keyboard.holder` is while the field has the keyboard.
 *
 * @param {RecordedField} field - A field the chat made.
 * @returns {KeyboardHolder | undefined} The holder the field takes the keyboard as.
 */
export const holderOf = (field: RecordedField): KeyboardHolder | undefined => holders.get(field);

/** Every field the chat made, in order; the test that reads it clears it. */
export const fields: RecordedField[] = [];

const releaseCounts = new WeakMap<RecordedField, number>();

/**
 * How many times the chat let go of the field.
 *
 * @param {RecordedField} field - A field the chat made.
 * @returns {number} The calls of its `release`.
 */
export const releasesOf = (field: RecordedField): number => releaseCounts.get(field) ?? 0;

/** The chat view that is starting, whose first field this is; empty at any other time. */
export const starting: { view: unknown } = { view: undefined };

/** The field a chat has just let go of, which the field it makes next in its place belongs to the same chat as. */
let replaced: RecordedField | undefined;

export const TextareaState = {
  new: (options?: { placeholder?: string }) => {
    const handlers = new Map<string, FieldHandler>();
    const holder: KeyboardHolder = {
      gained: () => handlers.get("focus")?.({}, undefined),
      lost: () => handlers.get("blur")?.({}, undefined),
    };
    const field: RecordedField = {
      placeholder: options?.placeholder ?? "",
      text: "",
      sets: [],
      focuses: 0,
      released: false,
      handlers,
      owner: starting.view ?? replaced?.owner,
    };
    holders.set(field, holder);
    replaced = undefined;
    fields.push(field);
    return {
      set_auto_grow: () => undefined,
      on: (name: string, handler: FieldHandler) => void field.handlers.set(name, handler),
      value: () => field.text,
      set_value: (text: string) => {
        field.text = text;
        field.sets.push(text);
      },
      selected_range: () => ({ start: 0, end: 0 }),
      set_selected_range: () => undefined,
      focus: () => {
        field.focuses += 1;
        takeKeyboard(holder);
      },
      release: () => {
        releaseCounts.set(field, releasesOf(field) + 1);
        field.released = true;
        replaced = field;
        return true;
      },
    };
  },
};
