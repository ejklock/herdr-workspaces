// Which terminal the chat shows and what the session needs to know about it, read from Herdr's lists.
import { machineToReach } from "./machines.ts";
import type { ShownTerminal } from "./session.ts";
import { focusedAgent, focusedPane, type AgentRow, type FocusRow, type PaneRow } from "./state.ts";

/** The part of one entry of the app's terminal list the chat view reads: its address, its finished turns and its program. */
export type TerminalRow = { address: string; turn?: unknown; program?: { key?: unknown } | null };

/** What the chat view reads from the app to name the terminal it shows. */
export type ShownInput = {
  focus: FocusRow | null;
  agents: readonly AgentRow[];
  panes: readonly PaneRow[];
  terminals: readonly TerminalRow[];
  /** The machines that run on this computer; undefined until the list has been read. */
  local: ReadonlySet<string> | undefined;
};

/**
 * The terminal's machine from its address: `<machine>/<id>` names a terminal of another core, a bare id one of this computer's.
 *
 * @param {string} address - The terminal's address.
 * @returns {string | null} The machine's name, or null for this computer's own core.
 */
const machineOf = (address: string): string | null => {
  const slash = address.lastIndexOf("/");
  return slash > 0 ? address.slice(0, slash) : null;
};

/**
 * The address of the terminal the person is in.
 *
 * @param {Pick<ShownInput, "focus" | "agents" | "panes">} input - The app's focus, agents and panes.
 * @returns {string | null} The terminal's address, whatever machine it runs on; null when the focus names none.
 */
export function focusedTerminalOf({ focus, agents, panes }: Pick<ShownInput, "focus" | "agents" | "panes">): string | null {
  if (focus === null) return null;
  return focusedPane(focus, panes)?.terminal ?? focus.terminal ?? focusedAgent(focus, agents)?.address ?? null;
}

/**
 * The terminal the person is in, with where its helper runs, the program Herdr detects in it and the turns it finished.
 *
 * @param {ShownInput} input - The app's focus, agents, panes, terminals and the machines that run here.
 * @returns {ShownTerminal | undefined} The terminal; undefined when the focus names none, and, for a terminal on
 *   another machine, until the list of machines that run on this computer is known.
 */
export function shownTerminalOf({ focus, agents, panes, terminals, local }: ShownInput): ShownTerminal | undefined {
  if (focus === null) return undefined;
  const pane = focusedPane(focus, panes);
  const terminal = focusedTerminalOf({ focus, agents, panes });
  if (terminal === null) return undefined;
  const on = machineOf(terminal);
  if (on !== null && local === undefined) return undefined;
  const machine = machineToReach(on, local ?? new Set());
  const row = terminals.find(candidate => candidate.address === terminal);
  const key = row?.program?.key;
  const programKey = pane?.terminal === terminal ? pane.program.key : typeof key === "string" ? key : "";
  return { terminal, machine, local: machine === null, programKey, turn: typeof row?.turn === "number" ? row.turn : 0 };
}
