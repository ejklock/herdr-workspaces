/** What Herdr shows of an agent: it works, waits for the person, finished unseen, or rests. */
export type AgentStatus = "working" | "blocked" | "done" | "idle";

/** What of a row of `terminals()` says how its agent is; the host does not type the row. */
export type AgentRow = { readonly status?: unknown; readonly turn?: unknown; readonly labels?: unknown };

/** The turns an agent finished, and the last one a person looked at; undefined for one the row does not say. */
export type AgentTurns = { readonly turn: number | undefined; readonly seen: number | undefined };

/**
 * Reads the turns of a terminal's agent. The one looked at is the terminal's label `herdr.seen`, which every client of the
 * core shares.
 *
 * @param {AgentRow} row - The terminal's row in `terminals()`.
 * @returns {AgentTurns} The turns; a label that is not a whole number counts as missing.
 */
export function agentTurnsOf({ turn, labels }: AgentRow): AgentTurns {
  const label =
    typeof labels === "object" && labels !== null && "herdr.seen" in labels ? labels["herdr.seen"] : undefined;
  return {
    turn: typeof turn === "number" ? turn : undefined,
    seen: typeof label === "string" && /^\d+$/.test(label) ? Number(label) : undefined,
  };
}

/**
 * The status Herdr shows for an agent, by the rule of its `docs/labels.md`. `terminals()` gives the word the agent reported,
 * which stays "done" after the person looked; `agents()` and `panes()` give the status, but leave out a terminal in no pane,
 * as one parked behind a chat is.
 *
 * @param {AgentRow} row - The terminal's row in `terminals()`.
 * @returns {AgentStatus | undefined} The status; undefined for a terminal whose program reports none. With no turn looked
 *   at, the agent's own "done" counts.
 */
export function shownAgentStatus(row: AgentRow): AgentStatus | undefined {
  const { status: word } = row;
  if (typeof word !== "string" || word === "") return undefined;
  if (word === "working") return "working";
  if (word === "blocked" || word === "error") return "blocked";
  const { turn, seen } = agentTurnsOf(row);
  const unseen = turn === undefined || seen === undefined ? word === "done" : turn > seen;
  return unseen ? "done" : "idle";
}
