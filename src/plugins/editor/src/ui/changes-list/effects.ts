// What the column's commands do against git, Herdr and the list that hosts it: hand a file to the diff pane, stage, unstage and commit,
// open a dialog or a menu, fold a section. The calls are handed in, so nothing here imports Herdr or the kit: the entry gives `exec`,
// the shared values and the rest, and the list gives the seam.
import type { Exec } from "@herdr-ade/kernel";
import { diffTarget, nextTargets, paneProps, renamedKey } from "#kernel/diff-pane.ts";
import { EARLIER_TARGETS_KEY, TARGETS_KEY } from "#kernel/view-targets.ts";
import { FOLDED_KEY, toggleFolded } from "#list/branches.ts";
import { commitAllProps } from "#list/confirm.ts";
import { menuHeight, menuProps } from "#list/menus.ts";
import { commitChanges, stageAll, stageAllAndCommit, stageFiles, unstageFiles } from "#list/ops.ts";
import type { ChangeOp, ChangesCommand, ChangesMsg } from "./model.ts";
import type { Claim, Seam, TextField } from "./ports.ts";

type Command<Type extends ChangesCommand["type"]> = Extract<ChangesCommand, { readonly type: Type }>;

/** A dialog or a popup Herdr opens over the window. */
export type Overlay = {
  readonly mod: string;
  readonly kind: "dialog" | "popup";
  readonly modal?: boolean;
  readonly width: number;
  readonly height: number;
  readonly props: Record<string, unknown>;
};

/** The calls of Herdr and of the machine the commands make, and the list's seam. */
export type ChangesEffects = {
  /** Runs a program on this machine or another, as Herdr's `exec` does. */
  readonly exec: Exec;
  /** What the list that hosts the column lends it. */
  readonly seam: Seam;
  /** The commit field, once the view made it. */
  readonly field: () => TextField | undefined;
  /** Reads a shared value. */
  readonly readShared: (key: string) => unknown;
  /** Writes a shared value. */
  readonly setShared: (key: string, value: unknown) => void;
  /** Stores that Commit with nothing staged stages all without asking from now on. */
  readonly rememberAlways: () => void;
  /** Where the focus is now. */
  readonly readFocus: () => { space: string; tab: string; pane: string | null } | null;
  /** The open spaces and the ids of their tabs. */
  readonly readSpaces: () => readonly { id: string; tabs: readonly { id: string }[] }[];
  /** The open panes and which mod each shows. */
  readonly readPanes: () => readonly { pane: string; mod?: string; tab: string }[];
  /** Runs a Herdr command by name; throws when it fails. */
  readonly run: (name: string, args: Record<string, unknown>) => void;
  /** Opens a dialog or a popup. */
  readonly openOverlay: (spec: Overlay) => void;
};

/** The mod that draws the dialogs and the menus the column opens. */
const MOD = "editor-changes";

/** Hands the file to the diff pane through the focused space's entry in the shared targets, then opens that pane when none shows; when one already shows, the keyboard stays with the list so its arrow keys keep working. */
function openDiff(fx: ChangesEffects, { key, file }: Command<"openDiff">): ChangesMsg | undefined {
  const focus = fx.readFocus();
  if (!focus) return undefined;
  const spaces = fx.readSpaces();
  const targets = nextTargets(
    renamedKey(fx.readShared(TARGETS_KEY), fx.readShared(EARLIER_TARGETS_KEY)),
    focus.space,
    file,
    spaces.map((space) => space.id),
  );
  const target = targets[focus.space]!;
  const tabs = spaces.find((space) => space.id === focus.space)?.tabs.map((tab) => tab.id) ?? [];
  const action = diffTarget({ panes: fx.readPanes(), focused: { tab: focus.tab, pane: focus.pane }, tabs });
  let note: string | null = null;
  try {
    fx.setShared(TARGETS_KEY, targets);
    if (action?.kind === "focus") fx.seam.focusFrame();
    else if (action?.kind === "split")
      fx.run("pane.split", {
        direction: "right",
        pane: action.pane,
        mod: "editor-diff",
        props: paneProps(focus.space, target),
      });
    else if (action?.kind === "tab") fx.run("tab.new", { mod: "editor-diff", props: paneProps(focus.space, target) });
  } catch (error) {
    note = `Cannot open the diff: ${String(error)}`;
  }
  fx.seam.say(note);
  return { type: "diffOpened", key };
}

/** Runs the change to the index; the note it returns, if any, is the one to show. */
async function runOp(exec: Exec, { root, on }: Claim, op: ChangeOp): Promise<string | undefined> {
  if (op.kind === "stageAll") await stageAll(exec, root, on);
  else if (op.kind === "stage") {
    await stageFiles(exec, root, on, op.paths);
    return op.note;
  } else await unstageFiles(exec, root, on, op.paths);
  return undefined;
}

/** Runs the stage or unstage operation on the repository the list shows, then has it read again; a refusal shows in the note ("Cannot stage: …"), and so does the note the operation returns. While the list is busy it runs nothing and says it was refused, so the program puts the work back to wait. */
async function change(fx: ChangesEffects, { op }: Command<"change">): Promise<ChangesMsg> {
  const claim = fx.seam.claim();
  if (claim === undefined) return { type: "commandRefused" };
  try {
    const note = await runOp(fx.exec, claim, op);
    if (note !== undefined && fx.seam.still(claim.context)) fx.seam.say(note);
  } catch (error) {
    if (fx.seam.still(claim.context))
      fx.seam.say(`Cannot ${op.kind === "unstage" ? "unstage" : "stage"}: ${String(error)}`);
  } finally {
    fx.seam.release(true);
  }
  return { type: "opSettled" };
}

/** Commits the index, or with a plan stages by it first; a note of the plan shows after a successful commit, a failure shows as "Commit failed: …". While the list is busy it commits nothing and says it was refused, so the program puts the work back to wait. */
async function commit(fx: ChangesEffects, { message, plan }: Command<"commit">): Promise<ChangesMsg> {
  const claim = fx.seam.claim();
  if (claim === undefined) return { type: "commandRefused" };
  let cleared = false;
  try {
    if (plan === undefined) await commitChanges(fx.exec, claim.root, claim.on, message);
    else await stageAllAndCommit(fx.exec, claim.root, claim.on, message, plan);
    if (fx.seam.still(claim.context)) {
      cleared = true;
      if (plan?.kind === "paths" && plan.note !== undefined) fx.seam.say(plan.note);
    }
  } catch (error) {
    if (fx.seam.still(claim.context)) fx.seam.say(`Commit failed: ${String(error)}`);
  } finally {
    fx.seam.release(true);
  }
  return { type: "commitSettled", cleared };
}

/** Folds or opens a section: the choice is kept in the shared value the list's other sections use. */
function toggleFold(fx: ChangesEffects, { id }: Command<"toggleFold">): ChangesMsg | undefined {
  try {
    const value = toggleFolded(fx.readShared(FOLDED_KEY), id);
    fx.setShared(FOLDED_KEY, value);
    return { type: "foldWritten", value };
  } catch (error) {
    fx.seam.say(`Cannot keep the folded state: ${String(error)}`);
    return undefined;
  }
}

/**
 * The adapters of the column's commands, for one view.
 *
 * @param {ChangesEffects} fx - The calls of Herdr and of the machine, and the list's seam.
 * @returns {object} The adapter of each command, by the command's type.
 */
export function changesAdapters(fx: ChangesEffects) {
  return {
    openDiff: (command: Command<"openDiff">) => openDiff(fx, command),
    change: (command: Command<"change">) => change(fx, command),
    commit: (command: Command<"commit">) => commit(fx, command),
    askCommitAll: ({ root, on, message }: Command<"askCommitAll">): void => {
      fx.openOverlay({
        mod: MOD,
        kind: "dialog",
        modal: true,
        width: 420,
        height: 170,
        props: commitAllProps({ root, on, message }),
      });
    },
    openMenu: ({ root, on, target, items }: Command<"openMenu">): void => {
      fx.openOverlay({
        mod: MOD,
        kind: "popup",
        width: 220,
        height: menuHeight(items.length),
        props: menuProps({ root, on, target, items: [...items] }),
      });
    },
    toggleFold: (command: Command<"toggleFold">) => toggleFold(fx, command),
    focusFrame: (): void => fx.seam.focusFrame(),
    closeCommit: (): void => fx.seam.closeCommit(),
    say: ({ note }: Command<"say">): void => fx.seam.say(note),
    setMessage: ({ text }: Command<"setMessage">): void => fx.field()?.set(text),
    rememberAlways: (): void => fx.rememberAlways(),
    runLegacy: ({ run }: Command<"runLegacy">): ChangesMsg =>
      fx.seam.runLegacy(run) ? { type: "opSettled" } : { type: "commandRefused" },
  };
}

/**
 * What the loop does with a command whose adapter threw or rejected: the failure reaches `update`, which shows it.
 *
 * @param {ChangesCommand} command - The command that failed.
 * @param {unknown} error - What the adapter threw or rejected with.
 * @returns {ChangesMsg} The message that carries the failure to `update`.
 */
export function commandFailed(command: ChangesCommand, error: unknown): ChangesMsg {
  return { type: "commandFailed", command, error: String(error) };
}
