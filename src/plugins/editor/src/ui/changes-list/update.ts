// What a message does to the model of the Changes list below its header, and the commands it asks for. Pure: no Herdr, no kit.
import type { FileToShow } from "#kernel/diff-pane.ts";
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
import { pendingPick, type MenuPick } from "#list/menus.ts";
import type { CommitFile } from "#list/commit-files.ts";
import { arrowDirection, commitPlan, nextSelection, stageAllPlan, toggleOf } from "#list/target.ts";
import type { ChangeOp, ChangesCommand, ChangesModel, ChangesMsg, Legacy, Snapshot } from "./model.ts";
import { entriesOf, filesOf, folded, rowsOf } from "./rows.ts";
import { isSectionAction, pickedRow, runSectionAction, sectionClicked, sectionMenuAsked } from "./sections.ts";
import { canRun, openMenuFor, stay, type Step } from "./steps.ts";

/** The commands that hold `working` from the time they start until their answer: a failure of any other command leaves the work in flight alone. */
const HOLDS_WORKING: ReadonlySet<ChangesCommand["type"]> = new Set([
  "change",
  "commit",
  "runLegacy",
  "switchBranch",
  "mergeBranch",
  "restoreStash",
  "askDropStash",
  "runAction",
]);

/** Whether a commit can start: a message, a repository, and no read or command running. */
export const ready = ({ message, snapshot, working }: ChangesModel): boolean =>
  Boolean(message.trim() && snapshot.root !== null && !snapshot.busy && !snapshot.loading && !working);

/** The step that asks the list to run a change to the index; nothing else is started until it answers. */
function startChange(model: ChangesModel, op: ChangeOp, before: readonly ChangesCommand[] = []): Step {
  return [{ ...model, working: true }, [...before, { type: "change", op }]];
}

/** The step that starts a commit of the index, or, with `plan` "stage-all", of the files the stage-all plan lists. */
function startCommit(
  model: ChangesModel,
  message: string,
  plan: "index" | "ask" | "stage-all",
  before: readonly ChangesCommand[] = [],
): Step {
  const { changes, conflicted, limited } = model.snapshot;
  const stage = plan === "index" ? undefined : stageAllPlan({ changes, conflicted, limited });
  return [
    { ...model, working: true, committing: true },
    [...before, { type: "commit", message, ...(stage === undefined ? {} : { plan: stage }) }],
  ];
}

/** Commits by the lists as shown: the staged files alone; with nothing staged, stage all after asking (or at once once Always was chosen); with nothing to commit, only a note. */
function pressCommit(model: ChangesModel): Step {
  const { snapshot } = model;
  if (!ready(model) || !snapshot.idle || snapshot.root === null) return stay(model);
  const message = model.message.trim();
  const plan = commitPlan({
    staged: snapshot.staged,
    changes: snapshot.changes,
    conflicts: snapshot.conflicts,
    always: model.always,
    inProgress: snapshot.inProgress,
  });
  if (plan === "nothing") return [model, [{ type: "say", note: "No changes to commit" }]];
  if (plan === "ask") return [model, [{ type: "askCommitAll", root: snapshot.root, on: snapshot.on, message }]];
  return startCommit(model, message, plan);
}

/** Commits a confirmed "Stage all and commit"; Always first stores the choice. The lists may have changed since the dialog opened, so it decides again from them. */
function commitAll(model: ChangesModel, { message, remember }: CommitAll): Step {
  const before: ChangesCommand[] = remember ? [{ type: "rememberAlways" }] : [];
  const { snapshot } = model;
  const plan = commitPlan({
    staged: snapshot.staged,
    changes: snapshot.changes,
    conflicts: snapshot.conflicts,
    always: true,
    inProgress: snapshot.inProgress,
  });
  if (plan === "nothing") return [model, [...before, { type: "say", note: "No changes to commit" }]];
  return startCommit(model, message, plan, before);
}

/** The Changes header's "+": stages by the plan for the list as shown, which also covers files past the list's limit. */
function stageEverything(model: ChangesModel): Step {
  const { changes, conflicted, limited } = model.snapshot;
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
  const { root, on } = model.snapshot;
  if (root === null) return [model, before];
  const file: FileToShow = { root, path: entry.path, on };
  return [model, [...before, { type: "openDiff", key: entry.key, file }]];
}

/** The step that hands a file of the open commit to the diff pane: against its first parent, against nothing for the root commit, with the old path of a rename. Nothing while the commit's files are not read. */
function showCommitFile(model: ChangesModel, file: CommitFile, before: readonly ChangesCommand[] = []): Step {
  const { root, on, commitMode } = model.snapshot;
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
  const { commitMode } = model.snapshot;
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
  if (toggle === undefined || model.snapshot.root === null) return undefined;
  return folded(model, toggle.kind === "stage" ? "changes" : "staged") ? undefined : toggle;
}

/**
 * Whether the list's key handler must stop a key from going on: the arrows, a Space that has a file to toggle, and Escape in the
 * commit box. It asks what `update` does with the key, and is read before the key is sent.
 *
 * @param {ChangesModel} model - The column's model as drawn.
 * @param {{ key: string; keystroke: string }} press - The key and what its chord reads as.
 * @returns {boolean} True when the column takes the key.
 */
export function claimsKey(model: ChangesModel, press: { key: string; keystroke: string }): boolean {
  if (model.typing) return press.key === "escape";
  if (press.keystroke === "space") return toggleOfSelected(model) !== undefined;
  return arrowDirection(press.keystroke) !== undefined;
}

/** Escape leaves the commit box; while not typing, a plain up or down arrow selects the previous and next file and Space stages or unstages the selected one. */
function keyPressed(model: ChangesModel, press: { key: string; keystroke: string }): Step {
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
  const { commitMode } = model.snapshot;
  if (commitMode === undefined) return stay(model);
  const click = commitClickOf(commitColumnRows(commitMode), key);
  if (click === undefined) return stay(model);
  const focus: ChangesCommand = { type: "focusFrame" };
  if (click.kind === "back") return [model, [focus, { type: "closeCommit" }]];
  return showCommitFile(model, click.file, [focus]);
}

/** The step that asks the list's own handler to run what the column does not: a confirmed action or a picked item. */
function handOn(model: ChangesModel, run: Legacy): Step {
  return [{ ...model, working: true }, [{ type: "runLegacy", run }]];
}

/** Runs each confirmed request once, for the repository shown only; a request that arrives while a command runs waits. */
function takeRequest(step: Step): Step {
  const [model, commands] = step;
  if (model.handled === undefined) return step;
  const request = pendingRequest(model.confirmed, model.handled);
  if (request === undefined) return step;
  const { root, on } = request.action;
  const handled = { ...model, handled: request.seq };
  if (root !== model.snapshot.root || on !== model.snapshot.on) return [handled, commands];
  if (!canRun(model)) return step;
  const { action } = request;
  const next =
    action.kind === "commit-all"
      ? commitAll(handled, action)
      : isSectionAction(action)
        ? runSectionAction(handled, action)
        : handOn(handled, { kind: "action", action });
  return [takenBy(next[0], "request", request.seq), [...commands, ...next[1]]];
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
    return startChange(model, { kind: "unstage", paths: model.snapshot.staged.map((f) => f.path) });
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
  if (root !== model.snapshot.root || on !== model.snapshot.on) return [handled, commands];
  if (!canRun(model)) return step;
  const next =
    target.kind === "file" || target.kind === "section"
      ? pickedFileOrSection(handled, picked.pick)
      : (pickedRow(handled, picked.pick) ?? handOn(handled, { kind: "pick", pick: picked.pick }));
  return [takenBy(next[0], "pick", picked.seq), [...commands, ...next[1]]];
}

/** What waits for the list to be idle: the confirmed request, then the picked item. It starts only from a list read, so a command's answer, which comes before the list is read again, starts nothing. */
const settle = (step: Step): Step => takePick(takeRequest(step));

/** The model once the command in flight is over, whatever it came to. */
const ended = (model: ChangesModel): ChangesModel => ({ ...model, working: false, taken: undefined });

/** The model with the request or the pick the command just started takes remembered; a step that started no command remembers none. */
const takenBy = (model: ChangesModel, from: "request" | "pick", seq: number): ChangesModel =>
  model.working ? { ...model, taken: { from, seq } } : model;

/** The step after the list refused a command because it was busy again: what the command took goes back to wait for the next read that shows the list idle. */
function refused(model: ChangesModel): Step {
  const { taken } = model;
  const free = { ...ended(model), committing: false };
  if (taken === undefined) return [free, []];
  const before = taken.seq - 1;
  return [taken.from === "request" ? { ...free, handled: before } : { ...free, pickHandled: before }, []];
}

/** The model after the list's snapshot changed: another folder starts the box and the selection over, and a selection that is no longer listed goes. */
function snapshotRead(model: ChangesModel, snapshot: Snapshot): Step {
  const before = model.snapshot;
  const read = { ...model, snapshot };
  if (snapshot.context !== before.context) {
    const cleared = { ...read, selected: null, message: "" };
    return settle([cleared, model.message === "" ? [] : [{ type: "setMessage", text: "" }]]);
  }
  const gone =
    snapshot.epoch !== before.epoch ||
    (snapshot.commitMode === undefined &&
      read.selected !== null &&
      !entriesOf(read, false).some((e) => e.key === read.selected));
  return settle([gone ? { ...read, selected: null } : read, []]);
}

/** The first read of a shared value that holds the last request: the ones stored already belong to an earlier session, so only later ones run. */
const firstSeq = (stored: unknown): number => nextSeq(stored) - 1;

type Handlers = {
  readonly [Type in ChangesMsg["type"]]: (model: ChangesModel, msg: Extract<ChangesMsg, { type: Type }>) => Step;
};

/** What each message does: the readings store what Herdr and the list hold, the rest are what a person did and how a command ended. */
const HANDLERS: Handlers = {
  snapshotRead: (model, msg) => snapshotRead(model, msg.snapshot),
  colorsRead: (model, msg) => [{ ...model, colors: msg.colors }, []],
  foldedRead: (model, msg) => [{ ...model, folded: msg.value }, []],
  foldWritten: (model, msg) => [{ ...model, folded: msg.value }, []],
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
  diffOpened: (model, msg) => [{ ...model, selected: msg.key }, []],
  opSettled: (model) => [ended(model), []],
  commitSettled: (model, msg) => [
    { ...ended(model), committing: false, message: msg.cleared ? "" : model.message },
    msg.cleared ? [{ type: "setMessage", text: "" }] : [],
  ],
  commandRefused: (model) => refused(model),
  commandFailed: (model, msg) => [
    HOLDS_WORKING.has(msg.command.type) ? { ...ended(model), committing: false } : model,
    [{ type: "say", note: msg.error }],
  ],
};

/**
 * What one message does to the column's model.
 *
 * @param {ChangesModel} model - The model before the message.
 * @param {ChangesMsg} msg - The message.
 * @returns {readonly [ChangesModel, readonly ChangesCommand[]]} The model after it, and the commands to run once it is drawn.
 */
export function update(model: ChangesModel, msg: ChangesMsg): readonly [ChangesModel, readonly ChangesCommand[]] {
  const handle = HANDLERS[msg.type] as (model: ChangesModel, msg: ChangesMsg) => Step;
  return handle(model, msg);
}
