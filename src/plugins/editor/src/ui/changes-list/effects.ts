// What the commands of the files and the commit box do against git, Herdr and the old view: read the repository, list a commit's files,
// hand a file to the diff pane, stage, unstage and commit, open a dialog or a menu, fold a section; the sections' own are in
// `section-effects.ts`. The calls are handed in, so nothing here imports Herdr or the kit: the entry gives `exec`, the shared values and
// the rest, and the old view gives the seam. A command that works in the repository carries the repository it was decided for, so it
// runs there whatever place the list shows by the time it runs.
import type { Exec } from "@herdr-ade/kernel";
import { diffTarget, nextTargets, paneProps, renamedKey } from "#kernel/diff-pane.ts";
import { EARLIER_TARGETS_KEY, TARGETS_KEY } from "#kernel/view-targets.ts";
import { FOLDED_KEY, toggleFolded } from "#list/branches.ts";
import { readCommitFiles } from "#list/commit-files.ts";
import { commitAllProps } from "#list/confirm.ts";
import { toggleGraph } from "#list/graph.ts";
import { menuHeight, menuProps } from "#list/menus.ts";
import {
  commitChanges,
  loadChanges,
  stageAll,
  stageAllAndCommit,
  stageFiles,
  syncBranch,
  unstageFiles,
} from "#list/ops.ts";
import { placeKey, type ChangeOp, type ChangesCommand, type ChangesMsg, type Claim } from "./model.ts";
import { stillAt, type ChangesEffects } from "./ports.ts";
import { sectionAdapters } from "./section-effects.ts";
import { syncFailure } from "./sync.ts";

type Command<Type extends ChangesCommand["type"]> = Extract<ChangesCommand, { readonly type: Type }>;

/** The mod that draws the dialogs and the menus the program opens. */
const MOD = "editor-changes";

/** Reads the repository of the place, as far as the place still is the one that was read. */
async function read(
  fx: ChangesEffects,
  { cwd, on, context, graphPages, commitPages, known }: Command<"read">,
): Promise<ChangesMsg> {
  const current = () => placeKey(fx.seam.readLocation()) === context;
  const loaded = await loadChanges(fx.exec, cwd, on, current, graphPages, commitPages, known);
  return { type: "loaded", context, on, loaded, graphPages, commitPages, current: current() };
}

/** Reads the files a commit changed. */
async function openCommit(fx: ChangesEffects, { at, epoch, sha, subject }: Command<"openCommit">): Promise<ChangesMsg> {
  const result = await readCommitFiles(fx.exec, at.root, at.on, sha);
  return { type: "commitFilesRead", epoch, sha, subject, result };
}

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
  return { type: "diffOpened", key, note };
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

/** Runs the stage or unstage operation in the repository the command names, then has it read again; a refusal shows in the note ("Cannot stage: …"), and so does the note the operation returns. */
async function change(fx: ChangesEffects, { op, at }: Command<"change">): Promise<ChangesMsg> {
  let note: string | undefined;
  try {
    note = await runOp(fx.exec, at, op);
  } catch (error) {
    note = `Cannot ${op.kind === "unstage" ? "unstage" : "stage"}: ${String(error)}`;
  }
  return { type: "opSettled", context: at.context, note, reload: true };
}

/** Commits the index, or with a plan stages by it first; a note of the plan shows after a successful commit, a failure shows as "Commit failed: …". The message box is emptied only while the list still shows the place the commit was made for. */
async function commit(fx: ChangesEffects, { message, plan, at }: Command<"commit">): Promise<ChangesMsg> {
  let cleared = false;
  let note: string | undefined;
  try {
    if (plan === undefined) await commitChanges(fx.exec, at.root, at.on, message);
    else await stageAllAndCommit(fx.exec, at.root, at.on, message, plan);
    if (stillAt(fx, at)) {
      cleared = true;
      if (plan?.kind === "paths") note = plan.note;
    }
  } catch (error) {
    note = `Commit failed: ${String(error)}`;
  }
  return { type: "commitSettled", cleared, context: at.context, note };
}

/** Fetches, pulls or pushes the current branch; a push of a branch with no upstream opens the dialog that asks before publishing it. */
async function sync(fx: ChangesEffects, { kind, branch, at }: Command<"sync">): Promise<ChangesMsg> {
  let note: string | undefined;
  try {
    const publish = await syncBranch(fx.exec, kind, at.root, at.on, branch);
    if (publish !== undefined)
      fx.openOverlay({ mod: MOD, kind: "dialog", modal: true, width: 420, height: 170, props: publish });
  } catch (error) {
    note = syncFailure(kind, error);
  }
  return { type: "opSettled", context: at.context, note, reload: true };
}

/** Folds or opens a section: the choice is kept in the shared value the program's other sections use. */
function toggleFold(fx: ChangesEffects, { id }: Command<"toggleFold">): ChangesMsg {
  try {
    const stored = fx.readShared(FOLDED_KEY);
    const value = id === "graph" ? toggleGraph(stored) : toggleFolded(stored, id);
    fx.setShared(FOLDED_KEY, value);
    return { type: "foldWritten", value, id };
  } catch (error) {
    return { type: "noted", note: `Cannot keep the folded state: ${String(error)}` };
  }
}

/** Runs a git flow of the old view in the repository the command names; the old view says how it ended. */
async function runLegacy(fx: ChangesEffects, { run, at }: Command<"runLegacy">): Promise<ChangesMsg> {
  const done = await fx.seam.runLegacy(run, at);
  return { type: "opSettled", context: at.context, note: done.note, reload: done.reload };
}

/**
 * The adapters of the program's commands, for one view.
 *
 * @param {ChangesEffects} fx - The calls of Herdr and of the machine, and the old view's seam.
 * @returns {object} The adapter of each command, by the command's type.
 */
export function changesAdapters(fx: ChangesEffects) {
  return {
    ...sectionAdapters(fx),
    read: (command: Command<"read">) => read(fx, command),
    openCommit: (command: Command<"openCommit">) => openCommit(fx, command),
    openDiff: (command: Command<"openDiff">) => openDiff(fx, command),
    change: (command: Command<"change">) => change(fx, command),
    commit: (command: Command<"commit">) => commit(fx, command),
    sync: (command: Command<"sync">) => sync(fx, command),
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
    setMessage: ({ text }: Command<"setMessage">): void => fx.field()?.set(text),
    rememberAlways: (): void => fx.rememberAlways(),
    runLegacy: (command: Command<"runLegacy">) => runLegacy(fx, command),
    openRow: ({ row }: Command<"openRow">): void => fx.seam.openRow(row),
    closeRows: (): void => fx.seam.closeRows(),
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
