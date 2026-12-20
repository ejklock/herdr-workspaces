// How wide the chat draws its conversation and its card, read from the Workspaces layout's options.

/** A narrower centered column, the reading column the chat always drew, or the pane's whole width. */
export type ChatWidth = "small" | "medium" | "full";

/** The largest width of the chat's column: pixels, or the whole width the pane gives it less the chat's side padding. */
export type ColumnWidth = number | "100%";

/** The key of the option in layouts/Workspaces.json, whose choices are "small", "medium" and "full". */
const WIDTH_OPTION = "chat_width";

/** The medium column, in pixels: well wider than the small one, yet a column short of the whole pane on a wide screen. */
export const MEDIUM_COLUMN = 960;

/** The largest width of the column at each width. */
const COLUMN: Readonly<Record<ChatWidth, ColumnWidth>> = { small: 600, medium: MEDIUM_COLUMN, full: "100%" };

/**
 * The width the person chose in Settings > Look; medium for no choice or one this chat does not know.
 *
 * @param {Readonly<Record<string, unknown>>} options - The layout's resolved options, as `layoutOptions()` returns them.
 * @returns {ChatWidth} The width to draw the chat at.
 */
export function chatWidth(options: Readonly<Record<string, unknown>>): ChatWidth {
  const chosen = options[WIDTH_OPTION];
  return chosen === "small" || chosen === "full" ? chosen : "medium";
}

/**
 * The largest width of the chat's column at a width: the conversation, its queued messages and the input card all
 * take it, centered in the pane.
 *
 * @param {ChatWidth} width - The width the person chose.
 * @returns {ColumnWidth} The column's largest width in pixels, or the whole width the pane gives it.
 */
export function columnWidth(width: ChatWidth): ColumnWidth {
  return COLUMN[width];
}
