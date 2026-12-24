// What a new space from a folder asks of the host, step by step: the store is read first, then Edit opens when the active
// workspace names no core, or a folder is picked on this computer or chosen on a remote machine. Pure: it imports no Herdr
// and no kit.

import { newSpaceIsLocal, newSpaceStep } from "#kernel/new-space.ts";
import { storeHome, storePaths } from "#kernel/store.ts";
import type { Command, Model } from "#ui/spaces/model.ts";

/**
 * The workspace store file this window uses.
 *
 * @param {Model} model - The model.
 * @returns {string} Its path.
 */
export const storeFile = (model: Model): string => storePaths(storeHome(model.home.shared, model.home.app)).file;

/**
 * The command that settles the store a new space is made against: before any store is read, it waits for the file instead of
 * making the space on this computer's core.
 *
 * @param {Model} model - The model.
 * @returns {Command} The command.
 */
export const settleStore = (model: Model): Command => ({
  type: "settleStore",
  store: model.store,
  path: storeFile(model),
});

/**
 * What a new space from a folder does once its store is settled: it opens Edit when the active workspace names no core;
 * otherwise it asks the system picker on this computer or opens the folder chooser for a remote machine.
 *
 * @param {Model} model - The model.
 * @param {Model["store"]} store - The settled store.
 * @returns {readonly Command[]} The commands.
 */
export function afterSettled(model: Model, store: Model["store"]): readonly Command[] {
  const step = newSpaceStep(store, model.active);
  if ("edit" in step) return [{ type: "openWorkspaceDialog", workspace: step.edit }];
  if (!newSpaceIsLocal(store, model.active, model.machines)) {
    return [
      {
        type: "openOverlay",
        spec: {
          mod: "workspaces",
          kind: "dialog",
          width: 520,
          height: 440,
          props: { role: "folder-chooser", machine: step.create.machine, create: step.create },
        },
      },
    ];
  }
  return [{ type: "pickFolder", create: step.create }];
}
