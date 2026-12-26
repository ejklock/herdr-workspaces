// The lines the chat toggle writes to the app's `chat-toggle.log`, one pure function per kind of line, so what a toggle leaves
// behind when it stops is readable without the app. Every line is one line of text.
import { terminalsOf, type PendingSwap, type Step } from "./pane-swap.ts";

/** The longest a line that carries an error's message may be, in characters. */
const MAX_ERROR_LINE = 300;

/**
 * Puts text on one line.
 *
 * @param {string} text - Text that may hold line breaks and runs of blanks.
 * @returns {string} The text with each run of whitespace turned into one space, and no blank at either end.
 */
const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

/**
 * Cuts a line that carries an error's message to the longest such a line may be.
 *
 * @param {string} line - A line of one line.
 * @returns {string} The line; one longer than 300 characters is cut to 300, ending in an ellipsis.
 */
const capped = (line: string): string =>
  line.length > MAX_ERROR_LINE ? `${line.slice(0, MAX_ERROR_LINE - 1)}…` : line;

/**
 * The line a chat pane whose pair was lost writes when it is found again.
 *
 * @param {string} pane - The chat pane's id.
 * @param {string} terminal - The terminal it stands in for.
 * @returns {string} The line.
 */
export const linkedLine = (pane: string, terminal: string): string => `chat pane ${pane} is tied to ${terminal} again`;

/**
 * The message of a thrown value, on one line.
 *
 * @param {unknown} error - What was thrown.
 * @returns {string} The error's message, or the value as text.
 */
const messageOf = (error: unknown): string => oneLine(error instanceof Error ? error.message : String(error));

/**
 * The line a toggle's start writes.
 *
 * @param {readonly (Step | PendingSwap)[]} steps - The commands the decision gave, in order.
 * @returns {string} The terminal the toggle is about, when a step names one, and the names of the steps in order.
 */
export function startLine(steps: readonly (Step | PendingSwap)[]): string {
  const names = steps.map((step) => ("swapLeft" in step ? "pane.swap" : step.command)).join(", ");
  const [terminal] = terminalsOf(steps);
  return terminal === undefined ? `started: steps ${names}` : `started: terminal ${terminal}; steps ${names}`;
}

/**
 * The line a step that showed in the pane list writes.
 *
 * @param {Step} step - The step that landed.
 * @param {number} ms - How long it took to show, in milliseconds.
 * @returns {string} The step's command and its time.
 */
export const landedLine = (step: Step, ms: number): string => `${step.command} landed after ${ms} ms`;

/**
 * The line a step that never showed in the pane list writes.
 *
 * @param {Step} step - The step that did not land.
 * @param {number} limitMs - How long it was waited for, in milliseconds.
 * @returns {string} The step's command and the limit, in seconds.
 */
export const notLandedLine = (step: Step, limitMs: number): string =>
  `${step.command} did not land within ${limitMs / 1000} s`;

/**
 * The line the recovery of a step that never landed writes.
 *
 * @param {number} undone - How many steps the recovery ran.
 * @param {boolean} restored - Whether the terminal got its pane back.
 * @returns {string} What the recovery came to.
 */
export function recoveryLine(undone: number, restored: boolean): string {
  if (undone === 0) return "recovery: nothing to undo";
  return restored ? "recovery: the terminal was put back in the tab" : "recovery: the terminal has no pane yet";
}

/**
 * The line the repair of a terminal an earlier toggle left parked writes.
 *
 * @param {string} terminal - The terminal, as its address is written.
 * @param {readonly Step[]} steps - The commands the repair runs, in order.
 * @returns {string} The terminal and the names of the commands, on one line.
 */
export function repairLine(terminal: string, steps: readonly Step[]): string {
  const names = steps.map((step) => step.command).join(", ");
  return oneLine(`repair: terminal ${terminal} had no pane and no chat pane; runs ${names}`);
}

/**
 * The line a thrown error writes.
 *
 * @param {unknown} error - What was thrown.
 * @returns {string} The message on one line, the whole line cut to 300 characters.
 */
export const errorLine = (error: unknown): string => capped(`error: ${messageOf(error)}`);

/**
 * The line a failing wait for a command writes.
 *
 * @param {unknown} error - What the wait threw.
 * @returns {string} The message on one line, the whole line cut to 300 characters.
 */
export const commandWaitLine = (error: unknown): string => capped(`the wait for a command failed: ${messageOf(error)}`);

/**
 * The line a toggle that stopped on its own writes.
 *
 * @param {string} reason - Why it stopped.
 * @returns {string} The reason on one line.
 */
export const stoppedLine = (reason: string): string => `stopped: ${oneLine(reason)}`;

/**
 * The line a toggle's end writes.
 *
 * @param {number} totalMs - How long the toggle ran, in milliseconds.
 * @returns {string} The total time.
 */
export const endLine = (totalMs: number): string => `ended after ${totalMs} ms`;

/**
 * The line a press that starts over a toggle that never finished writes.
 *
 * @param {number} ranMs - How long the earlier toggle had run, in milliseconds.
 * @returns {string} The time and what the press does.
 */
export const overrideLine = (ranMs: number): string =>
  `the earlier toggle never finished after ${ranMs} ms; this press starts anyway`;
