// The upper column of the Changes list as a program: the model, the messages that change it and the commands it asks for. The column
// holds the changed files (or a commit's files), the note of a cut list, the note line and the commit box. Pure: no Herdr, no kit.
import type { FileToShow } from "#kernel/diff-pane.ts";
import type { CommitMode } from "#list/column-rows.ts";
import type { Action, CommitAll } from "#list/confirm.ts";
import type { MenuItem, MenuPick, MenuTarget } from "#list/menus.ts";
import type { FileChange } from "#list/status.ts";
import type { StageAllPlan } from "#list/target.ts";
import type { Colors } from "#list/view-kit.ts";

/**
 * What the list that hosts the column holds and the column shows: the repository read, the state of the work in it and the note.
 * The list owns the load, so the column is given this plain copy at each draw and never changes it.
 */
export type Snapshot = {
  /** Names the folder and machine the list shows; another name is another repository. */
  readonly context: string | undefined;
  readonly root: string | null;
  readonly on: string | null;
  readonly staged: readonly FileChange[];
  readonly changes: readonly FileChange[];
  readonly conflicts: readonly FileChange[];
  /** Whether any status entry is conflicted, including entries past the listed ones. */
  readonly conflicted: boolean;
  /** Whether the Changes list was cut off at its limit. */
  readonly limited: boolean;
  /** Whether a merge, cherry-pick or revert is unfinished in the repository. */
  readonly inProgress: boolean;
  readonly error: string | null;
  readonly loading: boolean;
  readonly busy: boolean;
  /** Whether no read or git command runs and the list still shows the folder it loaded. */
  readonly idle: boolean;
  /** The line under the files: why the last command did not run, or what it left to say. */
  readonly note: string | null;
  /** The commit whose files the column lists in place of the working-tree changes, until Back or another folder. */
  readonly commitMode: CommitMode | undefined;
  /** Counts the times the commit mode was opened or left, so the column knows its rows are another list. */
  readonly epoch: number;
};

/** The snapshot before the list has read anything. */
export const EMPTY_SNAPSHOT: Snapshot = {
  context: undefined,
  root: null,
  on: null,
  staged: [],
  changes: [],
  conflicts: [],
  conflicted: false,
  limited: false,
  inProgress: false,
  error: null,
  loading: false,
  busy: false,
  idle: false,
  note: null,
  commitMode: undefined,
  epoch: 0,
};

/** What the column holds and where it stands; a message that changes nothing gives back the same object. */
export type ChangesModel = {
  readonly snapshot: Snapshot;
  readonly colors: Colors;
  /** The shared value of the folded sections, as Herdr holds it. */
  readonly folded: unknown;
  /** Whether Commit with nothing staged stages all without asking. */
  readonly always: boolean;
  /** The shared value that holds the last confirmed request, and the seq of the last one taken or dropped; none until first read. */
  readonly confirmed: unknown;
  readonly handled: number | undefined;
  /** The same for the last picked menu item. */
  readonly picked: unknown;
  readonly pickHandled: number | undefined;
  /** The row shown in the diff pane, by its selection key. */
  readonly selected: string | null;
  /** The commit message as typed. */
  readonly message: string;
  /** Whether the commit box has the keyboard. */
  readonly typing: boolean;
  /** Whether a commit is running, for the button's label. */
  readonly committing: boolean;
  /** Whether a command this column asked of the list has not answered yet: nothing else starts meanwhile. */
  readonly working: boolean;
  /** The confirmed request or the pick the command in flight runs, so a command the list refuses puts it back to wait. */
  readonly taken: Taken | undefined;
};

/** Which shared value the command in flight takes its work from, and the seq it took. */
export type Taken = { readonly from: "request" | "pick"; readonly seq: number };

/** A change to the index the column asks of the list: stage or unstage paths, or stage everything. */
export type ChangeOp =
  | { readonly kind: "stage"; readonly paths: readonly string[]; readonly note?: string }
  | { readonly kind: "unstage"; readonly paths: readonly string[] }
  | { readonly kind: "stageAll" };

/** What the list's own handler runs for a confirmed action or a picked item the column does not handle. */
export type Legacy =
  | { readonly kind: "action"; readonly action: Exclude<Action, CommitAll> }
  | { readonly kind: "pick"; readonly pick: MenuPick };

/** What the column asks of Herdr and of the list that hosts it; each runs after the draw that shows the model that asked. */
export type ChangesCommand =
  | { readonly type: "openDiff"; readonly key: string; readonly file: FileToShow }
  | { readonly type: "change"; readonly op: ChangeOp }
  | { readonly type: "commit"; readonly message: string; readonly plan?: StageAllPlan }
  | { readonly type: "askCommitAll"; readonly root: string; readonly on: string | null; readonly message: string }
  | {
      readonly type: "openMenu";
      readonly root: string;
      readonly on: string | null;
      readonly target: MenuTarget;
      readonly items: readonly MenuItem[];
    }
  | { readonly type: "toggleFold"; readonly id: string }
  | { readonly type: "focusFrame" }
  | { readonly type: "closeCommit" }
  | { readonly type: "say"; readonly note: string }
  | { readonly type: "setMessage"; readonly text: string }
  | { readonly type: "rememberAlways" }
  | { readonly type: "runLegacy"; readonly run: Legacy };

/** What the column is told: what the list and Herdr hold, what a person did, and how its commands ended. */
export type ChangesMsg =
  | { readonly type: "snapshotRead"; readonly snapshot: Snapshot }
  | { readonly type: "colorsRead"; readonly colors: Colors }
  | { readonly type: "foldedRead"; readonly value: unknown }
  | { readonly type: "alwaysRead"; readonly value: boolean }
  | { readonly type: "confirmedRead"; readonly value: unknown }
  | { readonly type: "pickedRead"; readonly value: unknown }
  | { readonly type: "rowClicked"; readonly key: string }
  | { readonly type: "rowMenuAsked"; readonly key: string }
  | { readonly type: "commitRowClicked"; readonly key: string }
  | { readonly type: "keyPressed"; readonly key: string; readonly keystroke: string }
  | { readonly type: "fieldChanged"; readonly text: string }
  | { readonly type: "fieldFocused"; readonly focused: boolean }
  | { readonly type: "fieldSubmitted" }
  | { readonly type: "commitClicked" }
  | { readonly type: "diffOpened"; readonly key: string }
  | { readonly type: "foldWritten"; readonly value: unknown }
  | { readonly type: "opSettled" }
  | { readonly type: "commitSettled"; readonly cleared: boolean }
  | { readonly type: "commandRefused" }
  | { readonly type: "commandFailed"; readonly command: ChangesCommand; readonly error: string };

/**
 * The model before anything is read.
 *
 * @param {unknown} _props - What the host gave the view; the column takes none.
 * @returns {readonly [ChangesModel, readonly ChangesCommand[]]} The model and no command.
 */
export function init(_props: unknown): readonly [ChangesModel, readonly ChangesCommand[]] {
  return [
    {
      snapshot: EMPTY_SNAPSHOT,
      colors: {},
      folded: undefined,
      always: false,
      confirmed: undefined,
      handled: undefined,
      picked: undefined,
      pickHandled: undefined,
      selected: null,
      message: "",
      typing: false,
      committing: false,
      working: false,
      taken: undefined,
    },
    [],
  ];
}
