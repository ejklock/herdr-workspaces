// Where a chosen sub-agent's conversation shows, read from the Workspaces layout's options, and what its view holds there.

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
