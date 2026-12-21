// What every part of `update` shares: the step it returns, the step that changes nothing, when the list is idle, and the commands that
// work in the repository and hold the list until they answer. Pure: no Herdr, no kit.
import type { RowMenu } from "#list/column-rows.ts";
import { placeKey, type ChangesCommand, type ChangesModel, type Claim } from "./model.ts";

/** The model after a message and the commands it asks for. */
export type Step = readonly [ChangesModel, readonly ChangesCommand[]];

/** The step that changes nothing: the same model object asks for no redraw. */
export const stay = (model: ChangesModel): Step => [model, []];

/** Whether the list shows the place it last read and nothing works in the repository: no command holds it and no read runs. */
export const idle = ({ working, loading, place, repository }: ChangesModel): boolean =>
  working === undefined && !loading && place !== undefined && repository.context === placeKey(place);

/** Whether a command that writes can start: the list is idle. */
export const canRun = idle;

/** The repository a command that works in it is given, once one is read. */
export function claimOf({ repository }: ChangesModel): Claim | undefined {
  return repository.root === null
    ? undefined
    : { root: repository.root, on: repository.on, context: repository.context };
}

/** The model with `command` holding the list until it answers; the note under the files starts over. */
export const holding = (model: ChangesModel, command: ChangesCommand): ChangesModel => ({
  ...model,
  working: command,
  note: null,
});

/** The step that opens a row's menu for the repository shown, while the list is idle; nothing for a row that has none. */
export function openMenuFor(model: ChangesModel, menu: RowMenu | undefined): Step {
  const { root, on } = model.repository;
  if (menu === undefined || root === null || !idle(model)) return stay(model);
  return [model, [{ type: "openMenu", root, on, target: menu.target, items: menu.items }]];
}

/**
 * The step that starts a command that works in the repository, after `before`: it holds the list until it answers, and `make` is
 * given the repository it works in. Nothing but `before` while no repository is read or the list is not idle.
 */
export function startClaimed(
  model: ChangesModel,
  make: (at: Claim) => ChangesCommand,
  before: readonly ChangesCommand[] = [],
): Step {
  const at = claimOf(model);
  if (at === undefined || !canRun(model)) return [model, before];
  const command = make(at);
  return [holding(model, command), [...before, command]];
}
