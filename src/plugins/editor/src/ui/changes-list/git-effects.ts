// What the commands of a commit's menu (check out, branch here, cherry-pick, revert) and of the branch name row and the stash message
// row do against git and Herdr, and what the program asks of the two rows' fields. A command that works in the repository carries the
// repository it was decided for, runs there and ends with a reload; a flow that ends a row says which row closes.
import { FOLDED_KEY, isFolded, toggleFolded, type ApplyKind } from "#list/branches.ts";
import {
  applyCommit,
  branchAtBlock,
  checkoutCommit,
  createBranch,
  createBranchAt,
  renameBranch,
  stashChanges,
} from "#list/ops.ts";
import type { ChangesCommand, ChangesMsg, Claim } from "./model.ts";
import { stillAt, type ChangesEffects } from "./ports.ts";
import { claimed } from "./section-effects.ts";

type Command<Type extends ChangesCommand["type"]> = Extract<ChangesCommand, { readonly type: Type }>;

/** How the note opens when git refuses a cherry-pick or a revert for a reason other than a conflict. */
const APPLY_REFUSAL: Record<ApplyKind, string> = { "cherry-pick": "Cannot cherry-pick", revert: "Cannot revert" };

/** Creates the branch at `start` when one is given (returning the reason it did not run), else from HEAD by the plan's steps. */
async function makeBranch(
  fx: ChangesEffects,
  { root, on }: Claim,
  name: string,
  steps: readonly (readonly string[])[],
  start: string | undefined,
): Promise<string | undefined> {
  if (start !== undefined) return createBranchAt(fx.exec, root, on, name, start);
  await createBranch(
    fx.exec,
    root,
    on,
    steps.map((step) => [...step]),
  );
  return undefined;
}

/** Checks whether a branch can start at the commit: the answer carries the reason it cannot, so the program opens the name row or shows why. A check that ends after the focus moved elsewhere only frees the list, so no row opens and no field takes the keyboard from where the person went. */
async function branchHere(fx: ChangesEffects, { sha, at }: Command<"branchHere">): Promise<ChangesMsg> {
  let reason: string | undefined;
  try {
    reason = await branchAtBlock(fx.exec, at.root, at.on, sha);
  } catch (error) {
    reason = `Cannot create the branch: ${String(error)}`;
  }
  if (!stillAt(fx, at)) return { type: "opSettled", context: at.context, reload: true };
  return { type: "branchHereRead", context: at.context, sha, reason };
}

/** Stashes every pending change, untracked files included, with the typed message; the row closes when git took it, and git's refusal is the note. */
async function stash(fx: ChangesEffects, { message, at }: Command<"stash">): Promise<ChangesMsg> {
  try {
    await stashChanges(fx.exec, at.root, at.on, message);
    return { type: "opSettled", context: at.context, reload: true, closeRow: "stash" };
  } catch (error) {
    return { type: "opSettled", context: at.context, reload: true, note: `Cannot stash the changes: ${String(error)}` };
  }
}

/** Creates the named branch (at the remembered commit, else from HEAD) and switches to it; the row closes once the branch exists, and a start commit with tracked changes or a name git rejects keeps it with the reason as the note. */
async function createNamed(
  fx: ChangesEffects,
  { name, steps, start, at }: Command<"createBranch">,
): Promise<ChangesMsg> {
  try {
    const blocked = await makeBranch(fx, at, name, steps, start);
    return {
      type: "opSettled",
      context: at.context,
      reload: true,
      ...(blocked === undefined ? { closeRow: "name" as const } : { note: blocked }),
    };
  } catch (error) {
    return { type: "opSettled", context: at.context, reload: true, note: `Cannot create the branch: ${String(error)}` };
  }
}

/** Renames the branch the open row names; an unchanged name closes the row, a refused name stays in it with the reason. */
async function renameNamed(fx: ChangesEffects, { from, name, at }: Command<"renameBranch">): Promise<ChangesMsg> {
  try {
    const reason = await renameBranch(fx.exec, at.root, at.on, from, name);
    return {
      type: "opSettled",
      context: at.context,
      reload: true,
      ...(reason === undefined ? { closeRow: "name" as const } : { note: reason }),
    };
  } catch (error) {
    return { type: "opSettled", context: at.context, reload: true, note: `Cannot rename the branch: ${String(error)}` };
  }
}

/** Opens a section that is folded, so the row above it has its list in sight; a refusal to keep that is the note. */
function unfold(fx: ChangesEffects, { id }: Command<"unfold">): ChangesMsg | undefined {
  try {
    const stored = fx.readShared(FOLDED_KEY);
    if (!isFolded(stored, id)) return undefined;
    const value = toggleFolded(stored, id);
    fx.setShared(FOLDED_KEY, value);
    return { type: "foldWritten", value, id };
  } catch (error) {
    return { type: "noted", note: `Cannot keep the folded state: ${String(error)}` };
  }
}

/**
 * The adapters of the commit menu's git commands and of the input rows' commands, for one view.
 *
 * @param {ChangesEffects} fx - The calls of Herdr and of the machine, and what the view keeps for its life.
 * @returns {object} The adapter of each command, by the command's type.
 */
export function gitAdapters(fx: ChangesEffects) {
  return {
    checkoutCommit: ({ sha, at }: Command<"checkoutCommit">) =>
      claimed(
        fx,
        at,
        ({ root, on }) => checkoutCommit(fx.exec, root, on, sha),
        (error) => `Check out failed: ${String(error)}`,
      ),
    applyCommit: ({ kind, sha, at }: Command<"applyCommit">) =>
      claimed(
        fx,
        at,
        ({ root, on }) => applyCommit(fx.exec, root, on, kind, sha),
        (error) => `${APPLY_REFUSAL[kind]}: ${String(error)}`,
      ),
    branchHere: (command: Command<"branchHere">) => branchHere(fx, command),
    stash: (command: Command<"stash">) => stash(fx, command),
    createBranch: (command: Command<"createBranch">) => createNamed(fx, command),
    renameBranch: (command: Command<"renameBranch">) => renameNamed(fx, command),
    unfold: (command: Command<"unfold">) => unfold(fx, command),
    focusRow: ({ row }: Command<"focusRow">): void => fx.ports()?.rows[row].focus(),
    setRowText: ({ row, text }: Command<"setRowText">): void => fx.ports()?.rows[row].set(text),
    closeRows: (): void => {
      fx.ports()?.rows.name.set("");
      fx.ports()?.rows.stash.set("");
    },
  };
}
