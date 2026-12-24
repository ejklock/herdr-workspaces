// A box as tall as what it holds up to a height, and that scrolls past it. The limit is on a box around the area that
// scrolls: Herdr 0.1.21 measures the content of an area with a `max_h` of its own as tall as the area, so nothing moves
// it. The area paints no scrollbar of its own either, since `overflow_y_scrollbar` fails the same way inside a limited box.
import { Scrollbar, v_flex } from "gpui-base";
import type { ScrollHandle } from "gpui-base";
import { div } from "gpui-kit";
import type { Element } from "gpui-kit";

/** How a box is limited, and what it needs to share the wheel with an area around it. */
export type ScrollBoxOptions = {
  /** The height past which the box scrolls, in pixels. */
  readonly most: number;
  /**
   * Where the box is scrolled, for one inside an area that scrolls too: the wheel then moves the box alone until it is at
   * its end. Without it Herdr moves both at once.
   */
  readonly scroll?: ScrollHandle | undefined;
};

/** Whether the box still has something to show the way the wheel turns. A wheel turned up has a positive delta. */
function hasMore(scroll: ScrollHandle, delta: number): boolean {
  const { y } = scroll.offset();
  if (delta > 0) return y > 0;
  return delta < 0 && y + scroll.viewport_size().height < scroll.content_size().height - 1;
}

/**
 * Draws the content in a box that scrolls past a height.
 *
 * @param {string} id - The area's id, unique in the conversation.
 * @param {Element} content - A column with what the box holds, and its look; it takes the id.
 * @param {ScrollBoxOptions} options - The height, and the handle of a box inside an area that scrolls.
 * @returns {Element} The box.
 */
export function scrollBox(id: string, content: Element, { most, scroll }: ScrollBoxOptions): Element {
  const area = content.id(id).w_full().min_h(0).overflow_y_scroll();
  const box = v_flex()
    .relative()
    .w_full()
    .max_h(most)
    .child(scroll === undefined ? area : area.track_scroll(scroll))
    .child(div().absolute().inset_0().child(Scrollbar.vertical(id)));
  if (scroll === undefined) return box;
  return box.on_scroll_wheel(({ delta }, cx) => {
    if (hasMore(scroll, delta.y)) cx.stop_propagation();
  });
}
