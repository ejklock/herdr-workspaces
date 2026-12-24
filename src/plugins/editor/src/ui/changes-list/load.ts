// How the Changes list loads its repository: when a read starts, what it asks for, what a finished read does to the model, and what
// another place does to what is held. The tick and the folder watch only ask for a refresh; the read itself is a command whose answer
// comes back as a message. Pure: no Herdr, no kit.
import { isFolded } from "#list/branches.ts";
import { graphFolded, layoutGraph, type Commit } from "#list/graph.ts";
import { readsLogs } from "#list/refresh.ts";
import {
  EMPTY_REPOSITORY,
  keeping,
  placeKey,
  type ChangesCommand,
  type ChangesModel,
  type ChangesMsg,
  type Place,
  type Repository,
} from "./model.ts";
import { entriesOf } from "./rows.ts";
import { stay, type Step } from "./steps.ts";

/** What the list says of a folder in no repository; while it does, a read first asks git whether there is one. */
const NO_REPOSITORY = "Not a git repository";

type ReadAnswer = Extract<ChangesMsg, { type: "loaded" }>;

/** The history graph laid out from the commits read so far; the lanes are computed over the whole list, so the earlier pages' rows stay. */
function graphOf(commits: Commit[], pages: number): Repository["graph"] {
  const rows = layoutGraph(commits);
  return { commits, rows, width: Math.max(1, ...rows.map((row) => row.width)), pages };
}

/** The pages of the Graph and of the Commits section a read asks for; a folded section reads none. */
function pagesToRead({ folded, repository }: ChangesModel): [graph: number, commits: number] {
  return [graphFolded(folded) ? 0 : repository.graph.pages, isFolded(folded, "commits") ? 0 : repository.commitPages];
}

/** The fingerprint whose logs are on screen when a read at these pages can reuse them, else none. */
function heldFingerprint(
  { full, known }: ChangesModel,
  context: string,
  graphPages: number,
  commitPages: number,
): string | undefined {
  if (full || known === undefined) return undefined;
  return readsLogs(known, { fingerprint: known.fingerprint, context, graphPages, commitPages })
    ? undefined
    : known.fingerprint;
}

/** The model for another place: what was read there last shows, or nothing; the open commit, the note, the selection, the typed message and the input rows go; the folder watch starts over. */
function resetContext(model: ChangesModel, context: string): Step {
  const first = model.repository.context === undefined;
  const kept = model.kept.get(context);
  const reset: ChangesModel = {
    ...model,
    repository: kept?.repository ?? { ...EMPTY_REPOSITORY, context, on: model.place?.on ?? null },
    restored: kept !== undefined,
    known: kept?.known,
    pending: false,
    owed: false,
    watchLost: false,
    commitMode: undefined,
    epoch: model.epoch + 1,
    note: null,
    selected: null,
    message: "",
    nameRow: undefined,
    stashRow: undefined,
  };
  const keyboardInRow = model.nameRow?.focused === true || model.stashRow?.focused === true;
  const commands: ChangesCommand[] = [
    ...(first ? [] : [{ type: "closeRows" } as const]),
    ...(keyboardInRow ? [{ type: "focusFrame" } as const] : []),
    ...(model.message === "" ? [] : [{ type: "setMessage", text: "" } as const]),
  ];
  return [reset, commands];
}

/**
 * Reads the repository again from the place `place`: one more read of the same place is asked for while one runs, and nothing starts
 * while a command holds the list. Another place than the one held starts the model over first and is read at once: the answer of the
 * read it leaves behind is dropped. Nothing is read for a place with no folder.
 *
 * @param {ChangesModel} model - The model before.
 * @param {Place} place - Where the focus is now.
 * @returns {Step} The model with the read running, and the command that reads.
 */
export function refresh(model: ChangesModel, place: Place): Step {
  const seen: ChangesModel = { ...model, place };
  const context = placeKey(place);
  const same = context === model.repository.context;
  if (model.loading && same) return [{ ...seen, pending: true }, []];
  if (model.working !== undefined) return [seen, []];
  const [fresh, before] = same ? [seen, []] : resetContext(seen, context);
  if (!place.cwd) return [{ ...fresh, loading: false }, before];
  const [graphPages, commitPages] = pagesToRead(fresh);
  const known = heldFingerprint(fresh, context, graphPages, commitPages);
  const read: ChangesCommand = {
    type: "read",
    cwd: place.cwd,
    on: place.on,
    context,
    graphPages,
    commitPages,
    known,
    probe: fresh.repository.error === NO_REPOSITORY,
  };
  return [{ ...fresh, loading: true, full: false }, [...before, read]];
}

/**
 * What a tick or a change of the folder does: a read, or, while nobody sees the window, only the note that one is owed.
 *
 * @param {ChangesModel} model - The model before.
 * @param {Place} place - Where the focus is now.
 * @param {boolean} shown - Whether the window is on screen.
 * @returns {Step} The step of the read; the same model when a read was owed already.
 */
export function refreshAsked(model: ChangesModel, place: Place, shown: boolean): Step {
  if (shown) return refresh({ ...model, owed: false }, place);
  return model.owed ? stay(model) : [{ ...model, owed: true }, []];
}

/** The window came on screen or left it: the read owed since it left runs at once when it is back. */
export function shownRead(model: ChangesModel, place: Place, shown: boolean): Step {
  return shown && model.owed ? refreshAsked(model, place, shown) : stay(model);
}

/** The place the focus is at, read at a draw: another place than the one held starts a read, the same one only remembers it. */
export function placeRead(model: ChangesModel, place: Place): Step {
  if (placeKey(place) !== model.repository.context) return refresh(model, place);
  return [{ ...model, place }, []];
}

/** The step that reads the repository again, its history logs too, from the place last read. */
export function reload(model: ChangesModel): Step {
  const full = { ...model, full: true };
  return model.place === undefined ? [full, []] : refresh(full, model.place);
}

/** The step once a command ended without a reload: a place that moved meanwhile is read now, since nothing could be while it ran. */
export function afterEnded(model: ChangesModel): Step {
  const { place, repository } = model;
  if (place === undefined || placeKey(place) === repository.context) return stay(model);
  return refresh(model, place);
}

/** The repository the read found: nothing, or its lists, with the logs kept when the read reused them. */
function applied(
  model: ChangesModel,
  { loaded, on, current, graphPages, commitPages, context }: ReadAnswer,
): ChangesModel {
  if (loaded.kind === "stale") return model;
  const { repository } = model;
  if (loaded.kind === "none") {
    return {
      ...model,
      repository: {
        ...EMPTY_REPOSITORY,
        context: repository.context,
        on: repository.on,
        limited: repository.limited,
        error: NO_REPOSITORY,
      },
      kept: keeping(model.kept, context, undefined),
      restored: false,
      known: undefined,
      commitMode: undefined,
      epoch: model.epoch + 1,
    };
  }
  const next: Repository = {
    ...repository,
    root: loaded.root,
    gitInside: loaded.gitInside,
    on,
    staged: loaded.staged,
    changes: loaded.changes,
    conflicts: loaded.conflicts,
    conflicted: loaded.conflicted,
    limited: loaded.limited,
    branches: loaded.branches,
    worktrees: loaded.worktrees,
    stashes: loaded.stashes,
    graph: loaded.commits === undefined ? repository.graph : graphOf(loaded.commits, repository.graph.pages),
    branchCommits: loaded.branchCommits ?? repository.branchCommits,
    head: loaded.head,
    progress: loaded.progress,
    error: null,
  };
  const known = current ? { fingerprint: loaded.fingerprint, context, graphPages, commitPages } : model.known;
  return {
    ...model,
    repository: next,
    kept: keeping(model.kept, context, { repository: next, known }),
    restored: false,
    watchLost: false,
    known,
  };
}

/** The model once a read ended, whatever it came to: the next read runs when one was asked meanwhile. */
function readEnded(model: ChangesModel): Step {
  const ended: ChangesModel = { ...model, loading: false };
  if (!ended.pending || ended.place === undefined) return [{ ...ended, pending: false }, []];
  return refresh({ ...ended, pending: false }, ended.place);
}

/** A selection that is no longer listed goes, once a read changed what is. */
function dropGoneSelection(model: ChangesModel): ChangesModel {
  const { selected, commitMode } = model;
  if (commitMode !== undefined || selected === null) return model;
  return entriesOf(model, false).some((entry) => entry.key === selected) ? model : { ...model, selected: null };
}

/** What a finished read does: the repository it found is held, a selection that is gone goes, and a read asked meanwhile starts. The answer for a place the list left does nothing. */
export function loadedRead(model: ChangesModel, msg: ReadAnswer): Step {
  if (msg.context !== model.repository.context) return stay(model);
  return readEnded(dropGoneSelection(applied(model, msg)));
}

/** What a read that failed does: the reason shows, in place of what an earlier visit read, and a read asked meanwhile starts. The failure for a place the list left does nothing. */
export function readFailed(
  model: ChangesModel,
  command: Extract<ChangesCommand, { type: "read" }>,
  error: string,
): Step {
  const { repository, restored } = model;
  if (repository.context !== command.context) return stay(model);
  const shown = restored ? { ...EMPTY_REPOSITORY, context: repository.context, on: repository.on } : repository;
  return readEnded({ ...model, restored: false, repository: { ...shown, error } });
}
