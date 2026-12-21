// The scroll handle on the kit's retained list state, and the handles a view with a list keeps. This is the one place that makes
// the kit's `VirtualListScrollHandle`; the program reaches it only through the port in `../scroll.ts`.
import type { AsyncContext } from "gpui-kit";
import { VirtualListScrollHandle } from "gpui-base";
import type { ScrollPort } from "../scroll.ts";

/** What the pane keeps for its life: the handle the lists track, and the port commands scroll through. */
export type DiffPaneHandles = {
  /** The handle both of the pane's lists track, so a scroll asked of the port moves whichever list is drawn. */
  readonly scroller: VirtualListScrollHandle;
  readonly scroll: ScrollPort;
};

/**
 * Makes the scroll handle of one pane.
 *
 * @param {AsyncContext} _cx - The root context the host gave the view's `init`.
 * @returns {DiffPaneHandles} The handles of the view.
 */
export function makeDiffHandles(_cx: AsyncContext): DiffPaneHandles {
  const scroller = VirtualListScrollHandle.new();
  return { scroller, scroll: { scrollTo: (index, align) => scroller.scroll_to_item(index, align) } };
}
