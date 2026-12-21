// What the chat toggle stores before it parks a terminal or closes a chat pane, and what a later instance does with what an
// earlier one left: a mods reload can stop a toggle after such a command and before the terminal has a pane or a chat pane
// again, which leaves it with neither. The toggle stores an intent before the command and clears it when it ends, so an
// intent found at a start belongs to a toggle that never ended. A command sent before the reload may apply after it, and a
// restarted app lists another machine's panes and terminals late, so an intent is dropped only once what it says is certain
// and else waits. A parked terminal with no intent is left alone: Herdr parks terminals for other reasons too. The stored
// text comes from storage, so each entry is checked.
import { CHAT_MOD, heir, type PaneRow, type Step } from "./pane-swap.ts";

/** How long at most a command is waited for to show in the pane list. */
export const LAND_TIMEOUT_MS = 5000;

/**
 * A terminal a toggle is taking a pane from. `at` is when it was stored, in milliseconds; `anchor` is the pane it is kept
 * beside to put it back, absent when it has none; `closing` is the chat pane a turn-back is closing, absent for a park.
 */
export type PendingToggle = { terminal: string; at: number; anchor?: string; closing?: string };

/** The steps that give one terminal its pane back. */
export type Repair = { terminal: string; steps: readonly Step[] };

/**
 * What the stored intents come to: what to run, the terminals whose intent is done once that ran, and the terminals whose
 * intent cannot be decided yet and is kept.
 */
export type Repairs = { repairs: readonly Repair[]; cleared: readonly string[]; waiting: readonly string[] };

/** A machine as the app lists it, with the state of its layout; a null name is this computer. */
export type MachineState = { name: string | null; layout: string };

/** What a starting toggle sees. */
export type StartSnapshot = {
  /** Every pane, as listed now. */
  panes: readonly PaneRow[];
  /** Each chat pane the toggle knows, with its terminal. */
  chats: ReadonlyMap<string, string>;
  /** The addresses of the terminals that exist. */
  terminals: readonly string[];
  /** The machines, each with its layout state. */
  machines: readonly MachineState[];
  /** The time now, in milliseconds. */
  now: number;
};

/** What one intent comes to. */
type Answer = "repair" | "clear" | "wait";

/**
 * One stored entry as an intent.
 *
 * @param {unknown} entry - An entry of the stored list.
 * @returns {PendingToggle | undefined} The intent; undefined for an entry that names no terminal. A pane name that is not
 *   text is dropped, and a time that is not a number reads as long ago.
 */
function intentOf(entry: unknown): PendingToggle | undefined {
  if (typeof entry !== "object" || entry === null) return undefined;
  const { terminal, at, anchor, closing } = entry as Partial<Record<keyof PendingToggle, unknown>>;
  if (typeof terminal !== "string" || terminal === "") return undefined;
  return {
    terminal,
    at: typeof at === "number" && Number.isFinite(at) ? at : 0,
    ...(typeof anchor === "string" ? { anchor } : {}),
    ...(typeof closing === "string" ? { closing } : {}),
  };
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
 * The intent to store before a command that takes a pane away: the park of a terminal, or the close of a chat pane. It
 * names the pane that takes the width of the pane that goes, which stays.
 *
 * @param {Step} step - The command about to run.
 * @param {Pick<StartSnapshot, "panes" | "chats" | "now">} seen - The panes and chat panes before it runs, and the time.
 * @returns {PendingToggle | undefined} The intent; undefined for any other command and for the close of a pane that stands
 *   in for no terminal. It names no anchor when the pane that goes is alone in its tab or is not listed.
 */
export function pendingBefore(
  step: Step,
  seen: Pick<StartSnapshot, "panes" | "chats" | "now">,
): PendingToggle | undefined {
  const leaving = (terminal: string, row: PaneRow | undefined): PendingToggle => {
    const anchor = row === undefined ? undefined : heir(row, seen.panes)?.pane;
    return { terminal, at: seen.now, ...(anchor === undefined ? {} : { anchor }) };
  };
  if (step.command === "terminal.park") {
    const { terminal } = step.args;
    return leaving(
      terminal,
      seen.panes.find((row) => row.terminal === terminal),
    );
  }
  if (step.command !== "pane.close") return undefined;
  const { pane } = step.args;
  const terminal = seen.chats.get(pane);
  if (terminal === undefined) return undefined;
  const row = seen.panes.find((other) => other.pane === pane);
  return { ...leaving(terminal, row), closing: pane };
}

/**
 * Whether the layout of the machine a terminal is on is ready: until then its panes and terminals may not be listed, and
 * no command can change them.
 *
 * @param {string} terminal - The terminal's address: `<machine>/<id>` on another machine, a bare id on this computer.
 * @param {readonly MachineState[]} machines - The machines the app lists.
 * @returns {boolean} True once its machine is listed with a ready layout.
 */
function machineReady(terminal: string, machines: readonly MachineState[]): boolean {
  const slash = terminal.lastIndexOf("/");
  const name = slash > 0 ? terminal.slice(0, slash) : null;
  return machines.some((machine) => machine.name === name && machine.layout === "ready");
}

/**
 * Decides one intent. Nothing is decided while the pane list is empty or the terminal's machine is not ready. A terminal
 * that still has its pane, or stands behind the chat pane its turn-back is closing, may yet lose it to the command sent
 * before the reload, so it waits for the landing limit. After that, or behind any other listed chat pane, it needs nothing.
 * A terminal that exists and stands nowhere is repaired.
 *
 * @param {PendingToggle} intent - The stored intent.
 * @param {StartSnapshot} seen - What is listed now.
 * @returns {Answer} What to do with it.
 */
function answerFor({ terminal, at, closing }: PendingToggle, seen: StartSnapshot): Answer {
  if (seen.panes.length === 0 || !machineReady(terminal, seen.machines)) return "wait";
  const behind = seen.panes.filter((row) => row.mod === CHAT_MOD && seen.chats.get(row.pane) === terminal);
  const going = seen.panes.some((row) => row.terminal === terminal) || behind.some((row) => row.pane === closing);
  if (going) return seen.now - at < LAND_TIMEOUT_MS ? "wait" : "clear";
  return behind.length === 0 && seen.terminals.includes(terminal) ? "repair" : "clear";
}

/**
 * The repair of one terminal: it is kept right of the pane its intent names while that pane is listed, else right of the
 * focused pane.
 *
 * @param {PendingToggle} intent - The intent of the terminal.
 * @param {readonly PaneRow[]} panes - Every pane, as listed now.
 * @returns {Repair} The steps that give the terminal a pane.
 */
function repairOf({ terminal, anchor }: PendingToggle, panes: readonly PaneRow[]): Repair {
  const keep: Step = { command: "terminal.keep", args: { terminal, place: "right" } };
  const beside = panes.find((row) => row.pane === anchor);
  return {
    terminal,
    steps: beside === undefined ? [keep] : [{ command: "pane.focus", args: { pane: beside.pane } }, keep],
  };
}

/**
 * Decides what a starting toggle does with the intents it finds, each on its own: repair it, clear it, or keep it to be
 * looked at again.
 *
 * @param {readonly PendingToggle[]} pending - The stored intents.
 * @param {StartSnapshot} seen - What is listed now.
 * @returns {Repairs} The repairs to run, the terminals whose intent is done once they ran, and those that wait.
 */
export function decideRepair(pending: readonly PendingToggle[], seen: StartSnapshot): Repairs {
  const answered = pending.map((intent) => ({ intent, answer: answerFor(intent, seen) }));
  return {
    repairs: answered.filter(({ answer }) => answer === "repair").map(({ intent }) => repairOf(intent, seen.panes)),
    cleared: answered.filter(({ answer }) => answer !== "wait").map(({ intent }) => intent.terminal),
    waiting: answered.filter(({ answer }) => answer === "wait").map(({ intent }) => intent.terminal),
  };
}
