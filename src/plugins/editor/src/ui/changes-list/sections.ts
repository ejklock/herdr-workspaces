// What a click, a right-click, a picked menu item and a confirmed action do in the sections column. Every guard of a destructive flow
// is decided here, from the lists as the model holds them: a dialog only asks, and what it confirmed runs once, for the repository
// shown, when nothing else runs. The input rows of a new branch, a rename and a stash message, and the git flows that end in them,
// are the old view's: a pick that needs one asks for it. Pure: no Herdr, no kit.
import { sectionClickOf, sectionMenuOf } from "#list/column-rows.ts";
import type { Action } from "#list/confirm.ts";
import { findBranch, type MenuPick } from "#list/menus.ts";
import { removable } from "#list/worktrees.ts";
import { refresh } from "./load.ts";
import { openCommit } from "./commit-mode.ts";
import type { ChangesCommand, ChangesModel, Legacy, LegacyItem, SectionAction } from "./model.ts";
import { everyChange, sectionRowsOf } from "./rows.ts";
import { idle, openMenuFor, startClaimed, stay, type Step } from "./steps.ts";

const FOCUS: ChangesCommand = { type: "focusFrame" };

/** Whether a confirmed action is one the list runs itself: a branch delete, a worktree remove, a stash drop or a stash apply or pop without the staged state. */
export const isSectionAction = (action: Action): action is SectionAction =>
  action.kind === "branch-delete" ||
  action.kind === "worktree-remove" ||
  action.kind === "stash-drop" ||
  action.kind === "stash-restore";

/** The name of the branch that is checked out, none for a detached HEAD. */
const currentBranch = (model: ChangesModel): string | undefined =>
  model.repository.branches.find((b) => b.current)?.name;

/** The step that runs a confirmed action of the sections: the list is held for it once, and the current branch is named for the delete's dialog. */
export function runSectionAction(model: ChangesModel, action: SectionAction): Step {
  const current = currentBranch(model);
  return startClaimed(model, (at) => ({ type: "runAction", action, current, at }));
}

/** The step that has the old view run `run` for the repository shown, holding the list until it ends; nothing while the list is not idle. */
export function runLegacy(model: ChangesModel, run: Legacy, before: readonly ChangesCommand[] = []): Step {
  return startClaimed(model, (at) => ({ type: "runLegacy", run, at }), before);
}

/** The step of one more page of the Commits or the Graph section: the read that follows asks for every page in one git call. */
function loadMore(model: ChangesModel, list: "commits" | "graph"): Step {
  const { repository, place } = model;
  if (repository.root === null || !idle(model) || place === undefined) return stay(model);
  const next =
    list === "commits"
      ? { ...repository, commitPages: repository.commitPages + 1 }
      : { ...repository, graph: { ...repository.graph, pages: repository.graph.pages + 1 } };
  return refresh({ ...model, repository: next, note: null }, place);
}

/** A click on a row of the sections column: fold a header, switch to a branch, open a worktree, list a commit's files or ask for one more page. */
export function sectionClicked(model: ChangesModel, key: string): Step {
  const click = sectionClickOf(sectionRowsOf(model), key);
  if (click === undefined) return stay(model);
  switch (click.kind) {
    case "toggle":
      return [model, [FOCUS, { type: "toggleFold", id: click.id }]];
    case "pick":
      return startClaimed(
        model,
        (at) => ({ type: "switchBranch", branch: click.branch, branches: model.repository.branches, at }),
        [FOCUS],
      );
    case "open-worktree":
      return [model, [FOCUS, { type: "openWorktree", path: click.worktree.path, on: model.repository.on }]];
    case "show-commit": {
      const [next, commands] = openCommit(model, click.sha, click.subject);
      return [next, [FOCUS, ...commands]];
    }
    case "load-more": {
      const [next, commands] = loadMore(model, click.list);
      return [next, [FOCUS, ...commands]];
    }
  }
}

/** A right-click on a row of the sections column: the menu of the row's actions, while the list is idle. */
export const sectionMenuAsked = (model: ChangesModel, key: string): Step =>
  openMenuFor(model, sectionMenuOf(sectionRowsOf(model), key));

/** The step of a picked item of a branch row, when the branch is still listed; the rename opens the old view's name row. */
function pickedBranch(model: ChangesModel, target: { name: string; remote?: string }, item: string): Step {
  const { branches, root, on } = model.repository;
  const branch = findBranch([...branches], target);
  if (branch === undefined) return stay(model);
  if (item === "switch") return startClaimed(model, (at) => ({ type: "switchBranch", branch, branches, at }));
  if (item === "merge") return startClaimed(model, (at) => ({ type: "mergeBranch", name: branch.name, at }));
  if (item === "copy-name") return [model, [{ type: "copyText", text: branch.name }]];
  if (item === "rename")
    return [{ ...model, note: null }, [{ type: "openRow", row: { kind: "rename", name: branch.name } }]];
  if (item === "delete" && root !== null && branch.remote === undefined && !branch.current)
    return [model, [{ type: "askDeleteBranch", root, on, name: branch.name }]];
  return stay(model);
}

/** The step of a picked item of a stash row, when the stash is still listed: apply, pop, or the dialog that asks before a drop. */
function pickedStash(model: ChangesModel, sha: string, item: string): Step {
  const stash = model.repository.stashes.find((s) => s.sha === sha);
  if (stash === undefined) return stay(model);
  if (item === "apply" || item === "pop")
    return startClaimed(model, (at) => ({ type: "restoreStash", kind: item, stash, at }));
  return item === "drop" ? startClaimed(model, (at) => ({ type: "askDropStash", stash, at })) : stay(model);
}

/** The step of a picked item of a worktree row, when the worktree is still listed: open it, copy its path, or the dialog that asks before removing a linked one that is neither shown nor locked. */
function pickedWorktree(model: ChangesModel, path: string, item: string): Step {
  const { worktrees, root, on } = model.repository;
  const worktree = worktrees.find((w) => w.path === path);
  if (worktree === undefined) return stay(model);
  if (item === "open") return [model, [{ type: "openWorktree", path, on }]];
  if (item === "copy-path") return [model, [{ type: "copyText", text: path }]];
  if (item !== "remove" || root === null || !removable(worktree)) return stay(model);
  const branch = worktree.branch === undefined ? {} : { branch: worktree.branch };
  return [model, [{ type: "askRemoveWorktree", root, on, path, ...branch }]];
}

/** The step of an item picked on a header: Branches opens the name row, Stashes the message row unless there is nothing to stash, Worktrees Herdr's dialog. */
function pickedHeader(model: ChangesModel, id: string): Step {
  if (id === "worktrees") return [model, [{ type: "addWorktree" }]];
  if (id === "branches") return [{ ...model, note: null }, [{ type: "openRow", row: { kind: "branch" } }]];
  if (id !== "stashes") return stay(model);
  if (everyChange(model).length === 0) return [{ ...model, note: "No changes to stash" }, []];
  return [{ ...model, note: null }, [{ type: "openRow", row: { kind: "stash" } }]];
}

/** The subject of a commit listed in the Commits or Graph section, none when it is in neither. */
function subjectOf({ repository }: ChangesModel, sha: string): string {
  const { outgoing, incoming, history } = repository.branchCommits;
  return [...outgoing, ...incoming, ...history, ...repository.graph.commits].find((c) => c.sha === sha)?.subject ?? "";
}

const OLD_VIEW_ITEMS: ReadonlySet<string> = new Set<LegacyItem>(["checkout", "branch-here", "cherry-pick", "revert"]);
const RESETS = { "reset-soft": "soft", "reset-mixed": "mixed", "reset-hard": "hard" } as const;

/** The step of an item picked on a commit row: list its files, copy its id, or a git command the old view runs. */
function pickedCommit(model: ChangesModel, sha: string, item: string): Step {
  const { root, on } = model.repository;
  if (item === "show-changes") return openCommit(model, sha, subjectOf(model, sha));
  if (item === "copy-sha") return [model, [{ type: "copyText", text: sha }]];
  if (OLD_VIEW_ITEMS.has(item)) return runLegacy(model, { kind: "item", item: item as LegacyItem, sha });
  if (item in RESETS && root !== null) {
    const mode = RESETS[item as keyof typeof RESETS];
    return runLegacy(model, {
      kind: "action",
      action: { kind: "reset", root, on, sha, mode },
      current: currentBranch(model),
    });
  }
  return stay(model);
}

/** The step of an item picked on a branch, stash, worktree or commit row, or on a Branches, Stashes or Worktrees header; nothing for any other. */
export function pickedRow(model: ChangesModel, { target, item }: MenuPick): Step {
  switch (target.kind) {
    case "branch":
      return pickedBranch(model, target, item);
    case "stash":
      return pickedStash(model, target.sha, item);
    case "worktree":
      return pickedWorktree(model, target.path, item);
    case "header":
      return pickedHeader(model, target.id);
    case "commit":
      return pickedCommit(model, target.sha, item);
    default:
      return stay(model);
  }
}
