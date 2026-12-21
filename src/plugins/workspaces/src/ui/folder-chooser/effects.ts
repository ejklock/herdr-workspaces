// What the chooser's commands do against the machine and the path field. The host's calls are handed in, so nothing here
// imports Herdr: the role gives the machine's `exec`.
import { folderListArgs } from "#kernel/folders.ts";
import type { TextField } from "#ui/field/index.ts";
import {
  LIST_TIMEOUT_MS,
  type FocusFieldCommand,
  type FolderChooserMsg,
  type ListFolderCommand,
  type SetFieldCommand,
} from "./model.ts";

/** Runs a program on a machine, as Herdr's `exec` does. */
export type ExecOnMachine = (
  command: string,
  args: string[],
  options: { on: string; timeout: number },
) => Promise<unknown>;

/**
 * The adapters of the chooser's own commands.
 *
 * @param {ExecOnMachine} exec - Runs the listing script on the machine.
 * @param {() => TextField | undefined} field - The path field of the view the commands belong to, once the view made it.
 * @returns {object} The adapters of `listFolder`, `setField` and `focusField`.
 */
export function folderChooserAdapters(exec: ExecOnMachine, field: () => TextField | undefined) {
  return {
    /** A listing that fails or never answers is an outcome for the program to show, not a failure of the command. */
    listFolder: async (command: ListFolderCommand): Promise<FolderChooserMsg> => {
      const outcome = await exec("sh", folderListArgs(command.path, command.hidden), {
        on: command.machine,
        timeout: LIST_TIMEOUT_MS,
      }).catch((error: unknown) => error);
      return { type: "listed", request: command.request, outcome };
    },
    setField: (command: SetFieldCommand): void => {
      field()?.set(command.text);
    },
    focusField: (_command: FocusFieldCommand): void => {
      field()?.focus();
    },
  };
}
