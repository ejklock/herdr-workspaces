// What the branch name row and the stash message row above the sections do: open, hold what is typed, take Enter and Escape, wait for
// an idle list, and close. The row's git flow is a command that holds the list like any other; the row closes when that flow ends well.
// Pure: no Herdr, no kit.
import { createPlan, isFolded } from "#list/branches.ts";
import type { ChangesCommand, ChangesModel, NameRow, RowId, StashRow } from "./model.ts";
import { canRun, claimOf, startClaimed, stay, type Step } from "./steps.ts";

/** What both rows hold. */
type Held = NameRow | StashRow;

const heldOf = (model: ChangesModel, row: RowId): Held | undefined => (row === "name" ? model.nameRow : model.stashRow);

/** The model with the row replaced; none closes it. */
function withRow(model: ChangesModel, row: RowId, held: Held | undefined): ChangesModel {
  return row === "name"
    ? { ...model, nameRow: held as NameRow | undefined }
    : { ...model, stashRow: held as StashRow | undefined };
}

/** The row that has the keyboard, the branch name row first; none when neither has it. */
export const focusedRow = ({ nameRow, stashRow }: ChangesModel): RowId | undefined =>
  nameRow?.focused === true ? "name" : stashRow?.focused === true ? "stash" : undefined;

/** The command that opens the section a row belongs to, while it is folded. */
const unfolding = (model: ChangesModel, id: string): readonly ChangesCommand[] =>
  isFolded(model.folded, id) ? [{ type: "unfold", id }] : [];

/**
 * The step that opens the branch name row, with the Branches section open and the keyboard asked for: a new branch from HEAD, a new
 * branch at the commit `start` names, or the rename of the branch `from` names, whose name is put in the row.
 *
 * @param {ChangesModel} model - The model before.
 * @param {{ start?: string; from?: string }} opening - The commit the branch starts at, or the branch to rename.
 * @returns {Step} The model with the row open, and the commands that unfold, fill and focus it.
 */
export function openNameRow(model: ChangesModel, { start, from }: { start?: string; from?: string }): Step {
  const kept = model.nameRow;
  const row: NameRow = {
    start,
    from,
    text: from ?? kept?.text ?? "",
    focused: kept?.focused ?? false,
    queued: false,
  };
  return [
    { ...model, nameRow: row },
    [
      ...unfolding(model, "branches"),
      ...(from === undefined ? [] : [{ type: "setRowText", row: "name", text: from } as const]),
      { type: "focusRow", row: "name" },
    ],
  ];
}

/** The step that opens the stash message row, with the Stashes section open and the keyboard asked for. */
export function openStashRow(model: ChangesModel): Step {
  const kept = model.stashRow;
  const row: StashRow = { text: kept?.text ?? "", focused: kept?.focused ?? false, queued: false };
  return [{ ...model, stashRow: row }, [...unfolding(model, "stashes"), { type: "focusRow", row: "stash" }]];
}

/**
 * The step that closes a row and empties its field; with `refocus`, a row that had the keyboard gives it back to the frame.
 *
 * @param {ChangesModel} model - The model before.
 * @param {RowId} row - The row to close.
 * @param {boolean} refocus - Whether the keyboard goes back to the frame when the row had it.
 * @returns {Step} The model without the row; nothing when it was closed.
 */
export function closeRow(model: ChangesModel, row: RowId, refocus: boolean): Step {
  const held = heldOf(model, row);
  if (held === undefined) return stay(model);
  return [
    withRow(model, row, undefined),
    [{ type: "setRowText", row, text: "" }, ...(refocus && held.focused ? [{ type: "focusFrame" } as const] : [])],
  ];
}

/** The step of the text a row's field now holds. */
export function rowChanged(model: ChangesModel, row: RowId, text: string): Step {
  const held = heldOf(model, row);
  if (held === undefined || held.text === text) return stay(model);
  return [withRow(model, row, { ...held, text }), []];
}

/** The step of a row gaining or losing the keyboard: a row left empty closes, and keeps the keyboard where the person put it. */
export function rowFocused(model: ChangesModel, row: RowId, focused: boolean): Step {
  const held = heldOf(model, row);
  if (held === undefined || held.focused === focused) return stay(model);
  const next = withRow(model, row, { ...held, focused });
  return !focused && !held.text.trim() ? closeRow(next, row, false) : [next, []];
}

/** The step of Escape while a row has the keyboard: the row closes and the keyboard goes back to the frame. */
export function leaveFocusedRow(model: ChangesModel): Step {
  const row = focusedRow(model);
  return row === undefined ? stay(model) : closeRow(model, row, true);
}

/** The step that starts a row's flow while the list is idle; while it is not, the Enter waits on the row and runs the moment the list is idle. Nothing while no repository is read. */
function runOrQueue(
  model: ChangesModel,
  row: RowId,
  make: (at: NonNullable<ReturnType<typeof claimOf>>) => ChangesCommand,
): Step {
  if (claimOf(model) === undefined) return stay(model);
  if (!canRun(model)) {
    const held = heldOf(model, row);
    return held === undefined ? stay(model) : [withRow(model, row, { ...held, queued: true }), []];
  }
  return startClaimed(model, make);
}

/** What Enter in the name row asks: rename the branch the row names, or create the named one (at the commit the row was opened at, else from HEAD); an empty name closes the row and a name git would refuse is the note. */
function submitName(model: ChangesModel, { from, text, start }: NameRow): Step {
  if (from !== undefined) return runOrQueue(model, "name", (at) => ({ type: "renameBranch", from, name: text, at }));
  if (!text.trim()) return closeRow(model, "name", true);
  const plan = createPlan(text);
  if (plan.kind === "refused") return [{ ...model, note: plan.message }, []];
  if (plan.kind !== "run") return stay(model);
  return runOrQueue(model, "name", (at) => ({ type: "createBranch", name: text, steps: plan.steps, start, at }));
}

/** The step of Enter in a row; nothing for a row that is closed. */
export function rowSubmitted(model: ChangesModel, row: RowId): Step {
  if (row === "name") return model.nameRow === undefined ? stay(model) : submitName(model, model.nameRow);
  const held = model.stashRow;
  if (held === undefined) return stay(model);
  return runOrQueue(model, "stash", (at) => ({ type: "stash", message: held.text, at }));
}

/** The step that runs the Enter a row kept while the list was busy, now that it is idle. */
export function takeRows(step: Step): Step {
  let [model, commands] = step;
  for (const row of ["name", "stash"] as const) {
    const held = heldOf(model, row);
    if (held?.queued !== true || !canRun(model)) continue;
    const [next, more] = rowSubmitted(withRow(model, row, { ...held, queued: false }), row);
    model = next;
    commands = [...commands, ...more];
  }
  return [model, commands];
}

/**
 * The step of the answer to the check of a Branch here: with no reason the name row opens at the commit; with one, a name row open
 * at another commit closes, so the row never names a commit the note does not. Nothing for a place the list no longer shows.
 *
 * @param {ChangesModel} model - The model before.
 * @param {{ context: string | undefined; sha: string; reason: string | undefined }} checked - The place the check ran for, the commit and why it cannot start there.
 * @returns {Step} The row's part of the answer.
 */
export function branchHereRow(
  model: ChangesModel,
  { context, sha, reason }: { context: string | undefined; sha: string; reason: string | undefined },
): Step {
  if (context !== model.repository.context) return stay(model);
  if (reason === undefined) return openNameRow(model, { start: sha });
  const row = model.nameRow;
  return row !== undefined && row.start !== sha ? closeRow(model, "name", true) : stay(model);
}
