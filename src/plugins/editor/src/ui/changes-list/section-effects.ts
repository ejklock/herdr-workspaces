// What the commands of the Branches, Stashes and Worktrees sections do against git and Herdr: switch, merge, apply, pop, drop, delete,
// remove, reset and publish through dialogs that only ask, open a worktree, and keep the divider's place. A command that works in the
// repository carries the repository it was decided for, runs there and ends with a reload.
import { deleteProps, removeWorktreeProps, type ConfirmProps } from "#list/confirm.ts";
import {
  FAILED,
  dropDialog,
  mergeBranch,
  noteOf,
  restoreFailure,
  restoreIndexed,
  runRequest,
  switchBranch,
} from "#list/ops.ts";
import { SPLIT_KEY } from "#list/split.ts";
import { worktreeAction } from "#list/worktrees.ts";
import type { ChangesCommand, ChangesMsg, Claim } from "./model.ts";
import { stillAt, type ChangesEffects, type Overlay } from "./ports.ts";

type Command<Type extends ChangesCommand["type"]> = Extract<ChangesCommand, { readonly type: Type }>;

/** The mod that draws the dialogs the sections open. */
const MOD = "editor-changes";

/** The dialog that shows what a confirmation asks. */
const dialog = (props: ConfirmProps): Overlay => ({
  mod: MOD,
  kind: "dialog",
  modal: true,
  width: 420,
  height: 170,
  props,
});

/**
 * Runs `body` in the repository the command names, and has the list read it again after.
 *
 * @param {ChangesEffects} fx - The calls of Herdr and of the machine.
 * @param {Claim} at - The repository the command was decided for.
 * @param {(claim: Claim) => Promise<string | undefined>} body - The work; the note it returns, if any, shows while the list still shows the place.
 * @param {(error: unknown) => string} failed - The note of a failure of `body`.
 * @returns {Promise<ChangesMsg>} That the work ended.
 */
export async function claimed(
  fx: ChangesEffects,
  at: Claim,
  body: (claim: Claim) => Promise<string | undefined>,
  failed: (error: unknown) => string,
): Promise<ChangesMsg> {
  let note: string | undefined;
  try {
    note = await body(at);
  } catch (error) {
    note = failed(error);
  }
  return { type: "opSettled", context: at.context, note, reload: true };
}

/** Applies or pops the stash; when git refuses to restore the staged state, the dialog asks before retrying without it, and any other refusal is the note. */
function restoreStash(fx: ChangesEffects, { kind, stash, at }: Command<"restoreStash">): Promise<ChangesMsg> {
  return claimed(
    fx,
    at,
    async (claim) => {
      try {
        await restoreIndexed(fx.exec, claim.root, claim.on, kind, stash);
      } catch (error) {
        if (!stillAt(fx, claim)) return undefined;
        const failure = restoreFailure(kind, { root: claim.root, on: claim.on, ...stash }, error);
        if (failure.kind === "note") return failure.text;
        fx.openOverlay(dialog(failure.props));
      }
      return undefined;
    },
    (error) => noteOf("Cannot apply the stash", error),
  );
}

/** Shows the space that has the worktree's folder, else opens one there. */
function openWorktree(fx: ChangesEffects, { path, on }: Command<"openWorktree">): ChangesMsg {
  const action = worktreeAction(fx.readSpaces(), path, on);
  let note: string | null = null;
  try {
    if (action.kind === "select") fx.run("space.select", { id: action.id });
    else
      fx.run("space.new", {
        folder: action.folder,
        ...(action.machine === undefined ? {} : { machine: action.machine }),
      });
  } catch (error) {
    note = `Cannot open the worktree: ${String(error)}`;
  }
  return { type: "noted", note };
}

/** Opens Herdr's own dialog that creates a worktree for the focused space. */
function addWorktree(fx: ChangesEffects): ChangesMsg {
  const space = fx.readFocus()?.space;
  if (space === undefined) return { type: "noted", note: "Select a space first" };
  let note: string | null = null;
  try {
    fx.openOverlay({ mod: "worktree", kind: "dialog", width: 440, height: 260, props: { space, action: "new" } });
  } catch (error) {
    note = `Cannot open the worktree dialog: ${String(error)}`;
  }
  return { type: "noted", note };
}

/**
 * The adapters of the sections' commands, for one view.
 *
 * @param {ChangesEffects} fx - The calls of Herdr and of the machine, and what the view keeps for its life.
 * @returns {object} The adapter of each command, by the command's type.
 */
export function sectionAdapters(fx: ChangesEffects) {
  return {
    switchBranch: ({ branch, branches, at }: Command<"switchBranch">) =>
      claimed(
        fx,
        at,
        ({ root, on }) => switchBranch(fx.exec, root, on, branch, branches),
        (error) => `Switch failed: ${String(error)}`,
      ),
    mergeBranch: ({ name, at }: Command<"mergeBranch">) =>
      claimed(
        fx,
        at,
        ({ root, on }) => mergeBranch(fx.exec, root, on, name),
        (error) => `Cannot merge: ${String(error)}`,
      ),
    restoreStash: (command: Command<"restoreStash">) => restoreStash(fx, command),
    askDropStash: ({ stash, at }: Command<"askDropStash">) =>
      claimed(
        fx,
        at,
        async ({ root, on }) => {
          fx.openOverlay(dialog(await dropDialog(fx.exec, root, on, stash)));
          return undefined;
        },
        (error) => `Cannot drop the stash: ${String(error)}`,
      ),
    runAction: ({ action, current, at }: Command<"runAction">) =>
      claimed(
        fx,
        at,
        async () => {
          const again = await runRequest(fx.exec, action, current);
          if (again !== undefined) fx.openOverlay(dialog(again));
          return undefined;
        },
        (error) => noteOf(FAILED[action.kind], error),
      ),
    askDeleteBranch: ({ root, on, name }: Command<"askDeleteBranch">): void =>
      fx.openOverlay(dialog(deleteProps({ root, on, name }))),
    askRemoveWorktree: ({ root, on, path, branch }: Command<"askRemoveWorktree">): void =>
      fx.openOverlay(dialog(removeWorktreeProps({ root, on, path, ...(branch === undefined ? {} : { branch }) }))),
    openWorktree: (command: Command<"openWorktree">) => openWorktree(fx, command),
    addWorktree: () => addWorktree(fx),
    copyText: ({ text }: Command<"copyText">): void => fx.ports()?.copy(text),
    keepSplit: ({ lower }: Command<"keepSplit">): void => fx.setShared(SPLIT_KEY, lower),
  };
}
