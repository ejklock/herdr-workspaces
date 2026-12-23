// What the chat toggle runs to turn the focused terminal pane into its chat in the same place, and back. Herdr cannot
// put a mod inside an existing pane, so the terminal is parked, which keeps it running with its history, and a chat pane
// is split off beside it; turning back keeps the terminal again and closes the chat pane. Herdr gives a pane that goes
// its width to the pane on its left, or on its right when it is the first of its tab, and splits only to the right, so
// the pane that took the width is split and the new pane swapped to the left when the terminal stood first: it then takes
// the same place and width. Turning back moves no pane: a chat pane that stands first has its terminal kept right of it
// before it closes, so the terminal takes its width, and any other chat pane closes first and the terminal is kept right
// of the pane that took its width. A pane alone in its tab is split first, since parking or closing it would close the
// tab. A keep places the terminal by focus, so it is checked to have landed beside the pane it was kept beside.

/** The mod a chat pane runs. */
export const CHAT_MOD = "chat-view";

/** The part of one entry of the app's pane list the toggle reads; `terminal` is null and `mod` set for a mod pane. */
export type PaneRow = { pane: string; tab: string; terminal: string | null; mod?: string | undefined };

/** The part of the app's focus the toggle reads. */
export type FocusRow = { pane: string | null; terminal: string | null };

/** One app command the toggle runs, with its arguments. */
export type Step =
  | {
      command: "pane.split";
      args: { pane: string; direction: "right"; mod: typeof CHAT_MOD; props: { terminal: string } };
    }
  | { command: "terminal.park"; args: { terminal: string } }
  | { command: "pane.focus"; args: { pane: string } }
  | { command: "terminal.keep"; args: { terminal: string; place: "right" } }
  | { command: "pane.close"; args: { pane: string } }
  | { command: "pane.swap"; args: { pane: string; direction: "left" } };

/** A swap to the left whose pane shows only once the steps before it landed: the chat pane opened for the terminal. */
export type PendingSwap = { swapLeft: "chat"; terminal: string };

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
    : (panes.find((row) => focus.pane !== null && row.pane === focus.pane) ??
      panes.find((row) => focus.terminal !== null && row.terminal === focus.terminal));

/**
 * The pane that takes a pane's width when it goes: the one listed just before it in its tab, else the one just after.
 *
 * @param {PaneRow} row - The pane that goes.
 * @param {readonly PaneRow[]} panes - Every pane, as listed now.
 * @returns {{ pane: string; first: boolean } | undefined} That pane, and whether the pane that goes is the first of its
 *   tab; undefined when it is alone in its tab.
 */
export function heir(row: PaneRow, panes: readonly PaneRow[]): { pane: string; first: boolean } | undefined {
  const tab = panes.filter((other) => other.tab === row.tab);
  const at = tab.findIndex((other) => other.pane === row.pane);
  const before = tab[at - 1];
  if (before !== undefined) return { pane: before.pane, first: false };
  const after = tab[at + 1];
  return after === undefined ? undefined : { pane: after.pane, first: true };
}

/**
 * Decides what the toggle runs for the focused pane. A terminal pane is parked, the pane that took its width is split to
 * the right with a chat pane for the terminal, and that chat pane is swapped to the left when the terminal stood first.
 * A chat pane the toggle opened that does not stand first is closed and its terminal kept right of the pane that took
 * its width; one that stands first, or alone, has its terminal kept right of it and is then closed, so the terminal takes
 * its place. A pane alone in its tab is split, or has its terminal kept beside it, first. No turning back moves a pane.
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
    const split = (pane: string): Step => ({
      command: "pane.split",
      args: { pane, direction: "right", mod: CHAT_MOD, props: { terminal } },
    });
    const park: Step = { command: "terminal.park", args: { terminal } };
    if (next === undefined) return [split(row.pane), park];
    return next.first ? [park, split(next.pane), { swapLeft: "chat", terminal }] : [park, split(next.pane)];
  }
  const terminal = seen.chats.get(row.pane);
  if (row.mod !== CHAT_MOD || terminal === undefined) return [];
  // terminal.keep places the terminal right of the focused pane.
  const keep: Step = { command: "terminal.keep", args: { terminal, place: "right" } };
  // A chat pane that stands first, or alone, is kept beside while it still stands: when it then closes, its width goes
  // to the pane on its right, which is the terminal, so no pane has to move afterwards.
  if (next === undefined || next.first) {
    return [
      { command: "pane.focus", args: { pane: row.pane } },
      keep,
      { command: "pane.close", args: { pane: row.pane } },
    ];
  }
  return [
    { command: "pane.close", args: { pane: row.pane } },
    { command: "pane.focus", args: { pane: next.pane } },
    keep,
  ];
}

/**
 * Decides what the toggle runs to turn back the chat pane that stands in for a terminal, whatever pane has the focus:
 * the chat pane is focused first, then the steps for a focused chat pane run, so the terminal gets that pane's place.
 *
 * @param {string} terminal - The terminal whose chat pane is turned back.
 * @param {readonly PaneRow[]} panes - Every pane, as listed now.
 * @param {ReadonlyMap<string, string>} chats - Each chat pane the toggle opened, with its terminal.
 * @returns {readonly (Step | PendingSwap)[]} The commands in order; none when no listed chat pane the toggle opened
 *   stands in for the terminal.
 */
export function decideBack(
  terminal: string,
  panes: readonly PaneRow[],
  chats: ReadonlyMap<string, string>,
): readonly (Step | PendingSwap)[] {
  const row = panes.find((other) => other.mod === CHAT_MOD && chats.get(other.pane) === terminal);
  if (row === undefined) return [];
  const steps = decide({ focus: { pane: row.pane, terminal: null }, panes, chats });
  const first = steps[0];
  // A chat pane that stands first or alone is already focused first, since its terminal is kept beside it while it stands.
  const focused =
    first !== undefined && "command" in first && first.command === "pane.focus" && first.args.pane === row.pane;
  return focused ? steps : [{ command: "pane.focus", args: { pane: row.pane } }, ...steps];
}

/** The mod the toggle block runs as: a command run as `chat.<command>` is delivered to it as `<command>`. */
const TOGGLE_MOD = "chat";

/** The start of the command that turns a terminal's chat pane back; the terminal follows it. */
const BACK_PREFIX = "back:";

/**
 * The command the chat view's Terminal button runs to turn the chat pane of a terminal back, whichever pane has the focus.
 *
 * @param {string} terminal - The terminal whose chat pane is turned back.
 * @returns {string} The command, to run through Herdr's `run`.
 */
export function backCommand(terminal: string): string {
  return `${TOGGLE_MOD}.${BACK_PREFIX}${terminal}`;
}

/**
 * The terminal a command asks to turn back into its pane.
 *
 * @param {string} command - A command as the toggle block receives it, without the mod's name.
 * @returns {string | undefined} The terminal the command names; undefined for any other command and for an empty name.
 */
export function backTerminalOf(command: string): string | undefined {
  const named = command.startsWith(BACK_PREFIX) ? command.slice(BACK_PREFIX.length) : "";
  return named === "" ? undefined : named;
}

/** The start of the command that turns one pane into its chat, or a chat pane back; the pane follows it. */
const PANE_PREFIX = "pane:";

/**
 * The command a pane header's chat button runs to turn its own pane into its chat, or a chat pane back into its
 * terminal, whichever pane has the focus.
 *
 * @param {string} pane - The pane the button sits on.
 * @returns {string} The command, to run through Herdr's `run`.
 */
export function paneCommand(pane: string): string {
  return `${TOGGLE_MOD}.${PANE_PREFIX}${pane}`;
}

/**
 * The pane a command asks to turn into its chat or back.
 *
 * @param {string} command - A command as the toggle block receives it, without the mod's name.
 * @returns {string | undefined} The pane the command names; undefined for any other command and for an empty name.
 */
export function paneOfCommand(command: string): string | undefined {
  const named = command.startsWith(PANE_PREFIX) ? command.slice(PANE_PREFIX.length) : "";
  return named === "" ? undefined : named;
}

/**
 * Decides what the toggle runs for a pane a header's button names: the steps it runs for that pane focused, whichever
 * pane has the focus, since every step names its pane or terminal.
 *
 * @param {string} pane - The pane the button sits on.
 * @param {readonly PaneRow[]} panes - Every pane, as listed now.
 * @param {ReadonlyMap<string, string>} chats - Each chat pane the toggle opened, with its terminal.
 * @returns {readonly (Step | PendingSwap)[]} The commands in order; none when the pane is not listed, or is neither a
 *   terminal nor a chat pane the toggle opened.
 */
export function decidePane(
  pane: string,
  panes: readonly PaneRow[],
  chats: ReadonlyMap<string, string>,
): readonly (Step | PendingSwap)[] {
  return decide({ focus: { pane, terminal: null }, panes, chats });
}

/**
 * The step a planned one runs as: a pending swap gets the chat pane it moves, from the panes and chat panes known now.
 *
 * @param {Step | PendingSwap} planned - A step of the decision.
 * @param {readonly PaneRow[]} panes - Every pane, as listed now.
 * @param {ReadonlyMap<string, string>} chats - Each chat pane the toggle opened, with its terminal.
 * @returns {Step | undefined} The step; undefined for a swap whose pane is not listed.
 */
export function resolve(
  planned: Step | PendingSwap,
  panes: readonly PaneRow[],
  chats: ReadonlyMap<string, string>,
): Step | undefined {
  if (!("swapLeft" in planned)) return planned;
  const moved = panes.find((row) => row.mod === CHAT_MOD && chats.get(row.pane) === planned.terminal);
  return moved === undefined ? undefined : { command: "pane.swap", args: { pane: moved.pane, direction: "left" } };
}

/**
 * The terminals a decision's steps are about.
 *
 * @param {readonly (Step | PendingSwap)[]} steps - The commands the decision gave.
 * @returns {readonly string[]} Each terminal a step names, once, in the order first named.
 */
export function terminalsOf(steps: readonly (Step | PendingSwap)[]): readonly string[] {
  const named = steps.flatMap((step) => {
    if ("swapLeft" in step) return [step.terminal];
    if (step.command === "pane.split") return [step.args.props.terminal];
    return step.command === "terminal.park" || step.command === "terminal.keep" ? [step.args.terminal] : [];
  });
  return [...new Set(named)];
}

/** How many times a keep that landed beside the wrong pane is put right before the toggle stops. */
const KEEP_REPAIRS = 2;

/** Where a keep put the terminal: right of its anchor pane, beside another pane, or not listed yet. */
export type KeepPlacement = "placed" | "misplaced" | "pending";

/** What to run for a misplaced keep: the steps that put it right, or the warning that says the toggle gave up. */
export type KeepRepair = { steps: readonly Step[] } | { warning: string };

/**
 * The pane a keep places the terminal beside: `terminal.keep` places by focus, so it is the pane the last focus step named.
 *
 * @param {readonly Step[]} ran - The steps that landed, in order.
 * @returns {string | undefined} That pane; undefined when no focus step ran.
 */
export function anchorOf(ran: readonly Step[]): string | undefined {
  for (let at = ran.length - 1; at >= 0; at -= 1) {
    const step = ran[at];
    if (step?.command === "pane.focus") return step.args.pane;
  }
  return undefined;
}

/**
 * Whether a keep put the terminal's pane immediately right of its anchor pane, in the anchor's tab. Herdr lists a tab's
 * panes left to right, so a terminal listed anywhere else landed beside the wrong pane, which is an answer apart from
 * not being listed yet.
 *
 * @param {string} terminal - The terminal that was kept.
 * @param {string | undefined} anchor - The pane it was kept beside; none to check against when undefined.
 * @param {readonly PaneRow[]} panes - Every pane, as listed now.
 * @returns {KeepPlacement} `pending` until a pane shows the terminal, then `placed` or `misplaced`.
 */
export function keepPlacement(terminal: string, anchor: string | undefined, panes: readonly PaneRow[]): KeepPlacement {
  const kept = panes.find((row) => row.terminal === terminal);
  if (kept === undefined) return "pending";
  if (anchor === undefined) return "placed";
  const anchorRow = panes.find((row) => row.pane === anchor);
  if (anchorRow === undefined || anchorRow.tab !== kept.tab) return "misplaced";
  const tab = panes.filter((row) => row.tab === anchorRow.tab);
  return tab.findIndex((row) => row.pane === kept.pane) === tab.findIndex((row) => row.pane === anchor) + 1
    ? "placed"
    : "misplaced";
}

/**
 * What to run for a keep that landed beside the wrong pane: park the terminal, focus the anchor pane and keep it again,
 * up to twice; after that the toggle stops and leaves the terminal where it is.
 *
 * @param {string} terminal - The terminal that was kept.
 * @param {string} anchor - The pane it has to be kept beside.
 * @param {number} repairs - How many times it was put right already.
 * @returns {KeepRepair} The steps to run, or the warning that the toggle stopped.
 */
export function repairKeep(terminal: string, anchor: string, repairs: number): KeepRepair {
  if (repairs >= KEEP_REPAIRS) {
    return {
      warning: `Terminal ${terminal} landed beside the wrong pane and was not put right after ${KEEP_REPAIRS} tries; it stays where it is.`,
    };
  }
  return {
    steps: [
      { command: "terminal.park", args: { terminal } },
      { command: "pane.focus", args: { pane: anchor } },
      { command: "terminal.keep", args: { terminal, place: "right" } },
    ],
  };
}

/**
 * Whether the step before a keep shows: `terminal.keep` places by focus, so it must not run before the focus step it
 * follows has shown in the app's focus.
 *
 * @param {Step} step - The step that ran.
 * @param {FocusRow | undefined} focus - The app's focus now.
 * @returns {boolean} True for a step that names its own target, which has no focus to await, and for a focus step once
 *   the focus is the pane it named.
 */
export function focusShown(step: Step, focus: FocusRow | undefined): boolean {
  return step.command !== "pane.focus" || focus?.pane === step.args.pane;
}

/**
 * Where a pane stands among the panes of its tab.
 *
 * @param {string} pane - The pane's id.
 * @param {readonly PaneRow[]} panes - Every pane, as listed.
 * @returns {number} Its index in its tab's panes; -1 when it is not listed.
 */
function placeInTab(pane: string, panes: readonly PaneRow[]): number {
  const tab = panes.find((row) => row.pane === pane)?.tab;
  return panes.filter((row) => row.tab === tab).findIndex((row) => row.pane === pane);
}

/**
 * The chat panes the toggle still knows: those the pane list holds.
 *
 * @param {ReadonlyMap<string, string>} chats - Each chat pane the toggle opened, with its terminal.
 * @param {readonly PaneRow[]} panes - Every pane, as listed now.
 * @returns {ReadonlyMap<string, string>} The same map without the panes that are gone.
 */
export function forgetClosed(
  chats: ReadonlyMap<string, string>,
  panes: readonly PaneRow[],
): ReadonlyMap<string, string> {
  const listed = new Set(panes.map((row) => row.pane));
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
  const known = new Set(before.map((row) => row.pane));
  return after.find((row) => row.mod === CHAT_MOD && !known.has(row.pane))?.pane;
}

/**
 * The panes without the chat panes that opened since a split was sent.
 *
 * @param {readonly PaneRow[]} rows - The panes listed now.
 * @param {ReadonlySet<string>} listed - The ids of the panes listed as the split was sent.
 * @returns {readonly PaneRow[]} The panes that split did not open.
 */
export function withoutOpenedSince(rows: readonly PaneRow[], listed: ReadonlySet<string>): readonly PaneRow[] {
  return rows.filter((row) => row.mod !== CHAT_MOD || listed.has(row.pane));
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
export function remembered(
  chats: ReadonlyMap<string, string>,
  step: Step,
  before: readonly PaneRow[],
  after: readonly PaneRow[],
): ReadonlyMap<string, string> {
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
      return !after.some((row) => row.terminal === step.args.terminal);
    case "terminal.keep":
      return after.some((row) => row.terminal === step.args.terminal);
    case "pane.close":
      return !after.some((row) => row.pane === step.args.pane);
    case "pane.swap":
      return (
        placeInTab(step.args.pane, after) >= 0 && placeInTab(step.args.pane, after) < placeInTab(step.args.pane, before)
      );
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
  if (step.command === "terminal.keep") pane = after.find((row) => row.terminal === step.args.terminal)?.pane;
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
  const pairs = stored.filter(
    (pair): pair is [string, string] =>
      Array.isArray(pair) && pair.length === 2 && typeof pair[0] === "string" && typeof pair[1] === "string",
  );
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
  if (!ran.some((step) => step.command === "terminal.park" || step.command === "pane.close")) return [];
  const terminal = failed.command === "pane.split" ? failed.args.props.terminal : failed.args.terminal;
  return [{ command: "terminal.keep", args: { terminal, place: "right" } }];
}
