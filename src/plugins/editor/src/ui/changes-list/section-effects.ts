// What the commands of the Branches, Stashes and Worktrees sections do against git, Herdr and the list that hosts them: switch, merge,
// apply, pop, drop, delete and remove through dialogs that only ask, open a worktree, and keep the divider's place. A command that
// works in the repository takes the list's busy mark through the seam and gives it back with a reload; while the list is busy it runs
// nothing and says it was refused, so the program puts the work back to wait.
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
import type { ChangesCommand, ChangesMsg } from "./model.ts";
import type { ChangesEffects, Claim, Overlay } from "./ports.ts";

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
 * Runs `body` in the repository the list shows, with the list's busy mark, and has the list read again after.
 *
 * @param {ChangesEffects} fx - The calls of Herdr and of the machine, and the list's seam.
 * @param {(claim: Claim) => Promise<string | undefined>} body - The work; the note it returns, if any, shows while the list still shows the folder.
 * @param {(error: unknown) => string} failed - The note of a failure of `body`.
 * @returns {Promise<ChangesMsg>} That the work ended, or that the list was busy and nothing ran.
 */
async function claimed(
  fx: ChangesEffects,
  body: (claim: Claim) => Promise<string | undefined>,
  failed: (error: unknown) => string,
): Promise<ChangesMsg> {
  const claim = fx.seam.claim();
  if (claim === undefined) return { type: "commandRefused" };
  try {
    const note = await body(claim);
    if (note !== undefined && fx.seam.still(claim.context)) fx.seam.say(note);
  } catch (error) {
    if (fx.seam.still(claim.context)) fx.seam.say(failed(error));
  } finally {
    fx.seam.release(true);
  }
  return { type: "opSettled" };
}

/** Applies or pops the stash; when git refuses to restore the staged state, the dialog asks before retrying without it, and any other refusal is the note. */
function restoreStash(fx: ChangesEffects, { kind, stash }: Command<"restoreStash">): Promise<ChangesMsg> {
  return claimed(
    fx,
    async (claim) => {
      try {
        await restoreIndexed(fx.exec, claim.root, claim.on, kind, stash);
      } catch (error) {
        if (!fx.seam.still(claim.context)) return undefined;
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
function openWorktree(fx: ChangesEffects, { path, on }: Command<"openWorktree">): void {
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
  fx.seam.say(note);
}

/** Opens Herdr's own dialog that creates a worktree for the focused space. */
function addWorktree(fx: ChangesEffects): void {
  const space = fx.readFocus()?.space;
  if (space === undefined) {
    fx.seam.say("Select a space first");
    return;
  }
  let note: string | null = null;
  try {
    fx.openOverlay({ mod: "worktree", kind: "dialog", width: 440, height: 260, props: { space, action: "new" } });
  } catch (error) {
    note = `Cannot open the worktree dialog: ${String(error)}`;
  }
  fx.seam.say(note);
}

/**
 * The adapters of the sections' commands, for one view.
 *
 * @param {ChangesEffects} fx - The calls of Herdr and of the machine, and the list's seam.
 * @returns {object} The adapter of each command, by the command's type.
 */
export function sectionAdapters(fx: ChangesEffects) {
  return {
    switchBranch: ({ branch, branches }: Command<"switchBranch">) =>
      claimed(
        fx,
        ({ root, on }) => switchBranch(fx.exec, root, on, branch, branches),
        (error) => `Switch failed: ${String(error)}`,
      ),
    mergeBranch: ({ name }: Command<"mergeBranch">) =>
      claimed(
        fx,
        ({ root, on }) => mergeBranch(fx.exec, root, on, name),
        (error) => `Cannot merge: ${String(error)}`,
      ),
    restoreStash: (command: Command<"restoreStash">) => restoreStash(fx, command),
    askDropStash: ({ stash }: Command<"askDropStash">) =>
      claimed(
        fx,
        async ({ root, on }) => {
          fx.openOverlay(dialog(await dropDialog(fx.exec, root, on, stash)));
          return undefined;
        },
        (error) => `Cannot drop the stash: ${String(error)}`,
      ),
    runAction: ({ action, current }: Command<"runAction">) =>
      claimed(
        fx,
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
    openWorktree: (command: Command<"openWorktree">): void => openWorktree(fx, command),
    addWorktree: (): void => addWorktree(fx),
    copyText: ({ text }: Command<"copyText">): void => fx.seam.copy(text),
    runSectionClick: ({ click }: Command<"runSectionClick">): void => fx.seam.runSectionClick(click),
    keepSplit: ({ lower }: Command<"keepSplit">): void => fx.setShared(SPLIT_KEY, lower),
  };
}
