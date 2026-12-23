// What the chat toggle draws: nothing. Herdr runs a mod only in a block of the layout, and this one takes no room; the chat
// buttons sit in the pane headers.
import { div } from "gpui-kit";
import type { Element } from "gpui-kit";

/** The host's view class, for the mount to hand to the loop. */
export { View as HostView } from "gpui-kit";

/** @returns {Element} An empty element. */
export const view = (): Element => div();
