// What every part of `update` shares: the step it returns, the step that changes nothing, and what a command that writes waits for.
// Pure: no Herdr, no kit.
import type { RowMenu } from "#list/column-rows.ts";
import type { ChangesCommand, ChangesModel } from "./model.ts";

/** The model after a message and the commands it asks for. */
export type Step = readonly [ChangesModel, readonly ChangesCommand[]];

/** The step that changes nothing: the same model object asks for no redraw. */
export const stay = (model: ChangesModel): Step => [model, []];

/** Whether the list is idle and the column has no command of its own out: what a command that writes waits for. */
export const canRun = (model: ChangesModel): boolean => model.snapshot.idle && !model.working;

/** The step that opens a row's menu for the repository shown, while the list is idle; nothing for a row that has none. */
export function openMenuFor(model: ChangesModel, menu: RowMenu | undefined): Step {
  const { root, on, idle } = model.snapshot;
  if (menu === undefined || root === null || !idle) return stay(model);
  return [model, [{ type: "openMenu", root, on, target: menu.target, items: menu.items }]];
}

/**
 * The step that starts a command that takes the list's busy mark, after `before`: nothing but `before` while no repository is read,
 * a read or a command runs, or the column has a command out.
 */
export function startClaimed(
  model: ChangesModel,
  command: ChangesCommand,
  before: readonly ChangesCommand[] = [],
): Step {
  if (model.snapshot.root === null || !canRun(model)) return [model, before];
  return [{ ...model, working: true }, [...before, command]];
}
