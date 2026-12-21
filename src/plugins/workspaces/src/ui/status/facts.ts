// What the status bar shows, worked out from what Herdr lists. Pure: it imports no Herdr.
import { withChatAgents } from "#kernel/rows.ts";

type Inputs = Parameters<typeof withChatAgents>;

/** A space as `spaces()` lists it, with the fields the status bar reads. */
type ListedSpace = Inputs[3][number] & {
  readonly active?: boolean;
  readonly branch?: string | null;
};

/** What the status bar shows. */
export type StatusFacts = {
  /** The machine the active space runs on; null for this computer, or when no space is active. */
  readonly machine: string | null;
  /** The git branch of the active space's first terminal, if it has one. */
  readonly branch: string | null;
  /** How many agents there are, the ones parked behind a chat pane included. */
  readonly total: number;
  /** How many of them are blocked, which is how many need the person. */
  readonly needs: number;
};

/**
 * The status bar's facts.
 *
 * @param {Inputs[0]} agents - What `agents()` lists.
 * @param {Inputs[1]} terminals - What `terminals()` lists.
 * @param {Inputs[2]} panes - What `panes()` lists.
 * @param {readonly ListedSpace[]} spaces - What `spaces()` lists.
 * @param {unknown} chatPanes - What the chat toggle shares: which chat pane stands in for which parked terminal.
 * @returns {StatusFacts} The active space's machine and branch, and the agents counted.
 */
export function statusFacts(
  agents: Inputs[0],
  terminals: Inputs[1],
  panes: Inputs[2],
  spaces: readonly ListedSpace[],
  chatPanes: unknown,
): StatusFacts {
  const space = spaces.find((s) => s.active);
  const list = withChatAgents(agents, terminals, panes, spaces, chatPanes);
  return {
    machine: space?.machine ?? null,
    branch: space?.branch ?? null,
    total: list.length,
    needs: list.filter((agent) => agent.status === "blocked").length,
  };
}
