// How the chat shows an agent's tool calls, read from the Workspaces layout's options.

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
