// What the chat toggle stores before it parks a terminal or closes a chat pane, and what a later instance does with what an
// earlier one left: a mods reload can stop a toggle after such a command and before the terminal has a pane or a chat pane
// again, which leaves it with neither. The toggle stores an intent before the command and clears it when it ends, so an
// intent found at a start belongs to a toggle that never ended. A command sent before the reload may apply after it, so the
// toggle also marks the intent when it sends the terminal's keep, and a restarted app lists another machine's panes and
// terminals late, so an intent is dropped or repaired only once what it says is certain and else waits. A parked terminal
// with no intent is left alone: Herdr parks terminals for other reasons too. The stored text comes from storage, so each
// entry is checked.
import { CHAT_MOD, heir, type PaneRow, type Step } from "./pane-swap.ts";

/** How long at most a command is waited for to show in the pane list. */
export const LAND_TIMEOUT_MS = 5000;

/**
 * A terminal a toggle is taking a pane from. `at` is when it was stored, in milliseconds; `anchor` is the pane it is kept
 * beside to put it back, absent when it has none; `closing` is the chat pane a turn-back is closing, absent for a park;
 * `keptAt` is when its keep was sent, absent before that.
 */
export type PendingToggle = { terminal: string; at: number; anchor?: string; closing?: string; keptAt?: number };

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
 *   text is dropped, a time that is not a number reads as long ago, and a keep's time that is not a number is dropped.
 */
function intentOf(entry: unknown): PendingToggle | undefined {
  if (typeof entry !== "object" || entry === null) return undefined;
  const { terminal, at, anchor, closing, keptAt } = entry as Partial<Record<keyof PendingToggle, unknown>>;
  if (typeof terminal !== "string" || terminal === "") return undefined;
  const kept = timeOf(keptAt);
  return {
    terminal,
    at: timeOf(at) ?? 0,
    ...(typeof anchor === "string" ? { anchor } : {}),
    ...(typeof closing === "string" ? { closing } : {}),
    ...(kept === undefined ? {} : { keptAt: kept }),
  };
}

/**
 * A stored time.
 *
 * @param {unknown} value - What an entry holds where a time goes.
 * @returns {number | undefined} The time; undefined for anything but a finite number.
 */
function timeOf(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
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
 * The stored text with the keep of a terminal marked as sent, so a later instance waits for it before it sends another.
 *
 * @param {string | null} text - The stored text.
 * @param {string} terminal - The terminal whose keep is sent.
 * @param {number} now - The time it is sent, in milliseconds.
 * @returns {string} A JSON list of the intents; a terminal with none gets none.
 */
export function withKeepSent(text: string | null, terminal: string, now: number): string {
  return JSON.stringify(
    pendingFromText(text).map((pending) => (pending.terminal === terminal ? { ...pending, keptAt: now } : pending)),
  );
}

/**
 * The stored text with every time that is ahead of the clock counted as the time it was first found ahead: a clock set
 * back would otherwise be waited for until it caught up. The count is remembered because this text may never be stored:
 * a time counted as now at each look would then never be 5 s old.
 *
 * @param {string | null} text - The stored text.
 * @param {number} now - The time now, in milliseconds.
 * @param {Map<number, number>} counted - What each time found ahead of the clock is counted as; this call adds to it.
 * @returns {string} A JSON list of the intents.
 */
export function withTimesNotAfter(text: string | null, now: number, counted: Map<number, number>): string {
  const countedAs = (time: number): number => {
    const first = counted.get(time);
    if (first === undefined && time <= now) return time;
    const held = Math.min(first ?? now, now);
    counted.set(time, held);
    return held;
  };
  return JSON.stringify(
    pendingFromText(text).map((pending) => ({
      ...pending,
      at: countedAs(pending.at),
      ...(pending.keptAt === undefined ? {} : { keptAt: countedAs(pending.keptAt) }),
    })),
  );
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
 * The machine a terminal or a pane is on.
 *
 * @param {string} terminal - The terminal's address: `<machine>/<id>` on another machine, a bare id on this computer.
 * @returns {string | null} The machine's name, or null for this computer.
 */
export function machineOf(terminal: string): string | null {
  const slash = terminal.lastIndexOf("/");
  return slash > 0 ? terminal.slice(0, slash) : null;
}

/**
 * The chat panes that were closed: known, not listed, and of a machine whose panes are listed. The panes of another
 * machine come later than this computer's after a start and go while it is away, so a chat pane missing then is not gone.
 *
 * @param {ReadonlyMap<string, string>} chats - Each chat pane the toggle knows, with its terminal.
 * @param {readonly PaneRow[]} panes - Every pane, as listed now.
 * @param {readonly MachineState[]} machines - The machines, each with its layout state.
 * @returns {readonly string[]} The ids of the chat panes to forget.
 */
export function closedChats(
  chats: ReadonlyMap<string, string>,
  panes: readonly PaneRow[],
  machines: readonly MachineState[],
): readonly string[] {
  const listed = new Set(panes.map((row) => row.pane));
  const ready = new Set(machines.filter(({ layout }) => layout === "ready").map(({ name }) => name));
  const told = new Set(panes.map((row) => machineOf(row.pane)).filter((name) => ready.has(name)));
  return [...chats.keys()].filter((pane) => !listed.has(pane) && told.has(machineOf(pane)));
}

/**
 * Whether what is listed of a terminal's machine can be judged: until its layout is ready its panes may not be listed and
 * no command can change them, and until one of its terminals is listed a terminal that is missing may only be late.
 *
 * @param {string} terminal - The terminal's address.
 * @param {Pick<StartSnapshot, "machines" | "terminals">} seen - The machines and the terminals listed.
 * @returns {boolean} True once its machine is listed with a ready layout and some terminal of it is listed.
 */
function machineListed(terminal: string, seen: Pick<StartSnapshot, "machines" | "terminals">): boolean {
  const name = machineOf(terminal);
  return (
    seen.machines.some((machine) => machine.name === name && machine.layout === "ready") &&
    seen.terminals.some((other) => machineOf(other) === name)
  );
}

/**
 * Whether a command sent at a time may still apply: its effect is waited for up to the landing limit.
 *
 * @param {number} sent - When it was sent, or when its intent was stored, in milliseconds.
 * @param {number} now - The time now, in milliseconds.
 * @returns {boolean} True while less than the landing limit has passed.
 */
function mayStillApply(sent: number, now: number): boolean {
  return now - sent < LAND_TIMEOUT_MS;
}

/**
 * What a terminal that exists and stands nowhere comes to: it is repaired, once no keep sent for it may still apply.
 *
 * @param {PendingToggle} intent - The stored intent.
 * @param {number} now - The time now, in milliseconds.
 * @returns {Answer} What to do with it.
 */
function nowhereAnswer({ keptAt }: PendingToggle, now: number): Answer {
  return keptAt !== undefined && mayStillApply(keptAt, now) ? "wait" : "repair";
}

/**
 * Decides one intent. Nothing is decided while the pane list is empty or the terminal's machine is not listed. A terminal
 * that still has its pane, or stands behind the chat pane its turn-back is closing, may yet lose it to the command sent
 * before the reload, so it waits for the landing limit. After that, or behind any other listed chat pane, it needs nothing.
 * A terminal that exists and stands nowhere is repaired, once the landing limit has passed since any keep sent for it.
 *
 * @param {PendingToggle} intent - The stored intent.
 * @param {StartSnapshot} seen - What is listed now.
 * @returns {Answer} What to do with it.
 */
function answerFor(intent: PendingToggle, seen: StartSnapshot): Answer {
  const { terminal, at, closing } = intent;
  if (seen.panes.length === 0 || !machineListed(terminal, seen)) return "wait";
  const behind = seen.panes.filter((row) => row.mod === CHAT_MOD && seen.chats.get(row.pane) === terminal);
  const going = seen.panes.some((row) => row.terminal === terminal) || behind.some((row) => row.pane === closing);
  if (going) return mayStillApply(at, seen.now) ? "wait" : "clear";
  if (behind.length > 0 || !seen.terminals.includes(terminal)) return "clear";
  return nowhereAnswer(intent, seen.now);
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
