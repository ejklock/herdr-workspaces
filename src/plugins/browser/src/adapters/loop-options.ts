// What the loop does with a command whose adapter failed. Its one warning goes to the pane's log (`./log.ts`).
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
