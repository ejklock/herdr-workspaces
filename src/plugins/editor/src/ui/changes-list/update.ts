// What a message does to the model of the Changes list, and the commands it asks for. Pure: no Herdr, no kit.
import type { FileToShow } from "#kernel/diff-pane.ts";
import { isFolded } from "#list/branches.ts";
import {
  clickOf,
  commitClickOf,
  commitColumnRows,
  commitFileKey,
  menuOf,
  type Entry,
  type Section,
} from "#list/column-rows.ts";
import { nextSeq, pendingRequest, type CommitAll } from "#list/confirm.ts";
import { graphFolded } from "#list/graph.ts";
import { pendingPick, type MenuPick } from "#list/menus.ts";
import type { CommitFile } from "#list/commit-files.ts";
import { arrowDirection, commitPlan, nextSelection, stageAllPlan, toggleOf } from "#list/target.ts";
import { closeCommit, commitFilesRead } from "./commit-mode.ts";
import {
  branchHereRow,
  closeRow,
  focusedRow,
  leaveFocusedRow,
  rowChanged,
  rowFocused,
  rowSubmitted,
  takeRows,
} from "./input-rows.ts";
import { afterEnded, loadedRead, placeRead, refresh, refreshAsked, reload, readFailed, shownRead } from "./load.ts";
import type { ChangeOp, ChangesCommand, ChangesModel, ChangesMsg } from "./model.ts";
import { entriesOf, filesOf, folded, rowsOf } from "./rows.ts";
import { pickedRow, runGitAction, sectionClicked, sectionMenuAsked } from "./sections.ts";
import { canRun, idle, openMenuFor, startClaimed, stay, type Step } from "./steps.ts";

/** Whether a commit can start: a message, a repository, and no read or command running. */
export const ready = ({ message, repository, loading, working }: ChangesModel): boolean =>
  Boolean(message.trim() && repository.root !== null && !loading && working === undefined);

/** The step that asks for a change to the index; nothing else is started until it answers. */
function startChange(model: ChangesModel, op: ChangeOp, before: readonly ChangesCommand[] = []): Step {
  return startClaimed(model, (at) => ({ type: "change", op, at }), before);
}

/** The step that starts a commit of the index, or, with `plan` "stage-all", of the files the stage-all plan lists. */
function startCommit(
  model: ChangesModel,
  message: string,
  plan: "index" | "ask" | "stage-all",
  before: readonly ChangesCommand[] = [],
): Step {
  const { changes, conflicted, limited } = model.repository;
  const stage = plan === "index" ? undefined : stageAllPlan({ changes, conflicted, limited });
  const [started, commands] = startClaimed(
    model,
    (at) => ({ type: "commit", message, ...(stage === undefined ? {} : { plan: stage }), at }),
    before,
  );
  return started === model ? [model, commands] : [{ ...started, committing: true }, commands];
}

/** Commits by the lists as shown: the staged files alone; with nothing staged, stage all after asking (or at once once Always was chosen); with nothing to commit, only a note. */
function pressCommit(model: ChangesModel): Step {
  const { repository } = model;
  if (!ready(model) || !idle(model) || repository.root === null) return stay(model);
  const message = model.message.trim();
  const plan = commitPlan({
    staged: repository.staged,
    changes: repository.changes,
    conflicts: repository.conflicts,
    always: model.always,
    inProgress: repository.progress !== undefined,
  });
  if (plan === "nothing") return [{ ...model, note: "No changes to commit" }, []];
  if (plan === "ask") return [model, [{ type: "askCommitAll", root: repository.root, on: repository.on, message }]];
  return startCommit(model, message, plan);
}

/** Commits a confirmed "Stage all and commit"; Always first stores the choice. The lists may have changed since the dialog opened, so it decides again from them. */
function commitAll(model: ChangesModel, { message, remember }: CommitAll): Step {
  const before: ChangesCommand[] = remember ? [{ type: "rememberAlways" }] : [];
  const { repository } = model;
  const plan = commitPlan({
    staged: repository.staged,
    changes: repository.changes,
    conflicts: repository.conflicts,
    always: true,
    inProgress: repository.progress !== undefined,
  });
  if (plan === "nothing") return [{ ...model, note: "No changes to commit" }, before];
  return startCommit(model, message, plan, before);
}

/** The Changes header's "+": stages by the plan for the list as shown, which also covers files past the list's limit. */
function stageEverything(model: ChangesModel): Step {
  const { changes, conflicted, limited } = model.repository;
  const plan = stageAllPlan({ changes, conflicted, limited });
  if (plan.kind === "everything") return startChange(model, { kind: "stageAll" });
  if (plan.paths.length === 0) return stay(model);
  return startChange(model, {
    kind: "stage",
    paths: plan.paths,
    ...(plan.note === undefined ? {} : { note: plan.note }),
  });
}

/** The step that hands the file to the diff pane; nothing while no repository is read. */
function showEntry(model: ChangesModel, entry: Entry, before: readonly ChangesCommand[] = []): Step {
  const { root, on } = model.repository;
  if (root === null) return [model, before];
  const file: FileToShow = { root, path: entry.path, on };
  return [model, [...before, { type: "openDiff", key: entry.key, file }]];
}

/** The step that hands a file of the open commit to the diff pane: against its first parent, against nothing for the root commit, with the old path of a rename. Nothing while the commit's files are not read. */
function showCommitFile(model: ChangesModel, file: CommitFile, before: readonly ChangesCommand[] = []): Step {
  const { root, on } = model.repository;
  const { commitMode } = model;
  if (root === null || commitMode === undefined || commitMode.state.kind !== "ready") return [model, before];
  const { parent } = commitMode.state;
  const target: FileToShow = {
    root,
    path: file.path,
    on,
    commit: commitMode.sha,
    ...(parent === undefined ? {} : { parent }),
    ...(file.status === "R" && file.oldPath !== undefined ? { oldPath: file.oldPath } : {}),
  };
  return [model, [...before, { type: "openDiff", key: commitFileKey(file.path), file: target }]];
}

/** The file a click or an arrow key shows in the working-tree list, or in the open commit's list. */
function moveSelection(model: ChangesModel, direction: "up" | "down"): Step {
  const { commitMode } = model;
  if (commitMode !== undefined) {
    const state = commitMode.state;
    if (state.kind !== "ready") return stay(model);
    const key = nextSelection(
      state.files.map((file) => commitFileKey(file.path)),
      model.selected ?? undefined,
      direction,
    );
    const file = state.files.find((f) => commitFileKey(f.path) === key);
    return file === undefined ? stay(model) : showCommitFile(model, file);
  }
  const entries = entriesOf(model, true);
  const key = nextSelection(
    entries.map((e) => e.key),
    model.selected ?? undefined,
    direction,
  );
  const entry = entries.find((e) => e.key === key);
  return entry === undefined ? stay(model) : showEntry(model, entry);
}

/** What Space would do on the selected row: stage or unstage its file; none for a conflict, no selection, no repository or a folded section. */
function toggleOfSelected(model: ChangesModel): { kind: "stage" | "unstage"; path: string } | undefined {
  const toggle = toggleOf(model.selected ?? undefined);
  if (toggle === undefined || model.repository.root === null) return undefined;
  return folded(model, toggle.kind === "stage" ? "changes" : "staged") ? undefined : toggle;
}

/**
 * Whether the list's key handler must stop a key from going on: the arrows, a Space that has a file to toggle, and Escape in the
 * commit box or an input row. It asks what `update` does with the key, and is read before the key is sent.
 *
 * @param {ChangesModel} model - The model as drawn.
 * @param {{ key: string; keystroke: string }} press - The key and what its chord reads as.
 * @returns {boolean} True when the program takes the key.
 */
export function claimsKey(model: ChangesModel, press: { key: string; keystroke: string }): boolean {
  if (focusedRow(model) !== undefined) return press.key === "escape";
  if (model.typing) return press.key === "escape";
  if (press.keystroke === "space") return toggleOfSelected(model) !== undefined;
  return arrowDirection(press.keystroke) !== undefined;
}

/** Escape leaves the input row or the commit box that has the keyboard and every other key is theirs; while no field has it, a plain up or down arrow selects the previous and next file and Space stages or unstages the selected one. */
function keyPressed(model: ChangesModel, press: { key: string; keystroke: string }): Step {
  if (focusedRow(model) !== undefined) return press.key === "escape" ? leaveFocusedRow(model) : stay(model);
  if (model.typing) {
    if (press.key !== "escape") return stay(model);
    return [{ ...model, typing: false }, [{ type: "focusFrame" }]];
  }
  if (press.keystroke === "space") {
    const toggle = toggleOfSelected(model);
    if (toggle === undefined || !canRun(model)) return stay(model);
    return startChange(model, { kind: toggle.kind, paths: [toggle.path] });
  }
  const direction = arrowDirection(press.keystroke);
  return direction === undefined ? stay(model) : moveSelection(model, direction);
}

/** A click on a row of the files column: fold a header or show a file. */
function rowClicked(model: ChangesModel, key: string): Step {
  const click = clickOf(rowsOf(model), key);
  if (click === undefined) return stay(model);
  const focus: ChangesCommand = { type: "focusFrame" };
  if (click.kind === "toggle") return [model, [focus, { type: "toggleFold", id: click.section }]];
  return showEntry(model, click.entry, [focus]);
}

/** A right-click on a row: the menu of the row's actions, while the list is idle. */
const rowMenuAsked = (model: ChangesModel, key: string): Step => openMenuFor(model, menuOf(rowsOf(model), key));

/** A click on a row of the open commit's files: back to the working-tree changes, or a file's change in the commit. */
function commitRowClicked(model: ChangesModel, key: string): Step {
  const { commitMode } = model;
  if (commitMode === undefined) return stay(model);
  const click = commitClickOf(commitColumnRows(commitMode), key);
  if (click === undefined) return stay(model);
  const focus: ChangesCommand = { type: "focusFrame" };
  if (click.kind === "back") return [closeCommit(model), [focus]];
  return showCommitFile(model, click.file, [focus]);
}

/** Runs each confirmed request once, for the repository shown only; a request that arrives while a command runs waits. */
function takeRequest(step: Step): Step {
  const [model, commands] = step;
  if (model.handled === undefined) return step;
  const request = pendingRequest(model.confirmed, model.handled);
  if (request === undefined) return step;
  const { root, on } = request.action;
  const handled = { ...model, handled: request.seq };
  if (root !== model.repository.root || on !== model.repository.on) return [handled, commands];
  if (!canRun(model)) return step;
  const { action } = request;
  const next = action.kind === "commit-all" ? commitAll(handled, action) : runGitAction(handled, action);
  return [next[0], [...commands, ...next[1]]];
}

/** The step of a picked item of a file row: stage a Changes file, unstage a Staged Changes file, when the row is still listed. */
function pickedFile(model: ChangesModel, section: Section, path: string, item: string): Step {
  if (!filesOf(model, section).some((f) => f.path === path)) return stay(model);
  if (section === "changes" && item === "stage") return startChange(model, { kind: "stage", paths: [path] });
  if (section === "staged" && item === "unstage") return startChange(model, { kind: "unstage", paths: [path] });
  return stay(model);
}

/** The step of a picked item of a section header: stage all while Changes has files, unstage all while Staged Changes has files. */
function pickedSection(model: ChangesModel, section: Section, item: string): Step {
  if (filesOf(model, section).length === 0) return stay(model);
  if (section === "changes" && item === "stage-all") return stageEverything(model);
  if (section === "staged" && item === "unstage-all")
    return startChange(model, { kind: "unstage", paths: model.repository.staged.map((f) => f.path) });
  return stay(model);
}

/** The step of a picked item of a file or a section row: stage or unstage by the lists as shown. */
function pickedFileOrSection(model: ChangesModel, { target, item }: MenuPick): Step {
  if (target.kind === "file") return pickedFile(model, target.section, target.path, item);
  return target.kind === "section" ? pickedSection(model, target.section, item) : stay(model);
}

/** Runs each menu pick once, for the repository shown only, by what the row is; a pick that arrives while a command runs waits. */
function takePick(step: Step): Step {
  const [model, commands] = step;
  if (model.pickHandled === undefined) return step;
  const picked = pendingPick(model.picked, model.pickHandled);
  if (picked === undefined) return step;
  const { root, on, target } = picked.pick;
  const handled = { ...model, pickHandled: picked.seq };
  if (root !== model.repository.root || on !== model.repository.on) return [handled, commands];
  if (!canRun(model)) return step;
  const next =
    target.kind === "file" || target.kind === "section"
      ? pickedFileOrSection(handled, picked.pick)
      : pickedRow(handled, picked.pick);
  return [next[0], [...commands, ...next[1]]];
}

/** What waits for the list to be idle: the confirmed request, then the picked item, then the Enter of an input row. */
const settle = (step: Step): Step => takeRows(takePick(takeRequest(step)));

/** The model once the command in flight is over, whatever it came to. */
const ended = (model: ChangesModel): ChangesModel => ({ ...model, working: undefined });

/** The step once a command that held the list answered: its note shows while the list still shows the place it ran for, and the repository is read again when it changed. */
function settled(
  model: ChangesModel,
  { context, note, reload: again }: { context?: string | undefined; note?: string | undefined; reload?: boolean },
  extra: Partial<ChangesModel> = {},
): Step {
  const free: ChangesModel = { ...ended(model), ...extra };
  const kept = note !== undefined && context === model.repository.context ? { ...free, note } : free;
  return again === true ? reload(kept) : afterEnded(kept);
}

/** The step once a command answered: the input row it ended closes while the list still shows the place it ran for, then the note shows, the repository is read again when it changed, and what waited for the list runs. */
function opAnswered(model: ChangesModel, msg: Extract<ChangesMsg, { type: "opSettled" }>): Step {
  const [open, closing] =
    msg.closeRow !== undefined && msg.context === model.repository.context
      ? closeRow(model, msg.closeRow, true)
      : stay(model);
  const [next, commands] = settle(settled(open, msg));
  return [next, [...closing, ...commands]];
}

/** The step once the check of a Branch here answered: the name row opens at the commit or a row at another commit closes, then the reason shows and the repository is read again. */
function branchHereAnswered(model: ChangesModel, msg: Extract<ChangesMsg, { type: "branchHereRead" }>): Step {
  const [open, row] = branchHereRow(model, msg);
  const [next, commands] = settle(settled(open, { context: msg.context, note: msg.reason, reload: true }));
  return [next, [...row, ...commands]];
}

/** Whether a failed command is the one that holds the list: only its failure frees it, any other leaves the work in flight alone. */
function holds(model: ChangesModel, command: ChangesCommand): boolean {
  const { working } = model;
  return working !== undefined && (working === command || JSON.stringify(working) === JSON.stringify(command));
}

/** What a failed command does: a read shows the reason; the command that holds the list frees it, and what waited for the list runs; any failure shows in the note. */
function commandFailed(model: ChangesModel, command: ChangesCommand, error: string): Step {
  if (command.type === "read") return settle(readFailed(model, command, error));
  const freed = holds(model, command);
  const base = freed ? { ...ended(model), committing: false } : model;
  const step: Step = [{ ...base, note: error }, []];
  return freed ? settle(step) : step;
}

/** The first read of a shared value that holds the last request: the ones stored already belong to an earlier session, so only later ones run. */
const firstSeq = (stored: unknown): number => nextSeq(stored) - 1;

/** The step after a section was folded or opened: the Commits and Graph sections read their logs only while open, so opening one reads. */
function foldWritten(model: ChangesModel, value: unknown, id: string | undefined): Step {
  const next = { ...model, folded: value };
  const opened = id === "graph" ? !graphFolded(value) : id === "commits" && !isFolded(value, "commits");
  return opened && next.place !== undefined ? refresh(next, next.place) : [next, []];
}

/** The step of a sync button: fetch, pull or push the current branch, while the list is idle. */
function syncClicked(model: ChangesModel, kind: Extract<ChangesMsg, { type: "syncClicked" }>["kind"]): Step {
  const branch = model.repository.branches.find((b) => b.current);
  if (branch === undefined) return stay(model);
  return startClaimed(model, (at) => ({ type: "sync", kind, branch, at }));
}

type Handlers = {
  readonly [Type in ChangesMsg["type"]]: (model: ChangesModel, msg: Extract<ChangesMsg, { type: Type }>) => Step;
};

/** What each message does: the readings store what Herdr holds, the rest are what a person did and how a command ended. */
const HANDLERS: Handlers = {
  placeRead: (model, msg) => placeRead(model, msg.place),
  refreshAsked: (model, msg) => refreshAsked(model, msg.place, msg.shown),
  shownRead: (model, msg) => shownRead(model, msg.place, msg.shown),
  loaded: (model, msg) => settle(loadedRead(model, msg)),
  watchFailed: (model) => [{ ...model, watchLost: true }, []],
  commitFilesRead: (model, msg) => commitFilesRead(model, msg),
  heightMeasured: (model, msg) => (model.height === msg.height ? stay(model) : [{ ...model, height: msg.height }, []]),
  syncClicked: (model, msg) => syncClicked(model, msg.kind),
  rowChanged: (model, msg) => rowChanged(model, msg.row, msg.text),
  rowFocused: (model, msg) => rowFocused(model, msg.row, msg.focused),
  rowSubmitted: (model, msg) => rowSubmitted(model, msg.row),
  branchHereRead: (model, msg) => branchHereAnswered(model, msg),
  noted: (model, msg) => (model.note === msg.note ? stay(model) : [{ ...model, note: msg.note }, []]),
  colorsRead: (model, msg) => [{ ...model, colors: msg.colors }, []],
  foldedRead: (model, msg) => [{ ...model, folded: msg.value }, []],
  foldWritten: (model, msg) => foldWritten(model, msg.value, msg.id),
  alwaysRead: (model, msg) => (model.always === msg.value ? stay(model) : [{ ...model, always: msg.value }, []]),
  confirmedRead: (model, msg) =>
    settle([{ ...model, confirmed: msg.value, handled: model.handled ?? firstSeq(msg.value) }, []]),
  pickedRead: (model, msg) =>
    settle([{ ...model, picked: msg.value, pickHandled: model.pickHandled ?? firstSeq(msg.value) }, []]),
  splitRead: (model, msg) => [{ ...model, split: msg.value }, []],
  splitResized: (model, msg) => [model, [{ type: "keepSplit", lower: msg.lower }]],
  rowClicked: (model, msg) => rowClicked(model, msg.key),
  rowMenuAsked: (model, msg) => rowMenuAsked(model, msg.key),
  sectionClicked: (model, msg) => sectionClicked(model, msg.key),
  sectionMenuAsked: (model, msg) => sectionMenuAsked(model, msg.key),
  commitRowClicked: (model, msg) => commitRowClicked(model, msg.key),
  keyPressed: (model, msg) => keyPressed(model, msg),
  fieldChanged: (model, msg) => (model.message === msg.text ? stay(model) : [{ ...model, message: msg.text }, []]),
  fieldFocused: (model, msg) => (model.typing === msg.focused ? stay(model) : [{ ...model, typing: msg.focused }, []]),
  fieldSubmitted: (model) => pressCommit(model),
  commitClicked: (model) => pressCommit(model),
  diffOpened: (model, msg) => [{ ...model, selected: msg.key, note: msg.note ?? null }, []],
  opSettled: (model, msg) => opAnswered(model, msg),
  commitSettled: (model, msg) => {
    const [next, commands] = settled(
      model,
      { ...msg, reload: true },
      { committing: false, message: msg.cleared ? "" : model.message },
    );
    return [next, msg.cleared ? [...commands, { type: "setMessage", text: "" }] : commands];
  },
  commandFailed: (model, msg) => commandFailed(model, msg.command, msg.error),
};

/**
 * What one message does to the model.
 *
 * @param {ChangesModel} model - The model before the message.
 * @param {ChangesMsg} msg - The message.
 * @returns {readonly [ChangesModel, readonly ChangesCommand[]]} The model after it, and the commands to run once it is drawn.
 */
export function update(model: ChangesModel, msg: ChangesMsg): readonly [ChangesModel, readonly ChangesCommand[]] {
  const handle = HANDLERS[msg.type] as (model: ChangesModel, msg: ChangesMsg) => Step;
  return handle(model, msg);
}
