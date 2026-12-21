// The lines the chat toggle writes to the app's `chat-toggle.log`, one pure function per kind of line, so what a toggle leaves
// behind when it stops is readable without the app. Every line is one line of text.
import type { PendingSwap, Step } from "./pane-swap.ts";

/** The longest a line that carries an error's message may be, in characters. */
const MAX_ERROR_LINE = 300;

/**
 * The terminal a decision's steps are about: the first step that names one.
 *
 * @param {readonly (Step | PendingSwap)[]} steps - The commands the decision gave.
 * @returns {string | undefined} The terminal; undefined when no step names one.
 */
function terminalOf(steps: readonly (Step | PendingSwap)[]): string | undefined {
  for (const step of steps) {
    if ("swapLeft" in step) return step.terminal;
    if (step.command === "pane.split") return step.args.props.terminal;
    if (step.command === "terminal.park" || step.command === "terminal.keep") return step.args.terminal;
  }
  return undefined;
}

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
  const terminal = terminalOf(steps);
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
