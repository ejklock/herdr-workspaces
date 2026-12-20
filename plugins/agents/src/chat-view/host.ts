// Which copy of the chat view is the hidden one in the layout. It imports nothing from Herdr or gpui, so a node test reaches it.

/**
 * Whether a copy of the chat view was made for the layout's zero-size block that looks at the queue when no chat pane is
 * open, and not for a pane that shows a terminal's conversation. The block names the role in its props.
 *
 * @param {unknown} given - What Herdr gave the copy as its props; anything, since a pane split off by hand gives its own.
 * @returns {boolean} True for the hidden copy.
 */
export function isHostCopy(given: unknown): boolean {
  if (given === null || typeof given !== "object") return false;
  return (given as { role?: unknown }).role === "host";
}
