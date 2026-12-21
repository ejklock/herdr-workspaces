// The adapters of the commands in `host-commands.ts`: each runs one command against Herdr through the host interpreter.
import type { CmdBase } from "@herdr-ade/view-program";
import { runHost } from "#adapters/host.ts";
import type { CloseOverlayCommand, OpenOverlayCommand, RunCommand, SetSharedCommand } from "./host-commands.ts";

/** One adapter per command type, for a program to run; a program adds its own beside them. */
export const hostAdapters = {
  setShared: (command: SetSharedCommand): void => {
    runHost({ verb: "setShared", key: command.key, value: command.value });
  },
  run: (command: RunCommand): void => {
    if (command.args === undefined) runHost({ verb: "run", name: command.name });
    else runHost({ verb: "run", name: command.name, args: command.args });
  },
  openOverlay: (command: OpenOverlayCommand): void => {
    runHost({ verb: "openOverlay", spec: command.spec });
  },
  closeOverlay: (command: CloseOverlayCommand): void => {
    runHost({ verb: "closeOverlay", id: command.id });
  },
};

/**
 * Where the loop's one warning goes, when a command reaches the host during a render and is deferred to after it: Herdr
 * gives a mod no log to write it to.
 *
 * @param {string} _message - The warning.
 * @returns {void}
 */
export function dropWarning(_message: string): void {
  // The command still runs, after the render; only the warning is lost.
}

/**
 * What the loop does with a command whose adapter threw or rejected: the error goes on to the host as the failure of the
 * command's task, as a throw in an event handler did before the sidebar ran on the loop. A mod has no log of its own to
 * write it to, and no message of the program would show it to a person.
 *
 * @param {CmdBase} _command - The command that failed.
 * @param {unknown} error - What the adapter threw or rejected with.
 * @returns {never} Never returns.
 * @throws {unknown} The adapter's own error.
 */
export function failTheTask(_command: CmdBase, error: unknown): never {
  throw error;
}
