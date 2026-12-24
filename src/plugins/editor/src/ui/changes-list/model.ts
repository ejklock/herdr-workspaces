// The Changes list as a program: the model, the messages that change it and the commands it asks for. The program loads the
// repository itself and draws the frame and the two columns under it: the changed files (or a commit's files), the note of a cut list,
// the note line and the commit box above a draggable divider, and the Branches, Commits, Stashes, Worktrees and Graph sections below
// it. Pure: no Herdr, no kit.
import type { FileToShow } from "#kernel/diff-pane.ts";
import type { Branch } from "#list/branches.ts";
import type { CommitMode, SectionsData } from "#list/column-rows.ts";
import type { CommitRead } from "#list/commit-files.ts";
import type { Action, CommitAll } from "#list/confirm.ts";
import type { CommitItemId, MenuItem, MenuTarget } from "#list/menus.ts";
import type { BranchCommits, Loaded, Sync } from "#list/ops.ts";
import type { Progress } from "#list/progress.ts";
import type { Known } from "#list/refresh.ts";
import type { Stash } from "#list/stashes.ts";
import type { Worktree } from "#list/worktrees.ts";
import type { FileChange } from "#list/status.ts";
import type { StageAllPlan } from "#list/target.ts";
import type { Colors } from "#list/view-kit.ts";

/** The folder the focus gives and the machine it is on, as the list reads them; another place is another repository. */
export type Place = { readonly cwd: string | null | undefined; readonly on: string | null };

/** The name of a place: two places with the same name show the same repository. */
export const placeKey = (place: Place): string => JSON.stringify(place);

/** The repository a command works in, as the program held it when it gave the command the list. */
export type Claim = {
  readonly root: string;
  readonly on: string | null;
  /** Names the folder and machine; what the command's note is kept for, until the list shows another one. */
  readonly context: string | undefined;
};

/** What the last read stored of the repository the list shows; another place empties it. */
export type Repository = {
  /** Names the place the list shows; the lists below are of it. */
  readonly context: string | undefined;
  readonly root: string | null;
  /** Whether its git folder lies inside `root`, where the folder watch sees it on every system; a linked worktree's does not. */
  readonly gitInside: boolean;
  readonly on: string | null;
  readonly staged: readonly FileChange[];
  readonly changes: readonly FileChange[];
  readonly conflicts: readonly FileChange[];
  /** Whether any status entry is conflicted, including entries past the listed ones. */
  readonly conflicted: boolean;
  /** Whether the Changes list was cut off at its limit. */
  readonly limited: boolean;
  /** The merge, cherry-pick or revert git left unfinished in the repository. */
  readonly progress: Progress | undefined;
  /** What the branch line names: the current branch, or the commit a detached HEAD is at. */
  readonly head: string | undefined;
  readonly error: string | null;
  readonly branches: readonly Branch[];
  readonly stashes: readonly Stash[];
  readonly worktrees: readonly Worktree[];
  /** The current branch's commit lists, which the Commits section draws. */
  readonly branchCommits: BranchCommits;
  /** How many pages of the Commits section's history a read asks for. */
  readonly commitPages: number;
  /** The history graph, which the Graph section draws, with how many pages of it a read asks for. */
  readonly graph: SectionsData["graph"];
};

/** The repository before anything is read. */
export const EMPTY_REPOSITORY: Repository = {
  context: undefined,
  root: null,
  gitInside: false,
  on: null,
  staged: [],
  changes: [],
  conflicts: [],
  conflicted: false,
  limited: false,
  progress: undefined,
  head: undefined,
  error: null,
  branches: [],
  stashes: [],
  worktrees: [],
  branchCommits: { outgoing: [], incoming: [], history: [], more: false },
  commitPages: 1,
  graph: { commits: [], rows: [], width: 1, pages: 1 },
};

/** The most repositories kept for when their place is shown again. */
const KEPT_MOST = 8;

/** A repository as last read, with the refs its logs on screen are of. */
export type Kept = { readonly repository: Repository; readonly known: Known | undefined };

/** The repositories read last, by the name of their place, the one read longest ago first. */
export type KeptRepositories = ReadonlyMap<string, Kept>;

/**
 * The kept repositories with one more, or without it; past `KEPT_MOST` the one read longest ago goes.
 *
 * @param {KeptRepositories} kept - The ones kept before.
 * @param {string} context - The name of the place.
 * @param {Kept | undefined} read - What was read there; undefined when it holds no repository.
 * @returns {KeptRepositories} The ones to keep.
 */
export function keeping(kept: KeptRepositories, context: string, read: Kept | undefined): KeptRepositories {
  const next = new Map(kept);
  next.delete(context);
  if (read !== undefined) next.set(context, read);
  for (const oldest of next.keys()) {
    if (next.size <= KEPT_MOST) break;
    next.delete(oldest);
  }
  return next;
}

/** What the list holds and where it stands; a message that changes nothing gives back the same object. */
export type ChangesModel = {
  readonly repository: Repository;
  /** What was read of the places shown before, drawn at once when one is shown again, while it is read anew. */
  readonly kept: KeptRepositories;
  /** Whether what is on screen is of an earlier visit to the place: a read that fails then leaves none of it. */
  readonly restored: boolean;
  /** Where the focus is, as last read; none before the first read. */
  readonly place: Place | undefined;
  /** Whether a read of the repository runs. */
  readonly loading: boolean;
  /** Whether a read was asked while one ran, so one more runs when it ends. */
  readonly pending: boolean;
  /** Whether a read was asked while the window was not on screen, so one runs when it is back. */
  readonly owed: boolean;
  /** Whether the next read must read the history logs whatever the refs say: set by every own change, cleared when a read starts. */
  readonly full: boolean;
  /** The refs fingerprint of the last applied read, with the place and pages it was read at; its logs are the ones on screen. */
  readonly known: Known | undefined;
  /** Whether the folder watch ended with a failure; the next read that finds the repository starts it again. */
  readonly watchLost: boolean;
  /** The line under the files: why the last command did not run, or what it left to say. */
  readonly note: string | null;
  /** The commit whose files the upper column lists in place of the working-tree changes, until Back or another folder. */
  readonly commitMode: CommitMode | undefined;
  /** Counts the times the commit mode was opened or left, so only the latest read of a commit's files is taken. */
  readonly epoch: number;
  /** The height in pixels of the frame that holds the two columns, as the frame measured it; 0 until measured. */
  readonly height: number;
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
  /** The shared value that holds the height of the lower column, as Herdr holds it. */
  readonly split: unknown;
  /** The row shown in the diff pane, by its selection key. */
  readonly selected: string | null;
  /** The commit message as typed. */
  readonly message: string;
  /** Whether the commit box has the keyboard. */
  readonly typing: boolean;
  /** Whether a commit is running, for the button's label. */
  readonly committing: boolean;
  /** The command that holds the list until it answers: nothing else that works in the repository starts meanwhile. */
  readonly working: ChangesCommand | undefined;
  /** The branch name row above the sections while it is open. */
  readonly nameRow: NameRow | undefined;
  /** The stash message row above the sections while it is open. */
  readonly stashRow: StashRow | undefined;
};

/** A change to the index the list asks for: stage or unstage paths, or stage everything. */
export type ChangeOp =
  | { readonly kind: "stage"; readonly paths: readonly string[]; readonly note?: string }
  | { readonly kind: "unstage"; readonly paths: readonly string[] }
  | { readonly kind: "stageAll" };

/** The actions a dialog or a menu item confirms and the list runs: a branch delete, a worktree remove, a stash drop, apply or pop, a reset, a publish. */
export type GitAction = Exclude<Action, CommitAll>;

/** The commit menu's items that apply a commit to HEAD. */
export type ApplyItem = Extract<CommitItemId, "cherry-pick" | "revert">;

/** The two input rows above the sections: a branch name and a stash message. */
export type RowId = "name" | "stash";

/** The branch name row: the commit the branch starts at (none for HEAD), the branch it renames (none for a new one), the text typed, whether it has the keyboard and whether an Enter waits for the list to be idle. */
export type NameRow = {
  readonly start: string | undefined;
  readonly from: string | undefined;
  readonly text: string;
  readonly focused: boolean;
  readonly queued: boolean;
};

/** The stash message row: the text typed, whether it has the keyboard and whether an Enter waits for the list to be idle. */
export type StashRow = { readonly text: string; readonly focused: boolean; readonly queued: boolean };

/** What the program asks of Herdr and of the machine; each runs after the draw that shows the model that asked. */
export type ChangesCommand =
  | {
      readonly type: "read";
      readonly cwd: string;
      readonly on: string | null;
      readonly context: string;
      readonly graphPages: number;
      readonly commitPages: number;
      /** The fingerprint whose logs are on screen when this read can reuse them. */
      readonly known: string | undefined;
      /** Whether the folder was in no repository at the last read, so git is asked that alone before the rest. */
      readonly probe: boolean;
    }
  | {
      readonly type: "openCommit";
      readonly at: Claim;
      readonly epoch: number;
      readonly sha: string;
      readonly subject: string;
    }
  | { readonly type: "openDiff"; readonly key: string; readonly file: FileToShow }
  | {
      readonly type: "switchBranch";
      readonly branch: Branch;
      readonly branches: readonly Branch[];
      readonly at: Claim;
    }
  | { readonly type: "mergeBranch"; readonly name: string; readonly at: Claim }
  | { readonly type: "restoreStash"; readonly kind: "apply" | "pop"; readonly stash: Stash; readonly at: Claim }
  | { readonly type: "askDropStash"; readonly stash: Stash; readonly at: Claim }
  | { readonly type: "askDeleteBranch"; readonly root: string; readonly on: string | null; readonly name: string }
  | {
      readonly type: "askRemoveWorktree";
      readonly root: string;
      readonly on: string | null;
      readonly path: string;
      readonly branch?: string;
    }
  | {
      readonly type: "runAction";
      readonly action: GitAction;
      readonly current: string | undefined;
      readonly at: Claim;
    }
  | { readonly type: "checkoutCommit"; readonly sha: string; readonly at: Claim }
  | { readonly type: "applyCommit"; readonly kind: ApplyItem; readonly sha: string; readonly at: Claim }
  | { readonly type: "branchHere"; readonly sha: string; readonly at: Claim }
  | { readonly type: "stash"; readonly message: string; readonly at: Claim }
  | {
      readonly type: "createBranch";
      readonly name: string;
      readonly steps: readonly (readonly string[])[];
      readonly start: string | undefined;
      readonly at: Claim;
    }
  | { readonly type: "renameBranch"; readonly from: string; readonly name: string; readonly at: Claim }
  | { readonly type: "sync"; readonly kind: Sync; readonly branch: Branch; readonly at: Claim }
  | { readonly type: "openWorktree"; readonly path: string; readonly on: string | null }
  | { readonly type: "addWorktree" }
  | { readonly type: "copyText"; readonly text: string }
  | { readonly type: "keepSplit"; readonly lower: number }
  | { readonly type: "change"; readonly op: ChangeOp; readonly at: Claim }
  | { readonly type: "commit"; readonly message: string; readonly plan?: StageAllPlan; readonly at: Claim }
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
  | { readonly type: "setMessage"; readonly text: string }
  | { readonly type: "rememberAlways" }
  /** Opens a folded section again, so the row above its list has the list in sight. */
  | { readonly type: "unfold"; readonly id: string }
  /** Gives the keyboard to an input row once it is drawn. */
  | { readonly type: "focusRow"; readonly row: RowId }
  /** Puts a text in an input row's field. */
  | { readonly type: "setRowText"; readonly row: RowId; readonly text: string }
  /** Empties both input rows' fields, for another place. */
  | { readonly type: "closeRows" };

/** What the program is told: what Herdr holds, what a person did, and how its commands ended. */
export type ChangesMsg =
  | { readonly type: "placeRead"; readonly place: Place }
  | { readonly type: "refreshAsked"; readonly place: Place; readonly shown: boolean }
  | { readonly type: "shownRead"; readonly place: Place; readonly shown: boolean }
  | {
      readonly type: "loaded";
      readonly context: string;
      readonly on: string | null;
      readonly loaded: Loaded;
      /** The pages of the graph and of the commit list the read asked for. */
      readonly graphPages: number;
      readonly commitPages: number;
      /** Whether the place was still the one read when the read ended. */
      readonly current: boolean;
    }
  | { readonly type: "watchFailed" }
  | {
      readonly type: "commitFilesRead";
      readonly epoch: number;
      readonly sha: string;
      readonly subject: string;
      readonly result: CommitRead;
    }
  | { readonly type: "heightMeasured"; readonly height: number }
  | { readonly type: "syncClicked"; readonly kind: Sync }
  | { readonly type: "noted"; readonly note: string | null }
  | { readonly type: "rowChanged"; readonly row: RowId; readonly text: string }
  | { readonly type: "rowFocused"; readonly row: RowId; readonly focused: boolean }
  | { readonly type: "rowSubmitted"; readonly row: RowId }
  | {
      readonly type: "branchHereRead";
      /** The place the check ran for: the row opens, or the reason shows, only while the list still shows it. */
      readonly context: string | undefined;
      readonly sha: string;
      /** Why the branch cannot start at the commit; none when it can. */
      readonly reason: string | undefined;
    }
  | { readonly type: "colorsRead"; readonly colors: Colors }
  | { readonly type: "foldedRead"; readonly value: unknown }
  | { readonly type: "alwaysRead"; readonly value: boolean }
  | { readonly type: "confirmedRead"; readonly value: unknown }
  | { readonly type: "pickedRead"; readonly value: unknown }
  | { readonly type: "splitRead"; readonly value: unknown }
  | { readonly type: "splitResized"; readonly lower: number }
  | { readonly type: "rowClicked"; readonly key: string }
  | { readonly type: "rowMenuAsked"; readonly key: string }
  | { readonly type: "sectionClicked"; readonly key: string }
  | { readonly type: "sectionMenuAsked"; readonly key: string }
  | { readonly type: "commitRowClicked"; readonly key: string }
  | { readonly type: "keyPressed"; readonly key: string; readonly keystroke: string }
  | { readonly type: "fieldChanged"; readonly text: string }
  | { readonly type: "fieldFocused"; readonly focused: boolean }
  | { readonly type: "fieldSubmitted" }
  | { readonly type: "commitClicked" }
  | { readonly type: "diffOpened"; readonly key: string; readonly note?: string | null }
  | { readonly type: "foldWritten"; readonly value: unknown; readonly id?: string }
  | {
      readonly type: "opSettled";
      /** The place the command ran for: its note is kept only while the list still shows it. */
      readonly context?: string | undefined;
      readonly note?: string | undefined;
      /** Whether the command changed the repository, so the list reads it again, its history logs too. */
      readonly reload?: boolean;
      /** The input row the command ended, which closes while the list still shows the place the command ran for. */
      readonly closeRow?: RowId;
    }
  | {
      readonly type: "commitSettled";
      readonly cleared: boolean;
      readonly context?: string | undefined;
      readonly note?: string | undefined;
    }
  | { readonly type: "commandFailed"; readonly command: ChangesCommand; readonly error: string };

/**
 * The model before anything is read.
 *
 * @param {unknown} _props - What the host gave the view; the list takes none.
 * @returns {readonly [ChangesModel, readonly ChangesCommand[]]} The model and no command: the first read starts with the first place the list reads.
 */
export function init(_props: unknown): readonly [ChangesModel, readonly ChangesCommand[]] {
  return [
    {
      repository: EMPTY_REPOSITORY,
      kept: new Map(),
      restored: false,
      place: undefined,
      loading: false,
      pending: false,
      owed: false,
      full: false,
      known: undefined,
      watchLost: false,
      note: null,
      commitMode: undefined,
      epoch: 0,
      height: 0,
      colors: {},
      folded: undefined,
      always: false,
      confirmed: undefined,
      handled: undefined,
      picked: undefined,
      pickHandled: undefined,
      split: undefined,
      selected: null,
      message: "",
      typing: false,
      committing: false,
      working: undefined,
      nameRow: undefined,
      stashRow: undefined,
    },
    [],
  ];
}
