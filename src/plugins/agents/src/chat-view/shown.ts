// Which terminal the chat shows and what the session needs to know about it, read from Herdr's lists.
import { machineToReach } from "@herdr-ade/kernel";
import type { ShownTerminal } from "./session.ts";
import { programOf, type TerminalRow } from "./state.ts";

/** What the chat view reads from the app to name the terminal it shows. */
export type ShownInput = {
  /** The terminal the chat pane was opened for, from its props; undefined when the props name none. */
  terminal: string | undefined;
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
 * The terminal the chat pane was opened for, whichever pane has the focus, with where its helper runs, the program
 * Herdr detects in it and the turns it finished.
 *
 * @param {ShownInput} input - The terminal the props name, the app's terminals and the machines that run here.
 * @returns {ShownTerminal | undefined} The terminal; undefined when the props name none or the app no longer lists it,
 *   and, for a terminal on another machine, until the list of machines that run on this computer is known.
 */
export function shownTerminalOf({ terminal, terminals, local }: ShownInput): ShownTerminal | undefined {
  if (terminal === undefined) return undefined;
  const row = terminals.find((candidate) => candidate.address === terminal);
  if (row === undefined) return undefined;
  const on = machineOf(terminal);
  if (on !== null && local === undefined) return undefined;
  const machine = machineToReach(on, local ?? new Set());
  return {
    terminal,
    machine,
    local: machine === null,
    programKey: programOf(row)?.key ?? "",
    turn: typeof row.turn === "number" ? row.turn : 0,
  };
}
