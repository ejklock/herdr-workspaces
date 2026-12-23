// What a pane opened for one sub-agent (Open in pane) shows while the main conversation's loaded part does not name it.
// Pure: the view reads the conversation and asks for the earlier page.

import type { EarlierState } from "#chat-view/session.ts";

/** What such a pane says once the main conversation is read from its start without the sub-agent. */
export const SUB_AGENT_MISSING = {
  headline: "This sub-agent is not in the conversation",
  hint: "The main conversation, read from its start, names no sub-agent this pane was opened for.",
};

/** What the pane shows, and whether it asks for the main conversation's earlier page now. */
export type PinnedStep = { show: "sub-agent" | "finding" | "missing"; loadEarlier: boolean };

/**
 * What a pane opened for a sub-agent shows: the sub-agent once the conversation names it; while it does not, that it is
 * finding it, asking for an earlier page when one can be asked; and once the start is read without it, that it is missing.
 *
 * @param {boolean} found - Whether the loaded part of the main conversation names the sub-agent.
 * @param {EarlierState} earlier - Whether earlier pages can be asked for, are being read, or the start is read.
 * @returns {PinnedStep} What to show, and whether to ask for the earlier page.
 */
export function pinnedStep(found: boolean, earlier: EarlierState): PinnedStep {
  if (found) return { show: "sub-agent", loadEarlier: false };
  if (earlier === "beginning") return { show: "missing", loadEarlier: false };
  return { show: "finding", loadEarlier: earlier === "available" };
}
