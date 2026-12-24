// The one module that reads the chat's options from the Workspaces layout, as Herdr's `layoutOptions()` resolves them:
// the look of the conversation, how wide the chat draws, how the tool calls show, what Enter does while the agent works, and
// where a chosen sub-agent shows with what its view holds there. Each option has a default for no value and for a value this chat does not know.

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

/**
 * Automatic: a working turn's groups open, a finished turn's work folded under its "Worked for" row. Open: every group
 * open and in sight, the finished turn's too. Closed: every group one line until it is clicked, even while working.
 */
export type ToolCallsShown = "automatic" | "open" | "closed";

/** The key of the option in layouts/Workspaces.json, whose choices are "automatic", "open" and "closed". */
const SHOWN_OPTION = "tool_calls";

/**
 * How the person chose to see the tool calls in Settings > Look; automatic for no choice or one this chat does not know.
 *
 * @param {Readonly<Record<string, unknown>>} options - The layout's resolved options, as `layoutOptions()` returns them.
 * @returns {ToolCallsShown} How the tool calls show.
 */
export function toolCallsShown(options: Readonly<Record<string, unknown>>): ToolCallsShown {
  const value = options[SHOWN_OPTION];
  return value === "open" || value === "closed" ? value : "automatic";
}

/** What Enter does with a message while the agent works: sends it into the running turn, or keeps it until the turn ends. */
export type SendMode = "steer" | "queue";

/** The key of the option in layouts/Workspaces.json, whose choices are "steer" and "queue". */
const ENTER_OPTION = "enter_while_working";

/**
 * What the person chose in Settings > Look for Enter while the agent works; steer for no choice or one this chat does not know.
 *
 * @param {Readonly<Record<string, unknown>>} options - The layout's resolved options, as `layoutOptions()` returns them.
 * @returns {SendMode} What Enter and the send button do; Cmd or Ctrl and Enter does the other.
 */
export function sendMode(options: Readonly<Record<string, unknown>>): SendMode {
  return options[ENTER_OPTION] === "queue" ? "queue" : "steer";
}

/** In the chat, above the input card that still writes to the main agent; or in place of the chat pane, with no card. */
export type SubAgentPlace = "chat" | "pane";

/** The key of the option in layouts/Workspaces.json, whose choices are "chat" and "pane". */
const PLACE_OPTION = "subagents_view";

/** What a chosen sub-agent's view holds: the input card, where the list sits, the Open in pane button, and what takes the keys. */
export type SubAgentViewParts = {
  card: boolean;
  list: "under-card" | "foot" | "none";
  openInPane: boolean;
  /** The card's field takes the list's keys, the view itself does when there is no field, or nothing does. */
  keys: "field" | "view" | "none";
};

/**
 * The place the person chose in Settings > Look; in the chat for no choice or one this chat does not know.
 *
 * @param {Readonly<Record<string, unknown>>} options - The layout's resolved options, as `layoutOptions()` returns them.
 * @returns {SubAgentPlace} Where a chosen sub-agent shows.
 */
export function subAgentPlace(options: Readonly<Record<string, unknown>>): SubAgentPlace {
  return options[PLACE_OPTION] === "pane" ? "pane" : "chat";
}

/**
 * What a chosen sub-agent's view holds. A pane opened for one sub-agent shows it alone; in place of the pane the view
 * has no input card, since a sub-agent takes no messages, and its list sits at the foot and takes the keys itself.
 *
 * @param {{ place: SubAgentPlace; pinned: boolean; terminalKnown: boolean }} now - The chosen place, whether this pane was opened for the sub-agent, and whether the agent's terminal is known.
 * @returns {SubAgentViewParts} The parts the view draws.
 */
export function subAgentViewParts(now: {
  place: SubAgentPlace;
  pinned: boolean;
  terminalKnown: boolean;
}): SubAgentViewParts {
  if (now.pinned) return { card: false, list: "none", openInPane: false, keys: "none" };
  if (now.place === "pane") return { card: false, list: "foot", openInPane: false, keys: "view" };
  return { card: true, list: "under-card", openInPane: now.terminalKnown, keys: "field" };
}
