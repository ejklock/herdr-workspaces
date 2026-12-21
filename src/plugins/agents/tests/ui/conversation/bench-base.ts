// A stand-in for "gpui-base" for the frame-time bench: the layout helpers and widgets build recording elements, and the
// scroll area and the field hold the little state the chat reads from them. It shows nothing and measures nothing.
import { div } from "gpui-kit";
import { events } from "./bench-events.ts";

export const v_flex = (): unknown => div();
export const h_flex = (): unknown => div();

const widget = { new: (): unknown => div(), markdown: (): unknown => div() };
export const Button = widget;
export const Textarea = widget;
export const TextView = widget;

export const ScrollHandle = {
  new: () => ({
    offset: () => ({ x: 0, y: 0 }),
    viewport_size: () => ({ width: 800, height: 600 }),
    content_size: () => ({ width: 800, height: 600 }),
    scroll_to_item: () => undefined,
    release: () => {
      events.push("screen released");
      return true;
    },
  }),
};

export const TextareaState = {
  new: () => ({
    set_auto_grow: () => undefined,
    on: () => undefined,
    value: () => "",
    set_value: () => undefined,
    selected_range: () => ({ start: 0, end: 0 }),
    set_selected_range: () => undefined,
    focus: () => undefined,
    release: () => true,
  }),
};
