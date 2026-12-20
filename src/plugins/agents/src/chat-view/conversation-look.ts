// The look the chat draws its conversation in, read from the Workspaces layout's options.

/** The terminal's look (marks, monospace tools, a diff with one gutter) or the cards look (rounded cards, two gutters). */
export type ConversationLook = "terminal" | "cards";

/** The key of the option in layouts/Workspaces.json, whose choices are "terminal" and "cards". */
const LOOK_OPTION = "conversation_look";

/**
 * The look the person chose in Settings > Look; the terminal's for no choice or one this chat does not know.
 *
 * @param {Readonly<Record<string, unknown>>} options - The layout's resolved options, as `layoutOptions()` returns them.
 * @returns {ConversationLook} The look to draw the conversation in.
 */
export function conversationLook(options: Readonly<Record<string, unknown>>): ConversationLook {
  return options[LOOK_OPTION] === "cards" ? "cards" : "terminal";
}
