// What the chat toggle stores before it parks a terminal, and what a toggle that starts later does with what an earlier one
// left: a mods reload can stop a toggle after the park and before the chat pane, which leaves the terminal with neither
// its pane nor a chat pane. The toggle stores an intent before it parks and clears it when it ends, so an intent found at
// a start belongs to a toggle that never ended. A parked terminal with no intent is left alone: Herdr parks terminals for
// other reasons too. The stored text comes from storage, so each entry is checked.
import { CHAT_MOD, heir, type PaneRow, type Step } from "./pane-swap.ts";

/** A terminal a toggle is parking: `anchor` is the pane it is kept beside to put it back, absent when it has none. */
export type PendingToggle = { terminal: string; anchor?: string };

/** The steps that give one terminal its pane back. */
export type Repair = { terminal: string; steps: readonly Step[] };

/** What the stored intents come to: what to run, and the terminals whose intent is done once that ran. */
export type Repairs = { repairs: readonly Repair[]; cleared: readonly string[] };

/** What a starting toggle sees: the panes, the chat panes it knows and the addresses of the terminals that exist. */
export type StartSnapshot = {
  panes: readonly PaneRow[];
  chats: ReadonlyMap<string, string>;
  terminals: readonly string[];
};

/**
 * One stored entry as an intent.
 *
 * @param {unknown} entry - An entry of the stored list.
 * @returns {PendingToggle | undefined} The intent; undefined for an entry that names no terminal. A pane name that is not
 *   text is dropped.
 */
function intentOf(entry: unknown): PendingToggle | undefined {
  if (typeof entry !== "object" || entry === null) return undefined;
  const { terminal, anchor } = entry as { terminal?: unknown; anchor?: unknown };
  if (typeof terminal !== "string" || terminal === "") return undefined;
  return typeof anchor === "string" ? { terminal, anchor } : { terminal };
}

/**
 * The intents read back from their stored text.
 *
 * @param {string | null} text - The stored text, or null when nothing is stored.
 * @returns {readonly PendingToggle[]} The well-formed entries; none for text that is not a JSON list.
 */
export function pendingFromText(text: string | null): readonly PendingToggle[] {
  let stored: unknown;
  try {
    stored = JSON.parse(text ?? "[]");
  } catch {
    return [];
  }
  return Array.isArray(stored) ? stored.flatMap((entry) => intentOf(entry) ?? []) : [];
}

/**
 * The stored text without the intents of some terminals; what it held that is no intent is dropped with them.
 *
 * @param {string | null} text - The stored text.
 * @param {readonly string[]} terminals - The terminals whose intent is done.
 * @returns {string} A JSON list of the intents left.
 */
export function withoutPending(text: string | null, terminals: readonly string[]): string {
  return JSON.stringify(pendingFromText(text).filter((pending) => !terminals.includes(pending.terminal)));
}

/**
 * The stored text with one more intent, in place of any the terminal already had.
 *
 * @param {string | null} text - The stored text.
 * @param {PendingToggle} added - The intent to store.
 * @returns {string} A JSON list of the intents.
 */
export function withPending(text: string | null, added: PendingToggle): string {
  return JSON.stringify([...pendingFromText(withoutPending(text, [added.terminal])), added]);
}

/**
 * The intent to store before a terminal is parked: it names the pane that takes the terminal's width, which stays.
 *
 * @param {string} terminal - The terminal about to be parked.
 * @param {readonly PaneRow[]} panes - Every pane, as listed before the park.
 * @returns {PendingToggle} The intent; it names no pane for a terminal alone in its tab or in no pane.
 */
export function pendingAt(terminal: string, panes: readonly PaneRow[]): PendingToggle {
  const row = panes.find((other) => other.terminal === terminal);
  const anchor = row === undefined ? undefined : heir(row, panes)?.pane;
  return anchor === undefined ? { terminal } : { terminal, anchor };
}

/**
 * Decides what a starting toggle does with the intents it finds. A terminal that exists and stands in no pane and behind
 * no listed chat pane is kept again, right of the pane its intent names while that pane is listed, else right of the
 * focused pane. Any other terminal needs nothing. While the pane list is empty, as it is while the app restores its tabs,
 * nothing is decided.
 *
 * @param {readonly PendingToggle[]} pending - The stored intents.
 * @param {StartSnapshot} seen - The panes, the chat panes and the terminals that exist.
 * @returns {Repairs} The repairs to run and the terminals whose intent is done once they ran.
 */
export function decideRepair(pending: readonly PendingToggle[], seen: StartSnapshot): Repairs {
  if (seen.panes.length === 0) return { repairs: [], cleared: [] };
  const stands = (terminal: string): boolean =>
    seen.panes.some(
      (row) => row.terminal === terminal || (row.mod === CHAT_MOD && seen.chats.get(row.pane) === terminal),
    );
  const repairs = pending
    .filter(({ terminal }) => seen.terminals.includes(terminal) && !stands(terminal))
    .map(({ terminal, anchor }): Repair => {
      const keep: Step = { command: "terminal.keep", args: { terminal, place: "right" } };
      const beside = seen.panes.find((row) => row.pane === anchor);
      return {
        terminal,
        steps: beside === undefined ? [keep] : [{ command: "pane.focus", args: { pane: beside.pane } }, keep],
      };
    });
  return { repairs, cleared: pending.map(({ terminal }) => terminal) };
}
