// What the chat toggle runs to turn the focused terminal pane into its chat in the same place, and back. Herdr cannot
// put a mod inside an existing pane, so the terminal is parked, which keeps it running with its history, and a chat pane
// is split off beside it; turning back closes the chat pane and keeps the terminal again. Herdr gives a pane that goes
// its width to the pane on its left, or on its right when it is the first of its tab, and splits only to the right, so
// the pane that took the width is split and the new pane swapped to the left when it stood first: it then takes the
// same place and width. A pane alone in its tab is split first, since parking or closing it would close the tab.

/** The mod a chat pane runs. */
export const CHAT_MOD = "chat-view";

/** The part of one entry of the app's pane list the toggle reads; `terminal` is null and `mod` set for a mod pane. */
export type PaneRow = { pane: string; tab: string; terminal: string | null; mod?: string | undefined };

/** The part of the app's focus the toggle reads. */
export type FocusRow = { pane: string | null; terminal: string | null };

/** One app command the toggle runs, with its arguments. */
export type Step =
  | { command: "pane.split"; args: { pane: string; direction: "right"; mod: typeof CHAT_MOD; props: { terminal: string } } }
  | { command: "terminal.park"; args: { terminal: string } }
  | { command: "pane.focus"; args: { pane: string } }
  | { command: "terminal.keep"; args: { terminal: string; place: "right" } }
  | { command: "pane.close"; args: { pane: string } }
  | { command: "pane.swap"; args: { pane: string; direction: "left" } };

/**
 * A swap to the left whose pane shows only once the steps before it landed: the chat pane opened for the terminal, or
 * the pane that shows the terminal again.
 */
export type PendingSwap = { swapLeft: "chat" | "terminal"; terminal: string };

/** What the toggle sees when it is pressed. */
export type Snapshot = {
  /** The app's focus, or undefined when nothing has it. */
  focus: FocusRow | undefined;
  /** Every pane of every tab, as listed now. */
  panes: readonly PaneRow[];
  /** Each chat pane the toggle opened, with the terminal it stands in for. */
  chats: ReadonlyMap<string, string>;
};

/**
 * The focused pane's row: found by its id, else by the terminal the focus names.
 *
 * @param {FocusRow | undefined} focus - The app's focus.
 * @param {readonly PaneRow[]} panes - Every pane, as listed now.
 * @returns {PaneRow | undefined} The row; undefined when nothing has the focus or no listed pane matches it.
 */
const focusedRow = (focus: FocusRow | undefined, panes: readonly PaneRow[]): PaneRow | undefined =>
  focus === undefined
    ? undefined
    : panes.find(row => focus.pane !== null && row.pane === focus.pane) ??
      panes.find(row => focus.terminal !== null && row.terminal === focus.terminal);

/**
 * The pane that takes a pane's width when it goes: the one listed just before it in its tab, else the one just after.
 *
 * @param {PaneRow} row - The pane that goes.
 * @param {readonly PaneRow[]} panes - Every pane, as listed now.
 * @returns {{ pane: string; first: boolean } | undefined} That pane, and whether the pane that goes is the first of its
 *   tab; undefined when it is alone in its tab.
 */
function heir(row: PaneRow, panes: readonly PaneRow[]): { pane: string; first: boolean } | undefined {
  const tab = panes.filter(other => other.tab === row.tab);
  const at = tab.findIndex(other => other.pane === row.pane);
  const before = tab[at - 1];
  if (before !== undefined) return { pane: before.pane, first: false };
  const after = tab[at + 1];
  return after === undefined ? undefined : { pane: after.pane, first: true };
}

/**
 * Decides what the toggle runs for the focused pane. A terminal pane is parked, the pane that took its width is split to
 * the right with a chat pane for the terminal, and that chat pane is swapped to the left when the terminal stood first.
 * A chat pane the toggle opened is closed, its terminal kept right of the pane that took its width, and swapped to the
 * left when the chat pane stood first. A pane alone in its tab is split, or has its terminal kept beside it, first.
 *
 * @param {Snapshot} seen - The focus, the panes and the chat panes the toggle opened.
 * @returns {readonly (Step | PendingSwap)[]} The commands in order; none when the focused pane is neither a terminal nor
 *   a known chat pane.
 */
export function decide(seen: Snapshot): readonly (Step | PendingSwap)[] {
  const row = focusedRow(seen.focus, seen.panes);
  if (row === undefined) return [];
  const next = heir(row, seen.panes);
  if (row.terminal !== null) {
    const terminal = row.terminal;
    const split = (pane: string): Step => ({ command: "pane.split", args: { pane, direction: "right", mod: CHAT_MOD, props: { terminal } } });
    const park: Step = { command: "terminal.park", args: { terminal } };
    if (next === undefined) return [split(row.pane), park];
    return next.first ? [park, split(next.pane), { swapLeft: "chat", terminal }] : [park, split(next.pane)];
  }
  const terminal = seen.chats.get(row.pane);
  if (row.mod !== CHAT_MOD || terminal === undefined) return [];
  // terminal.keep places the terminal right of the focused pane.
  const keep: Step = { command: "terminal.keep", args: { terminal, place: "right" } };
  if (next === undefined) {
    return [{ command: "pane.focus", args: { pane: row.pane } }, keep, { command: "pane.close", args: { pane: row.pane } }];
  }
  const back: (Step | PendingSwap)[] = [
    { command: "pane.close", args: { pane: row.pane } },
    { command: "pane.focus", args: { pane: next.pane } },
    keep,
  ];
  return next.first ? [...back, { swapLeft: "terminal", terminal }] : back;
}

/**
 * The step a planned one runs as: a pending swap gets the pane it moves, from the panes and chat panes known now.
 *
 * @param {Step | PendingSwap} planned - A step of the decision.
 * @param {readonly PaneRow[]} panes - Every pane, as listed now.
 * @param {ReadonlyMap<string, string>} chats - Each chat pane the toggle opened, with its terminal.
 * @returns {Step | undefined} The step; undefined for a swap whose pane is not listed.
 */
export function resolve(planned: Step | PendingSwap, panes: readonly PaneRow[], chats: ReadonlyMap<string, string>): Step | undefined {
  if (!("swapLeft" in planned)) return planned;
  const moved = planned.swapLeft === "chat"
    ? panes.find(row => row.mod === CHAT_MOD && chats.get(row.pane) === planned.terminal)
    : panes.find(row => row.terminal === planned.terminal);
  return moved === undefined ? undefined : { command: "pane.swap", args: { pane: moved.pane, direction: "left" } };
}

/**
 * Where a pane stands among the panes of its tab.
 *
 * @param {string} pane - The pane's id.
 * @param {readonly PaneRow[]} panes - Every pane, as listed.
 * @returns {number} Its index in its tab's panes; -1 when it is not listed.
 */
function placeInTab(pane: string, panes: readonly PaneRow[]): number {
  const tab = panes.find(row => row.pane === pane)?.tab;
  return panes.filter(row => row.tab === tab).findIndex(row => row.pane === pane);
}

/**
 * The chat panes the toggle still knows: those the pane list holds.
 *
 * @param {ReadonlyMap<string, string>} chats - Each chat pane the toggle opened, with its terminal.
 * @param {readonly PaneRow[]} panes - Every pane, as listed now.
 * @returns {ReadonlyMap<string, string>} The same map without the panes that are gone.
 */
export function forgetClosed(chats: ReadonlyMap<string, string>, panes: readonly PaneRow[]): ReadonlyMap<string, string> {
  const listed = new Set(panes.map(row => row.pane));
  return new Map([...chats].filter(([pane]) => listed.has(pane)));
}

/**
 * The chat pane a split opened: a mod cannot learn the id `pane.split` gives, so it is the chat pane listed now and not before.
 *
 * @param {readonly PaneRow[]} before - The panes listed before the split.
 * @param {readonly PaneRow[]} after - The panes listed now.
 * @returns {string | undefined} The new chat pane's id; undefined until the split has landed.
 */
export function openedChatPane(before: readonly PaneRow[], after: readonly PaneRow[]): string | undefined {
  const known = new Set(before.map(row => row.pane));
  return after.find(row => row.mod === CHAT_MOD && !known.has(row.pane))?.pane;
}

/**
 * The chat panes the toggle knows once a step has landed: a split adds the chat pane it opened, with the terminal its
 * props name, and a close drops the pane it closed.
 *
 * @param {ReadonlyMap<string, string>} chats - Each chat pane the toggle opened, with its terminal.
 * @param {Step} step - The step that ran.
 * @param {readonly PaneRow[]} before - The panes listed before the step.
 * @param {readonly PaneRow[]} after - The panes listed now.
 * @returns {ReadonlyMap<string, string>} The chat panes after the step.
 */
export function remembered(chats: ReadonlyMap<string, string>, step: Step, before: readonly PaneRow[], after: readonly PaneRow[]): ReadonlyMap<string, string> {
  const next = new Map(chats);
  if (step.command === "pane.split") {
    const opened = openedChatPane(before, after);
    if (opened !== undefined) next.set(opened, step.args.props.terminal);
  }
  if (step.command === "pane.close") next.delete(step.args.pane);
  return next;
}

/**
 * Whether a step shows in the pane list. Parking and keeping finish in the background, so the next step waits for this;
 * a swap shows as its pane listed earlier in its tab.
 *
 * @param {Step} step - The step that ran.
 * @param {readonly PaneRow[]} before - The panes listed before the step.
 * @param {readonly PaneRow[]} after - The panes listed now.
 * @returns {boolean} True once the list shows the step's effect; a focus shows none and counts at once.
 */
export function landed(step: Step, before: readonly PaneRow[], after: readonly PaneRow[]): boolean {
  switch (step.command) {
    case "pane.split":
      return openedChatPane(before, after) !== undefined;
    case "terminal.park":
      return !after.some(row => row.terminal === step.args.terminal);
    case "terminal.keep":
      return after.some(row => row.terminal === step.args.terminal);
    case "pane.close":
      return !after.some(row => row.pane === step.args.pane);
    case "pane.swap":
      return placeInTab(step.args.pane, after) >= 0 && placeInTab(step.args.pane, after) < placeInTab(step.args.pane, before);
    case "pane.focus":
      return true;
    default: {
      const unknown: never = step;
      return unknown;
    }
  }
}

/**
 * The focus the toggle gives once a step has landed, so the pane it means has the focus whatever Herdr focused: the
 * new chat pane after a split, the pane that shows the terminal again after a keep, and the pane a swap moved.
 *
 * @param {Step} step - The step that landed.
 * @param {readonly PaneRow[]} before - The panes listed before the step.
 * @param {readonly PaneRow[]} after - The panes listed now.
 * @returns {Step | undefined} A `pane.focus` step; undefined after any other step, or while the pane is not listed.
 */
export function focusAfter(step: Step, before: readonly PaneRow[], after: readonly PaneRow[]): Step | undefined {
  let pane: string | undefined;
  if (step.command === "pane.split") pane = openedChatPane(before, after);
  if (step.command === "terminal.keep") pane = after.find(row => row.terminal === step.args.terminal)?.pane;
  if (step.command === "pane.swap") pane = step.args.pane;
  return pane === undefined ? undefined : { command: "pane.focus", args: { pane } };
}

/**
 * The chat panes as text to store, so they are known again after a restart that keeps their pane ids.
 *
 * @param {ReadonlyMap<string, string>} chats - Each chat pane the toggle opened, with its terminal.
 * @returns {string} A JSON list of [pane, terminal] pairs.
 */
export function chatsToText(chats: ReadonlyMap<string, string>): string {
  return JSON.stringify([...chats]);
}

/**
 * The chat panes read back from their stored text; the text comes from storage, so each pair is checked.
 *
 * @param {string | null} text - The stored text, or null when nothing is stored.
 * @returns {ReadonlyMap<string, string>} The well-formed [pane, terminal] pairs; none for text that is not a JSON list.
 */
export function chatsFromText(text: string | null): ReadonlyMap<string, string> {
  let stored: unknown;
  try {
    stored = JSON.parse(text ?? "[]");
  } catch {
    return new Map();
  }
  if (!Array.isArray(stored)) return new Map();
  const pairs = stored.filter((pair): pair is [string, string] =>
    Array.isArray(pair) && pair.length === 2 && typeof pair[0] === "string" && typeof pair[1] === "string");
  return new Map(pairs);
}

/**
 * What the toggle runs when a step never lands, so a terminal is never left parked with neither its pane nor a chat
 * pane: a split or a keep that never lands after a park or a close keeps the terminal right of the focused pane again.
 * Before a park or a close nothing has gone, so nothing is undone; a swap that never lands leaves a pane that already
 * shows, only in another place.
 *
 * @param {readonly Step[]} ran - The steps that landed, in order.
 * @param {Step} failed - The step that never landed.
 * @returns {readonly Step[]} The steps to run; none when nothing needs undoing.
 */
export function recovery(ran: readonly Step[], failed: Step): readonly Step[] {
  if (failed.command !== "pane.split" && failed.command !== "terminal.keep") return [];
  if (!ran.some(step => step.command === "terminal.park" || step.command === "pane.close")) return [];
  const terminal = failed.command === "pane.split" ? failed.args.props.terminal : failed.args.terminal;
  return [{ command: "terminal.keep", args: { terminal, place: "right" } }];
}

/**
 * Whether the toggle shows as on: the focused pane is a chat pane.
 *
 * @param {FocusRow | undefined} focus - The app's focus.
 * @param {readonly PaneRow[]} panes - Every pane, as listed now.
 * @returns {boolean} True while a chat pane has the focus.
 */
export function showsChat(focus: FocusRow | undefined, panes: readonly PaneRow[]): boolean {
  return focusedRow(focus, panes)?.mod === CHAT_MOD;
}
