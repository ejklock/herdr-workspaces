// What the loop does with a command whose adapter failed and with the one warning it may give. The browser pane has no log of
// its own to write either to.
import type { CmdBase } from "@herdr-ade/view-program";

/**
 * What the loop does with a command whose adapter threw or rejected: the error goes on to the host as the failure of the
 * command's task, as a throw in an event handler did before the pane ran on the loop. No message of the program would show it
 * to a person.
 *
 * @param {CmdBase} _command - The command that failed.
 * @param {unknown} error - What the adapter threw or rejected with.
 * @returns {never} Never returns.
 * @throws {unknown} The adapter's own error.
 */
export function failTheTask(_command: CmdBase, error: unknown): never {
  throw error;
}

/**
 * Where the loop's one warning goes. The pane keeps no log, so the warning, which only says that a command waited out a render
 * it reached the host during, is dropped.
 *
 * @param {string} _message - The warning.
 */
export function dropWarning(_message: string): void {}
