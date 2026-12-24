// What a new space asks of Herdr, for the key the header waits for and for the "+" menu's item. Pure: no Herdr, no kit.
import { newSpaceStep } from "#kernel/new-space.ts";
import type { Store } from "#kernel/store.ts";
import type { OpenOverlayCommand, RunCommand } from "./host-commands.ts";
import { workspaceDialogSpec } from "./workspace-look.ts";

/**
 * Makes a space on the active workspace's core, or opens the dialog that edits the workspace when it names none.
 *
 * @param {Store} store - The settled store.
 * @param {string | null} activeId - The active workspace's id; null for Default.
 * @returns {RunCommand | OpenOverlayCommand} The command.
 */
export function newSpaceCommand(store: Store, activeId: string | null): RunCommand | OpenOverlayCommand {
  const step = newSpaceStep(store, activeId);
  return "edit" in step
    ? { type: "openOverlay", spec: workspaceDialogSpec(step.edit) }
    : { type: "run", name: "space.new", args: step.create };
}
