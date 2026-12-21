// What a click, a right-click, a picked menu item and a confirmed action do in the Branches, Stashes and Worktrees sections, and what a
// click does in the Commits and Graph sections it hands back to the list. Every guard of a destructive flow is decided here, from the
// lists as the model holds them: a dialog only asks, and what it confirmed runs once, for the repository shown, when nothing else runs.
// Pure: no Herdr, no kit.
import { sectionClickOf, sectionMenuOf } from "#list/column-rows.ts";
import type { Action } from "#list/confirm.ts";
import { findBranch, type MenuPick } from "#list/menus.ts";
import { removable } from "#list/worktrees.ts";
import type { ChangesCommand, ChangesModel, SectionAction } from "./model.ts";
import { sectionRowsOf } from "./rows.ts";
import { openMenuFor, startClaimed, stay, type Step } from "./steps.ts";

const FOCUS: ChangesCommand = { type: "focusFrame" };

/** Whether the list keeps the fold of a section: the Commits section and its groups, and the Graph, whose reads start and stop with the fold. */
const keptByList = (id: string): boolean => id === "graph" || id.startsWith("commits");

/** Whether a confirmed action is one the column runs: a branch delete, a worktree remove, a stash drop or a stash apply or pop without the staged state. */
export const isSectionAction = (action: Action): action is SectionAction =>
  action.kind === "branch-delete" ||
  action.kind === "worktree-remove" ||
  action.kind === "stash-drop" ||
  action.kind === "stash-restore";

/** The step that runs a confirmed action of the sections: the list is given to it once, and the current branch is named for the delete's dialog. */
export function runSectionAction(model: ChangesModel, action: SectionAction): Step {
  const current = model.snapshot.branches.find((b) => b.current)?.name;
  return [{ ...model, working: true }, [{ type: "runAction", action, current }]];
}

/** A click on a row of the sections column: fold a header, switch to a branch, open a worktree, or hand a commit, a "Load more" row or the fold of Commits and Graph to the list. */
export function sectionClicked(model: ChangesModel, key: string): Step {
  const click = sectionClickOf(sectionRowsOf(model), key);
  if (click === undefined) return stay(model);
  switch (click.kind) {
    case "toggle":
      return [
        model,
        [FOCUS, keptByList(click.id) ? { type: "runSectionClick", click } : { type: "toggleFold", id: click.id }],
      ];
    case "pick":
      return startClaimed(model, { type: "switchBranch", branch: click.branch, branches: model.snapshot.branches }, [
        FOCUS,
      ]);
    case "open-worktree":
      return [model, [FOCUS, { type: "openWorktree", path: click.worktree.path, on: model.snapshot.on }]];
    case "show-commit":
    case "load-more":
      return [model, [FOCUS, { type: "runSectionClick", click }]];
  }
}

/** A right-click on a row of the sections column: the menu of the row's actions, while the list is idle. */
export const sectionMenuAsked = (model: ChangesModel, key: string): Step =>
  openMenuFor(model, sectionMenuOf(sectionRowsOf(model), key));

/** The step of a picked item of a branch row, when the branch is still listed; the rename goes to the list, whose name row it opens. */
function pickedBranch(model: ChangesModel, target: { name: string; remote?: string }, item: string): Step | undefined {
  const { branches, root, on } = model.snapshot;
  const branch = findBranch([...branches], target);
  if (branch === undefined) return stay(model);
  if (item === "switch") return startClaimed(model, { type: "switchBranch", branch, branches });
  if (item === "merge") return startClaimed(model, { type: "mergeBranch", name: branch.name });
  if (item === "copy-name") return [model, [{ type: "copyText", text: branch.name }]];
  if (item === "delete" && root !== null && branch.remote === undefined && !branch.current)
    return [model, [{ type: "askDeleteBranch", root, on, name: branch.name }]];
  return item === "rename" ? undefined : stay(model);
}

/** The step of a picked item of a stash row, when the stash is still listed: apply, pop, or the dialog that asks before a drop. */
function pickedStash(model: ChangesModel, sha: string, item: string): Step {
  const stash = model.snapshot.stashes.find((s) => s.sha === sha);
  if (stash === undefined) return stay(model);
  if (item === "apply" || item === "pop") return startClaimed(model, { type: "restoreStash", kind: item, stash });
  return item === "drop" ? startClaimed(model, { type: "askDropStash", stash }) : stay(model);
}

/** The step of a picked item of a worktree row, when the worktree is still listed: open it, copy its path, or the dialog that asks before removing a linked one that is neither shown nor locked. */
function pickedWorktree(model: ChangesModel, path: string, item: string): Step {
  const { worktrees, root, on } = model.snapshot;
  const worktree = worktrees.find((w) => w.path === path);
  if (worktree === undefined) return stay(model);
  if (item === "open") return [model, [{ type: "openWorktree", path, on }]];
  if (item === "copy-path") return [model, [{ type: "copyText", text: path }]];
  if (item !== "remove" || root === null || !removable(worktree)) return stay(model);
  const branch = worktree.branch === undefined ? {} : { branch: worktree.branch };
  return [model, [{ type: "askRemoveWorktree", root, on, path, ...branch }]];
}

/**
 * The step of an item picked on a branch, stash or worktree row, or on the Worktrees header; none when the list runs it: a rename and
 * the headers that open its name or message row, and every commit row's item.
 */
export function pickedRow(model: ChangesModel, { target, item }: MenuPick): Step | undefined {
  switch (target.kind) {
    case "branch":
      return pickedBranch(model, target, item);
    case "stash":
      return pickedStash(model, target.sha, item);
    case "worktree":
      return pickedWorktree(model, target.path, item);
    case "header":
      return target.id === "worktrees" ? [model, [{ type: "addWorktree" }]] : undefined;
    default:
      return undefined;
  }
}
