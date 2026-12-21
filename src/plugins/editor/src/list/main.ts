// The focused pane's repository: the current branch, the changed files with a commit box above a draggable divider (its lower panel, whose height is remembered, scrolls the Branches, Commits, Stashes, Worktrees and Graph sections); a click on a file shows it in the diff pane, a click on a branch switches to it, a click on a commit (in Commits or Graph) turns the changed files list into that commit's files, each opening the diff pane with that file's change in the commit and a Back row returning to the working-tree changes, the branch row's buttons fetch, pull and push, a folding Commits section, open at first and read only while open, lists the current branch's commits (Outgoing and Incoming subgroups when it has an upstream, then its history 50 at a time with "Load more"), a folding Stashes section lists the stashes (its header's right-click menu stashes every pending change), a folding Worktrees section lists the repository's worktrees (a click shows or opens a space in one, its header's right-click menu opens Herdr's worktree dialog), and a Graph section, folded at first and read only while open, draws the history with its lanes, ref labels and author, 200 commits at a time ("Load more"). A right-click on a branch, stash, worktree or commit opens a popup menu of that row's actions (switch, apply, pop, open, show changes, reset and the like, each with a copy of its name, path or SHA; the ones that lose work ask first), and a right-click on a Changes or Staged Changes file row or on the Changes or Staged Changes header opens its stage or unstage menu. With `props().role` of "confirm" the same mod is that confirmation dialog, and with "menu" that popup menu (both live in dialogs.ts; the `Colors` type alias in view-kit.ts, with the theme's colors made hex by the look's `themeHexColors`); the upper column (the file sections Merge Changes, Staged Changes and Changes as rows of one virtual list, the open commit's files, the notes and the commit box) is the program in ui/changes-list/, which this view hosts and gives a plain copy of what it loaded (the view keeps the load, the busy mark and the note, and lends the program a seam to claim the busy mark), and the Branches, Commits, Stashes, Worktrees and Graph sections are rows of a second one (column-rows.ts builds the rows, the modules in sections/ draw one row from its data alone), and the view's one click and one right-click handler for each list decide from the row's key; a click on a header folds it, and the Branches, Stashes and Worktrees headers open their "New branch…", "Stash changes…" and "New worktree…" on a right-click; the branch name and stash message input rows draw above the second list while open.
import { View, div, list } from "gpui-kit";
import type { Context, AsyncContext, Task } from "gpui-kit";
import { v_flex, h_flex, v_resizable, resizable_panel, InputState, Input, Scrollbar } from "gpui-base";
import type { FocusHandle } from "gpui";
import type { Delegate, ProgramCopy } from "@herdr-ade/view-program";
import { runHost, hostExec } from "#adapters/host.ts";
import type { Seam, Snapshot } from "#ui/changes-list/index.ts";
import { distinctFiles, panelLocation, totals } from "./target.ts";
import {
  FOLDED_KEY,
  createPlan,
  isFolded,
  rowCounts,
  shortSha,
  toggleFolded,
  type ApplyKind,
  type Branch,
} from "./branches.ts";
import { deleteProps, removeWorktreeProps, type Action, type CommitAll } from "./confirm.ts";
import { coalesce, readsLogs, type Known } from "./refresh.ts";
import { progressChip, type Progress } from "./progress.ts";
import {
  FAILED,
  applyCommit,
  type BranchCommits,
  branchAtBlock,
  checkoutCommit,
  createBranch,
  createBranchAt,
  dropDialog,
  loadChanges,
  mergeBranch,
  renameBranch,
  noteOf,
  restoreFailure,
  restoreIndexed,
  runRequest,
  stashChanges,
  switchBranch,
  syncBranch,
  type Loaded,
  type Sync,
} from "./ops.ts";
import type { Stash } from "./stashes.ts";
import { removable, worktreeAction, type Worktree } from "./worktrees.ts";
import { graphFolded, layoutGraph, toggleGraph, type Commit, type ResetMode, type Row } from "./graph.ts";
import {
  menuProps,
  findBranch,
  menuHeight,
  type HeaderId,
  type BranchItemId,
  type CommitItemId,
  type StashItemId,
  type WorktreeItemId,
  type MenuItem,
  type MenuPick,
  type MenuTarget,
} from "./menus.ts";
import { SPLIT_KEY, lowerPanelSize } from "./split.ts";
import type { FileChange } from "./status.ts";
import { themeHexColors } from "@herdr-ade/look";
import type { Colors } from "./view-kit.ts";
import { Confirm, Menu } from "./dialogs.ts";
import { countsChip, figure, headerRow, icon as drawIcon } from "./sections/kit.ts";
import { branchRow } from "./sections/branches.ts";
import {
  sectionClickOf,
  sectionMenuOf,
  sectionsColumnRows,
  type CommitMode,
  type SectionClick,
  type SectionRow,
} from "./column-rows.ts";
import { readCommitFiles } from "./commit-files.ts";
import { commitRow, commitsMoreRow, notShownRow } from "./sections/commits.ts";
import { stashRow } from "./sections/stashes.ts";
import { worktreeRow } from "./sections/worktrees.ts";
import { graphMoreRow, graphRow } from "./sections/graph.ts";

/** The shared key that remembers "Always": once true, Commit with nothing staged stages all without asking. */
export const SMART_COMMIT_KEY = "editor-changes.smart-commit";

type Location = { cwd: string | null | undefined; on: string | null };

/** The folder watch that waits for a change, and the task that waits on it, so closing the view can end both. */
type Watching = { task?: Task | undefined; watch?: { cancel: () => void } | undefined };

let lastTerminal: { space: string; at: Location } | undefined;

/** How long after the last watch batch the refresh waits, so a burst of file events costs one read. */
const WATCH_WINDOW = 200;

const location = (): Location => {
  const space = runHost({ verb: "spaces" }).find((s) => s.active),
    f = runHost({ verb: "focused" });
  const pane = f?.pane ? runHost({ verb: "panes" }).find((p) => p.pane === f.pane) : undefined;
  const on =
    f?.pane === null
      ? f.terminal?.includes("/")
        ? (f.terminal.split("/")[0] ?? null)
        : null
      : (space?.machine ?? null);
  const read = { cwd: pane?.cwd || f?.cwd || space?.folder, on };
  const { at, last } = panelLocation(f, read, lastTerminal);
  lastTerminal = last;
  return at;
};
const key = (): string => JSON.stringify(location());

/** What the three branch row buttons show: the name of each one's Lucide icon in this mod's folder, its tooltip and its text while it runs. */
const SYNC_BUTTONS: readonly { kind: Sync; icon: string; label: string; busy: string }[] = [
  { kind: "fetch", icon: "refresh-cw", label: "Fetch", busy: "Fetching…" },
  { kind: "pull", icon: "arrow-down-to-line", label: "Pull", busy: "Pulling…" },
  { kind: "push", icon: "arrow-up-from-line", label: "Push", busy: "Pushing…" },
];

/** Creates the branch at `start` when one is given (returning the reason it did not run), else from HEAD by the plan's steps. */
const makeBranch = async (
  root: string,
  on: string | null,
  name: string,
  steps: string[][],
  start: string | undefined,
): Promise<string | undefined> => {
  if (start !== undefined) return createBranchAt(hostExec, root, on, name, start);
  await createBranch(hostExec, root, on, steps);
  return undefined;
};

const header = (files: readonly FileChange[], t: Colors) => {
  const { add, del } = totals(files);
  return h_flex()
    .h(42)
    .flex_none()
    .px(14)
    .gap(8)
    .items_center()
    .border_b(1)
    .border_color(t["border"]!)
    .child(div().font_semibold().child("Changes"))
    .child(
      div()
        .px(5)
        .py(1)
        .rounded(4)
        .border_1()
        .border_color(t["border"]!)
        .text_size(10)
        .text_color(t["muted"]!)
        .child(`${distinctFiles([files])} files`),
    )
    .child(div().flex_1())
    .child(figure(`+${add}`, t["ansi2"]!))
    .child(figure(`−${del}`, t["ansi1"]!));
};

/** How the note opens when git refuses a cherry-pick or a revert for a reason other than a conflict. */
const APPLY_REFUSAL: Record<ApplyKind, string> = { "cherry-pick": "Cannot cherry-pick", revert: "Cannot revert" };

class Changes implements Delegate {
  private staged: FileChange[] = [];
  private changes: FileChange[] = [];
  private conflicts: FileChange[] = [];
  /** Whether any status entry is conflicted, including entries past the listed ones. */
  private conflicted = false;
  private handle!: FocusHandle;
  private panel!: Panel;
  private mounted!: ProgramCopy;
  private viewHeight = 0;
  private context: string | undefined;
  private root: string | null = null;
  private on: string | null = null;
  private watched: string | null | undefined;
  private loading = false;
  private busy = false;
  private syncing: Sync | undefined;
  private limited = false;
  private error: string | null = null;
  private note: string | null = null;
  private branches: Branch[] = [];
  private worktrees: Worktree[] = [];
  private head: string | undefined;
  /** The merge, cherry-pick or revert git left unfinished in the repository. */
  private progress: Progress | undefined;
  private naming = false;
  /** The full sha the open name row creates its branch at; none for the row "New branch…" opens, which branches from HEAD. */
  private startAt: string | undefined;
  /** The local branch the open name row renames; none for a row that creates one. */
  private renaming: string | undefined;
  private nameFocused = false;
  private nameInput!: InputState;
  private stashes: Stash[] = [];
  private commits: Commit[] = [];
  private rows: Row[] = [];
  private graphPages = 1;
  private branchCommits: BranchCommits = { outgoing: [], incoming: [], history: [], more: false };
  private commitPages = 1;
  /** The commit whose changed files the upper list shows in place of the working-tree changes, until Back or another folder. */
  private commitMode: CommitMode | undefined;
  /** Counts the commit file reads started, so only the latest one is taken into the panel. */
  private commitRead = 0;
  /** Whether a refresh was asked while a read was running, so one more runs when it finishes. */
  private pending = false;
  /** The refs fingerprint of the last applied read with the folder and pages it was read at; its logs are the ones on screen. */
  private applied: Known | undefined;
  /** Whether the next read must read the history logs whatever the refs say: set by every own mutation, cleared when a read starts. */
  private full = false;
  private graphWidth = 1;
  private stashing = false;
  private stashFocused = false;
  private stashInput!: InputState;
  /** The ten-second tick and the folder watch, so closing the view can stop them. */
  private tick: Task | undefined;
  private watching: Watching | undefined;

  private readonly makePanel: PanelMaker;

  constructor(makePanel: PanelMaker) {
    this.makePanel = makePanel;
  }

  init(_props: unknown, cx: AsyncContext): void {
    this.handle = cx.focus_handle();
    this.panel = this.makePanel(this.seam(cx));
    this.mounted = this.panel.start(cx);
    this.nameInput = InputState.new({ placeholder: "New branch name" });
    this.nameInput.on("submit", (_e, cx) => this.create(cx));
    this.nameInput.on("focus", () => {
      this.nameFocused = true;
    });
    this.nameInput.on("blur", (_e, cx) => {
      this.nameFocused = false;
      if (!this.nameInput.value().trim()) this.closeNaming(cx);
    });
    this.stashInput = InputState.new({ placeholder: "Stash message (optional)" });
    this.stashInput.on("submit", (_e, cx) => this.stashChanges(cx));
    this.stashInput.on("focus", () => {
      this.stashFocused = true;
    });
    this.stashInput.on("blur", (_e, cx) => {
      this.stashFocused = false;
      if (!this.stashInput.value().trim()) this.closeStashing(cx);
    });
    this.refresh(cx);
    this.tick = cx.timer.every(10000, (cx) => this.refresh(cx));
  }

  /** Stops the column, the ten-second tick and the folder watch with the view. */
  close(): void {
    this.mounted.close();
    this.tick?.cancel();
    this.tick = undefined;
    this.watched = null;
    this.stopWatching();
  }

  /** What the column is lent of this view: a plain copy of what it holds, the busy mark that keeps a read from running over a git command, the note and the keyboard. */
  private seam(cx: AsyncContext): Seam {
    return {
      readSnapshot: () => this.snapshot(),
      claim: () => {
        if (this.root === null || !this.idle()) return undefined;
        this.busy = true;
        this.note = null;
        return { root: this.root, on: this.on, context: this.context };
      },
      release: (reload) => {
        this.busy = false;
        if (reload) this.reload(cx);
        cx.notify();
      },
      say: (note) => {
        this.note = note;
        cx.notify();
      },
      still: (context) => key() === context,
      focusFrame: () => this.handle.focus(),
      closeCommit: () => this.closeCommit(cx),
      runLegacy: (run) => {
        const { root, on } = run.kind === "action" ? run.action : run.pick;
        if (!this.idle() || root !== this.root || on !== this.on) return false;
        if (run.kind === "action") this.runAction(run.action, cx);
        else this.runPick(run.pick, cx);
        return true;
      },
    };
  }

  /** The state the column shows, as plain data: the lists and flags it draws and decides from. */
  private snapshot(): Snapshot {
    return {
      context: this.context,
      root: this.root,
      on: this.on,
      staged: this.staged,
      changes: this.changes,
      conflicts: this.conflicts,
      conflicted: this.conflicted,
      limited: this.limited,
      inProgress: this.progress !== undefined,
      error: this.error,
      loading: this.loading,
      busy: this.busy,
      idle: this.idle(),
      note: this.note,
      commitMode: this.commitMode,
      epoch: this.commitRead,
    };
  }

  private watch(root: string, cx: AsyncContext): void {
    if (this.on || this.watched === root) return;
    this.watched = root;
    this.stopWatching();
    const watching: Watching = {};
    this.watching = watching;
    watching.task = cx.spawn(async (cx) => {
      const poke = coalesce<AsyncContext>(
        (ms, fire) => {
          cx.timer.after(ms, fire);
        },
        (timerCx) => {
          if (this.watched === root) this.refresh(timerCx);
        },
        WATCH_WINDOW,
      );
      try {
        while (this.watched === root) {
          watching.watch = runHost({ verb: "watchFolder", path: root });
          await watching.watch;
          if (this.watched === root) poke();
        }
      } catch {
        this.watched = null;
      }
    });
  }

  /** Cancels the folder watch that waits, and the task that waits on it. */
  private stopWatching(): void {
    this.watching?.watch?.cancel();
    this.watching?.task?.cancel();
    this.watching = undefined;
  }

  private resetContext(context: string): void {
    this.context = context;
    this.applied = undefined;
    this.root = null;
    this.clearFiles();
    this.branches = [];
    this.worktrees = [];
    this.stashes = [];
    this.setGraph([], 1);
    this.clearBranchCommits();
    this.head = undefined;
    this.progress = undefined;
    this.leaveNaming();
    this.leaveStashing();
    this.leaveCommit();
    this.error = null;
    this.note = null;
    this.watched = null;
    this.limited = false;
  }

  /** Keeps the commits read so far and the rows laid out from them; the lanes are computed over the whole list, so the earlier pages' rows stay. */
  private setGraph(commits: Commit[], pages: number): void {
    this.commits = commits;
    this.graphPages = pages;
    this.rows = layoutGraph(commits);
    this.graphWidth = Math.max(1, ...this.rows.map((r) => r.width));
  }

  /** The pages of the Graph and of the Commits section a refresh reads; a folded section reads none. */
  private pagesToRead(): [graph: number, commits: number] {
    return [
      graphFolded(runHost({ verb: "shared", key: FOLDED_KEY })) ? 0 : this.graphPages,
      this.isFolded("commits") ? 0 : this.commitPages,
    ];
  }

  /** Forgets the Commits section's lists and pages, as for another repository. */
  private clearBranchCommits(): void {
    this.branchCommits = { outgoing: [], incoming: [], history: [], more: false };
    this.commitPages = 1;
  }

  /** Takes a finished read into the panel: nothing for a stale read, the error for a folder outside a repository, else the files. */
  private apply(loaded: Loaded, on: string | null, cx: AsyncContext): void {
    if (loaded.kind === "stale") return;
    if (loaded.kind === "none") {
      this.root = null;
      this.clearFiles();
      this.branches = [];
      this.worktrees = [];
      this.stashes = [];
      this.setGraph([], 1);
      this.clearBranchCommits();
      this.head = undefined;
      this.progress = undefined;
      this.leaveCommit();
      this.error = "Not a git repository";
      return;
    }
    this.root = loaded.root;
    this.on = on;
    this.staged = loaded.staged;
    this.changes = loaded.changes;
    this.conflicts = loaded.conflicts;
    this.conflicted = loaded.conflicted;
    this.limited = loaded.limited;
    this.branches = loaded.branches;
    this.worktrees = loaded.worktrees;
    this.stashes = loaded.stashes;
    if (loaded.commits !== undefined) this.setGraph(loaded.commits, this.graphPages);
    if (loaded.branchCommits !== undefined) this.branchCommits = loaded.branchCommits;
    this.head = loaded.head;
    this.progress = loaded.progress;
    this.error = null;
    this.watch(loaded.root, cx);
  }

  private clearFiles(): void {
    this.staged = [];
    this.changes = [];
    this.conflicts = [];
    this.conflicted = false;
  }

  /** Every listed file of the three groups, a file changed on both sides twice. */
  private everyChange(): FileChange[] {
    return [...this.conflicts, ...this.staged, ...this.changes];
  }

  /** Refreshes after an own change: the history logs are read again whatever the refs say. */
  private reload(cx: AsyncContext): void {
    this.full = true;
    this.refresh(cx);
  }

  private refresh(cx: AsyncContext): void {
    if (this.loading) this.pending = true;
    if (this.loading || this.busy) return;
    const { cwd, on } = location(),
      context = key();
    if (context !== this.context) this.resetContext(context);
    if (!cwd) return;
    this.loading = true;
    const [graphPages, commitPages] = this.pagesToRead();
    const known = this.heldFingerprint(context, graphPages, commitPages);
    cx.spawn(async (cx) => {
      try {
        await this.read(cwd, on, context, graphPages, commitPages, known, cx);
      } catch (e) {
        if (key() === context) this.error = String(e);
      } finally {
        this.loading = false;
        cx.notify();
        if (this.pending) {
          this.pending = false;
          this.refresh(cx);
        }
      }
    });
  }

  /** The fingerprint whose logs are on screen when a read at these pages can reuse them, else none; consumes the request for a full read. */
  private heldFingerprint(context: string, graphPages: number, commitPages: number): string | undefined {
    const full = this.full,
      held = this.applied;
    this.full = false;
    if (full || held === undefined) return undefined;
    return readsLogs(held, { fingerprint: held.fingerprint, context, graphPages, commitPages })
      ? undefined
      : held.fingerprint;
  }

  /** Reads the repository, takes the result into the panel and remembers the refs it read, forgetting them for a folder outside a repository. */
  private async read(
    cwd: string,
    on: string | null,
    context: string,
    graphPages: number,
    commitPages: number,
    known: string | undefined,
    cx: AsyncContext,
  ): Promise<void> {
    const loaded = await loadChanges(hostExec, cwd, on, () => key() === context, graphPages, commitPages, known);
    this.apply(loaded, on, cx);
    if (loaded.kind === "ok" && key() === context)
      this.applied = { fingerprint: loaded.fingerprint, context, graphPages, commitPages };
    else if (loaded.kind === "none") this.applied = undefined;
  }

  /** Whether no read or git command is running and the panel still shows the folder it loaded. */
  private idle(): boolean {
    return !this.busy && !this.loading && this.context === key();
  }

  /** Switches to the branch unless a tracked file has changes, which `git switch` would carry or refuse; the reason shows in the note. */
  private pick(branch: Branch, cx: Context): void {
    if (this.root === null || !this.idle()) return;
    const root = this.root,
      on = this.on,
      context = this.context,
      branches = this.branches;
    this.busy = true;
    this.note = null;
    cx.spawn(async (cx) => {
      try {
        const blocked = await switchBranch(hostExec, root, on, branch, branches);
        if (blocked !== undefined && key() === context) this.note = blocked;
      } catch (e) {
        if (key() === context) this.note = `Switch failed: ${String(e)}`;
      } finally {
        this.busy = false;
        this.reload(cx);
        cx.notify();
      }
    });
    cx.notify();
  }

  /** Asks before deleting a local branch that is not the current one. */
  private askDelete(branch: Branch): void {
    if (this.root === null || !this.idle() || branch.remote !== undefined || branch.current) return;
    runHost({
      verb: "openOverlay",
      spec: {
        mod: "editor-changes",
        kind: "dialog",
        modal: true,
        width: 420,
        height: 170,
        props: deleteProps({ root: this.root, on: this.on, name: branch.name }),
      },
    });
  }

  /** Opens the popup menu of a row at the pointer; it runs nothing itself, its pick comes back through the shared key. */
  private openMenu(target: MenuTarget, items: MenuItem[]): void {
    if (this.root === null || !this.idle()) return;
    runHost({
      verb: "openOverlay",
      spec: {
        mod: "editor-changes",
        kind: "popup",
        width: 220,
        height: menuHeight(items.length),
        props: menuProps({ root: this.root, on: this.on, target, items }),
      },
    });
  }

  /** Shows the space that has the worktree's folder, else opens one there. */
  private openWorktree(w: Worktree, cx: Context): void {
    this.note = null;
    const action = worktreeAction(runHost({ verb: "spaces" }), w.path, this.on);
    try {
      if (action.kind === "select") runHost({ verb: "run", name: "space.select", args: { id: action.id } });
      else
        runHost({
          verb: "run",
          name: "space.new",
          args: {
            folder: action.folder,
            ...(action.machine === undefined ? {} : { machine: action.machine }),
          },
        });
    } catch (e) {
      this.note = `Cannot open the worktree: ${String(e)}`;
    }
    cx.notify();
  }

  /** Opens Herdr's own dialog that creates a worktree for the focused space. */
  private addWorktree(cx: Context): void {
    const space = runHost({ verb: "focused" })?.space;
    if (space === undefined) {
      this.note = "Select a space first";
      cx.notify();
      return;
    }
    this.note = null;
    try {
      runHost({
        verb: "openOverlay",
        spec: { mod: "worktree", kind: "dialog", width: 440, height: 260, props: { space, action: "new" } },
      });
    } catch (e) {
      this.note = `Cannot open the worktree dialog: ${String(e)}`;
    }
    cx.notify();
  }

  /** Asks before removing a linked worktree that is not the one shown and not locked. */
  private askRemove(w: Worktree): void {
    if (this.root === null || !this.idle() || !removable(w)) return;
    runHost({
      verb: "openOverlay",
      spec: {
        mod: "editor-changes",
        kind: "dialog",
        modal: true,
        width: 420,
        height: 170,
        props: removeWorktreeProps({
          root: this.root,
          on: this.on,
          path: w.path,
          ...(w.branch === undefined ? {} : { branch: w.branch }),
        }),
      },
    });
  }

  /** Applies a stash by its sha, or pops it by its position after checking the position still names that sha; when git refuses to restore the staged state, a dialog asks before retrying without it. The stash list refreshes after. */
  private restore(kind: "apply" | "pop", stash: Stash, cx: Context): void {
    if (this.root === null || !this.idle()) return;
    const root = this.root,
      on = this.on,
      context = this.context;
    this.busy = true;
    this.note = null;
    cx.spawn(async (cx) => {
      try {
        await restoreIndexed(hostExec, root, on, kind, stash);
      } catch (e) {
        if (key() === context) {
          const failure = restoreFailure(kind, { root, on, ...stash }, e);
          if (failure.kind === "dialog")
            runHost({
              verb: "openOverlay",
              spec: {
                mod: "editor-changes",
                kind: "dialog",
                modal: true,
                width: 420,
                height: 170,
                props: failure.props,
              },
            });
          else this.note = failure.text;
        }
      } finally {
        this.busy = false;
        this.reload(cx);
        cx.notify();
      }
    });
    cx.notify();
  }

  /** Opens the dialog that asks before dropping the stash, naming the files it holds. */
  private askDrop(stash: Stash, cx: Context): void {
    if (this.root === null || !this.idle()) return;
    const root = this.root,
      on = this.on,
      context = this.context;
    this.busy = true;
    this.note = null;
    cx.spawn(async (cx) => {
      try {
        runHost({
          verb: "openOverlay",
          spec: {
            mod: "editor-changes",
            kind: "dialog",
            modal: true,
            width: 420,
            height: 170,
            props: await dropDialog(hostExec, root, on, stash),
          },
        });
      } catch (e) {
        if (key() === context) this.note = `Cannot drop the stash: ${String(e)}`;
      } finally {
        this.busy = false;
        this.reload(cx);
        cx.notify();
      }
    });
    cx.notify();
  }

  /** Opens the message row, unless there is nothing to stash. */
  private openStashing(cx: Context): void {
    if (this.everyChange().length === 0) {
      this.note = "No changes to stash";
      cx.notify();
      return;
    }
    this.stashing = true;
    this.note = null;
    if (isFolded(runHost({ verb: "shared", key: FOLDED_KEY }), "stashes")) this.toggle("stashes", cx);
    this.stashInput.focus();
    cx.notify();
  }

  /** Closes the message row; when its input has focus, focus returns to the list so the arrow keys work again. */
  private leaveStashing(): void {
    this.stashing = false;
    this.stashInput.set_value("");
    if (!this.stashFocused) return;
    this.stashFocused = false;
    this.handle.focus();
  }

  private closeStashing(cx: Context): void {
    this.leaveStashing();
    cx.notify();
  }

  /** Stashes every pending change, untracked files included, with the typed message; git's refusal stays in the row's note. */
  private stashChanges(cx: Context): void {
    if (this.root === null || !this.idle()) return;
    const root = this.root,
      on = this.on,
      context = this.context,
      message = this.stashInput.value();
    this.busy = true;
    this.note = null;
    cx.spawn(async (cx) => {
      try {
        await stashChanges(hostExec, root, on, message);
        if (key() === context) this.leaveStashing();
      } catch (e) {
        if (key() === context) this.note = `Cannot stash the changes: ${String(e)}`;
      } finally {
        this.busy = false;
        this.reload(cx);
        cx.notify();
      }
    });
    cx.notify();
  }

  /** Runs a fetch, pull or push for the current branch; the buttons stay disabled until it ends and the view refreshes after. */
  private sync(kind: Sync, cx: Context): void {
    const branch = this.branches.find((b) => b.current);
    if (this.root === null || branch === undefined || !this.idle()) return;
    const root = this.root,
      on = this.on,
      context = this.context;
    this.busy = true;
    this.syncing = kind;
    this.note = null;
    cx.spawn(async (cx) => {
      try {
        const publish = await syncBranch(hostExec, kind, root, on, branch);
        if (publish !== undefined)
          runHost({
            verb: "openOverlay",
            spec: { mod: "editor-changes", kind: "dialog", modal: true, width: 420, height: 170, props: publish },
          });
      } catch (e) {
        if (key() === context) this.note = `${SYNC_BUTTONS.find((b) => b.kind === kind)!.label} failed: ${String(e)}`;
      } finally {
        this.busy = false;
        this.syncing = undefined;
        this.reload(cx);
        cx.notify();
      }
    });
    cx.notify();
  }

  /** Runs a confirmed or chosen action; a hard reset opens its dialog instead of running. A confirmed commit of everything is the column's. */
  private runAction(action: Exclude<Action, CommitAll>, cx: Context): void {
    const context = this.context,
      current = this.branches.find((b) => b.current)?.name;
    this.busy = true;
    this.note = null;
    cx.spawn(async (cx) => {
      try {
        const again = await runRequest(hostExec, action, current);
        if (again !== undefined)
          runHost({
            verb: "openOverlay",
            spec: { mod: "editor-changes", kind: "dialog", modal: true, width: 420, height: 170, props: again },
          });
      } catch (e) {
        if (key() === context) this.note = noteOf(FAILED[action.kind], e);
      } finally {
        this.busy = false;
        this.reload(cx);
        cx.notify();
      }
    });
  }

  /** Runs the handler of the picked item, when the row it was picked on is still listed. The column takes the picks of a file and of a Changes or Staged Changes header. */
  private runPick({ target, item, root, on }: MenuPick, cx: Context): void {
    const handlers = this.handlersOf(target, { root, on }, cx);
    if (handlers !== undefined && Object.hasOwn(handlers, item)) handlers[item]?.();
  }

  /** Turns the upper list into the commit's changed files: the list shows "Loading files…" while git reads them, then each file or the reason they could not be read. `subject` is what the row drew, until the read gives git's. */
  private openCommit(sha: string, subject: string, cx: Context): void {
    if (this.root === null) return;
    const root = this.root,
      on = this.on,
      context = this.context,
      read = ++this.commitRead;
    this.commitMode = { sha, subject, state: { kind: "loading" } };
    this.note = null;
    cx.spawn(async (cx) => {
      const result = await readCommitFiles(hostExec, root, on, sha);
      if (key() === context && this.commitRead === read) {
        this.commitMode =
          result.kind === "failed"
            ? { sha, subject, state: result }
            : {
                sha: result.commit,
                subject: result.subject,
                state: {
                  kind: "ready",
                  merge: result.merge,
                  ...(result.parent === undefined ? {} : { parent: result.parent }),
                  files: result.files,
                  total: result.total,
                },
              };
      }
      cx.notify();
    });
    cx.notify();
  }

  /** Leaves the commit mode without a redraw, dropping a read still running. */
  private leaveCommit(): void {
    this.commitMode = undefined;
    this.commitRead += 1;
  }

  /** Back to the working-tree changes. */
  private closeCommit(cx: Context): void {
    this.leaveCommit();
    cx.notify();
  }

  /** The subject of a commit listed in the Commits or Graph section, none when it is in neither. */
  private subjectOf(sha: string): string {
    const { outgoing, incoming, history } = this.branchCommits;
    return [...outgoing, ...incoming, ...history, ...this.commits].find((c) => c.sha === sha)?.subject ?? "";
  }

  /** Detaches HEAD at the commit unless a tracked file has changes; the reason shows in the note. */
  private checkout(sha: string, cx: Context): void {
    if (this.root === null || !this.idle()) return;
    const root = this.root,
      on = this.on,
      context = this.context;
    this.busy = true;
    this.note = null;
    cx.spawn(async (cx) => {
      try {
        const blocked = await checkoutCommit(hostExec, root, on, sha);
        if (blocked !== undefined && key() === context) this.note = blocked;
      } catch (e) {
        if (key() === context) this.note = `Check out failed: ${String(e)}`;
      } finally {
        this.busy = false;
        this.reload(cx);
        cx.notify();
      }
    });
    cx.notify();
  }

  /** Cherry-picks or reverts the commit unless a tracked file has changes; the reason, or the note of a conflict git left in the repository, shows in the note. */
  private applyCommit(kind: ApplyKind, sha: string, cx: Context): void {
    if (this.root === null || !this.idle()) return;
    const root = this.root,
      on = this.on,
      context = this.context;
    this.busy = true;
    this.note = null;
    cx.spawn(async (cx) => {
      try {
        const note = await applyCommit(hostExec, root, on, kind, sha);
        if (note !== undefined && key() === context) this.note = note;
      } catch (e) {
        if (key() === context) this.note = `${APPLY_REFUSAL[kind]}: ${String(e)}`;
      } finally {
        this.busy = false;
        this.reload(cx);
        cx.notify();
      }
    });
    cx.notify();
  }

  /** Opens the name row at the commit unless a tracked file has changes; then the reason shows in the note and the row stays closed. */
  private branchHere(sha: string, cx: Context): void {
    if (this.root === null || !this.idle()) return;
    const root = this.root,
      on = this.on,
      context = this.context;
    this.busy = true;
    this.note = null;
    cx.spawn(async (cx) => {
      try {
        const blocked = await branchAtBlock(hostExec, root, on, sha);
        if (key() === context) {
          if (blocked === undefined) this.openNaming(cx, sha);
          else this.refuseBranchHere(sha, blocked);
        }
      } catch (e) {
        if (key() === context) this.refuseBranchHere(sha, `Cannot create the branch: ${String(e)}`);
      } finally {
        this.busy = false;
        this.reload(cx);
        cx.notify();
      }
    });
    cx.notify();
  }

  /** Shows why the branch cannot start at `sha`; a name row still open at another commit closes, so the row never names a commit the note does not. */
  private refuseBranchHere(sha: string, text: string): void {
    if (this.naming && this.startAt !== sha) this.leaveNaming();
    this.note = text;
  }

  /** The handler of each item id of the row's menu, none when the row is no longer listed. */
  private handlersOf(
    target: MenuTarget,
    at: { root: string; on: string | null },
    cx: Context,
  ): Record<string, () => void> | undefined {
    if (target.kind === "branch") return this.branchHandlers(target, cx);
    if (target.kind === "stash") return this.stashHandlers(target.sha, cx);
    if (target.kind === "worktree") return this.worktreeHandlers(target.path, cx);
    if (target.kind === "file" || target.kind === "section") return undefined;
    if (target.kind === "header") return this.headerHandlers(target.id, cx);
    const reset = (mode: ResetMode) => () => this.runAction({ kind: "reset", ...at, sha: target.sha, mode }, cx);
    const commit: Record<CommitItemId, () => void> = {
      "show-changes": () => this.openCommit(target.sha, this.subjectOf(target.sha), cx),
      "copy-sha": () => cx.write_to_clipboard(target.sha),
      checkout: () => this.checkout(target.sha, cx),
      "branch-here": () => this.branchHere(target.sha, cx),
      "cherry-pick": () => this.applyCommit("cherry-pick", target.sha, cx),
      revert: () => this.applyCommit("revert", target.sha, cx),
      "reset-soft": reset("soft"),
      "reset-mixed": reset("mixed"),
      "reset-hard": reset("hard"),
    };
    return commit;
  }

  /** The one action of a Branches, Stashes or Worktrees header's menu: the name row, the stash message row or Herdr's worktree dialog. */
  private headerHandlers(id: HeaderId, cx: Context): Record<string, () => void> {
    const handlers: Record<HeaderId, Record<string, () => void>> = {
      branches: { "new-branch": () => this.openNaming(cx) },
      stashes: { stash: () => this.openStashing(cx) },
      worktrees: { "new-worktree": () => this.addWorktree(cx) },
    };
    return handlers[id];
  }

  private branchHandlers(
    target: { name: string; remote?: string },
    cx: Context,
  ): Record<BranchItemId, () => void> | undefined {
    const branch = findBranch(this.branches, target);
    return (
      branch && {
        switch: () => this.pick(branch, cx),
        merge: () => this.merge(branch, cx),
        rename: () => this.openRename(branch, cx),
        "copy-name": () => cx.write_to_clipboard(branch.name),
        delete: () => this.askDelete(branch),
      }
    );
  }

  /** Merges the branch into the current one unless a tracked file has changes; the reason, or the note of a conflict git left in the repository, shows in the note. */
  private merge(branch: Branch, cx: Context): void {
    if (this.root === null || !this.idle()) return;
    const root = this.root,
      on = this.on,
      context = this.context;
    this.busy = true;
    this.note = null;
    cx.spawn(async (cx) => {
      try {
        const note = await mergeBranch(hostExec, root, on, branch.name);
        if (note !== undefined && key() === context) this.note = note;
      } catch (e) {
        if (key() === context) this.note = `Cannot merge: ${String(e)}`;
      } finally {
        this.busy = false;
        this.reload(cx);
        cx.notify();
      }
    });
    cx.notify();
  }

  /** Opens the name row prefilled with the branch's name; Enter renames it. */
  private openRename(branch: Branch, cx: Context): void {
    this.openNaming(cx);
    this.renaming = branch.name;
    this.nameInput.set_value(branch.name);
  }

  /** Renames the branch the open row names; an unchanged name closes the row, a refused name stays in it with the reason. */
  private rename(old: string, cx: Context): void {
    if (this.root === null || !this.idle()) return;
    const root = this.root,
      on = this.on,
      context = this.context,
      name = this.nameInput.value();
    this.busy = true;
    this.note = null;
    cx.spawn(async (cx) => {
      try {
        const reason = await renameBranch(hostExec, root, on, old, name);
        if (key() === context) this.endNaming(reason);
      } catch (e) {
        if (key() === context) this.note = `Cannot rename the branch: ${String(e)}`;
      } finally {
        this.busy = false;
        this.reload(cx);
        cx.notify();
      }
    });
    cx.notify();
  }

  private stashHandlers(sha: string, cx: Context): Record<StashItemId, () => void> | undefined {
    const stash = this.stashes.find((s) => s.sha === sha);
    return (
      stash && {
        apply: () => this.restore("apply", stash, cx),
        pop: () => this.restore("pop", stash, cx),
        drop: () => this.askDrop(stash, cx),
      }
    );
  }

  private worktreeHandlers(path: string, cx: Context): Record<WorktreeItemId, () => void> | undefined {
    const worktree = this.worktrees.find((w) => w.path === path);
    return (
      worktree && {
        open: () => this.openWorktree(worktree, cx),
        "copy-path": () => cx.write_to_clipboard(worktree.path),
        remove: () => this.askRemove(worktree),
      }
    );
  }

  /** Opens the name row; with `start` the branch is created at that commit, without it from HEAD. */
  private openNaming(cx: Context, start?: string): void {
    this.naming = true;
    this.note = null;
    this.startAt = start;
    this.renaming = undefined;
    if (isFolded(runHost({ verb: "shared", key: FOLDED_KEY }), "branches")) this.toggle("branches", cx);
    this.nameInput.focus();
    cx.notify();
  }

  /** Closes the name row; when its input has focus, focus returns to the list so the arrow keys work again. */
  private leaveNaming(): void {
    this.naming = false;
    this.startAt = undefined;
    this.renaming = undefined;
    this.nameInput.set_value("");
    if (!this.nameFocused) return;
    this.nameFocused = false;
    this.handle.focus();
  }

  private closeNaming(cx: Context): void {
    this.leaveNaming();
    cx.notify();
  }

  /** Closes the name row once the branch exists; when it was not created, keeps the row and shows why. */
  private endNaming(reason: string | undefined): void {
    if (reason === undefined) this.leaveNaming();
    else this.note = reason;
  }

  /** Creates the named branch (at the remembered commit, else from HEAD) and switches to it; a start commit with tracked changes keeps the row and shows the reason; an empty name closes the row, and a name git rejects stays in the row with git's message. */
  private create(cx: Context): void {
    if (this.renaming !== undefined) {
      this.rename(this.renaming, cx);
      return;
    }
    const name = this.nameInput.value();
    if (!name.trim()) {
      this.closeNaming(cx);
      return;
    }
    if (this.root === null || !this.idle()) return;
    const plan = createPlan(name);
    if (plan.kind === "refused") {
      this.note = plan.message;
      cx.notify();
      return;
    }
    if (plan.kind !== "run") return;
    const root = this.root,
      on = this.on,
      context = this.context,
      start = this.startAt;
    this.busy = true;
    this.note = null;
    cx.spawn(async (cx) => {
      try {
        const blocked = await makeBranch(root, on, name, plan.steps, start);
        if (key() === context) this.endNaming(blocked);
      } catch (e) {
        if (key() === context) this.note = `Cannot create the branch: ${String(e)}`;
      } finally {
        this.busy = false;
        this.reload(cx);
        cx.notify();
      }
    });
    cx.notify();
  }

  private toggle(id: string, cx: Context): void {
    try {
      runHost({
        verb: "setShared",
        key: FOLDED_KEY,
        value:
          id === "graph"
            ? toggleGraph(runHost({ verb: "shared", key: FOLDED_KEY }))
            : toggleFolded(runHost({ verb: "shared", key: FOLDED_KEY }), id),
      });
    } catch (e) {
      this.note = `Cannot keep the folded state: ${String(e)}`;
    }
    if ((id === "graph" || id === "commits") && !this.isFolded(id)) this.refresh(cx);
    cx.notify();
  }

  private isFolded(id: string): boolean {
    return id === "graph"
      ? graphFolded(runHost({ verb: "shared", key: FOLDED_KEY }))
      : isFolded(runHost({ verb: "shared", key: FOLDED_KEY }), id);
  }

  /** The label of the name row: the commit the branch starts at, none for a branch from HEAD. */
  private nameLabel(): string | undefined {
    if (this.renaming !== undefined) return `Rename ${this.renaming}`;
    return this.startAt === undefined ? undefined : `Branch at ${shortSha(this.startAt)}`;
  }

  /** An input row; `label` names what the input creates, drawn before it. */
  private inputRow(id: string, input: InputState, t: Colors, label?: string) {
    return h_flex()
      .flex_none()
      .h(30)
      .px(8)
      .gap(6)
      .items_center()
      .when(label !== undefined, (el) =>
        el.child(
          div()
            .flex_none()
            .text_size(11)
            .text_color(t["dim"]!)
            .child(label ?? ""),
        ),
      )
      .child(
        div()
          .id(id)
          .flex_1()
          .min_w(0)
          .h(26)
          .px(8)
          .flex()
          .items_center()
          .rounded(6)
          .border_1()
          .border_color(t["accent"]!)
          .cursor_text()
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .child(Input.new(input).h_full().text_size(12).text_color(t["foreground"]!)),
      );
  }

  /** Asks for one more page of the history: the refresh that follows reads every page in one git call, and the lanes are laid out over the whole list. */
  private loadMore(cx: Context): void {
    if (this.root === null || !this.idle()) return;
    this.graphPages += 1;
    this.note = null;
    this.refresh(cx);
    cx.notify();
  }

  /** Asks for one more page of the current branch's history; the refresh that follows reads every page in one git call. */
  private loadMoreCommits(cx: Context): void {
    if (this.root === null || !this.idle()) return;
    this.commitPages += 1;
    this.note = null;
    this.refresh(cx);
    cx.notify();
  }

  /** One row of the sections column, drawn from its data alone; `now` is the time (Unix seconds) the ages are counted to. */
  private sectionRow(row: SectionRow, t: Colors, now: number, mono: string) {
    switch (row.kind) {
      case "header":
        return headerRow(row, t);
      case "branch":
        return branchRow(row, t);
      case "commit":
        return commitRow(row, t, now, { mono, open: this.commitMode?.sha === row.commit.sha });
      case "notShown":
        return notShownRow(row, t);
      case "stash":
        return stashRow(row, t);
      case "worktree":
        return worktreeRow(row, t);
      case "graph":
        return graphRow(row, t, now);
      case "more":
        return row.list === "commits" ? commitsMoreRow(t) : graphMoreRow(t);
    }
  }

  /** Branches, Commits, Stashes, Worktrees and Graph in their own scrolling column: a virtual list that draws only the rows on screen, below the name and stash input rows while they are open; its one click and one right-click handler read the row's key. */
  private sections(t: Colors) {
    const now = Math.floor(Date.now() / 1000);
    const rows = sectionsColumnRows({
      branches: this.branches,
      commits: this.branchCommits,
      stashes: this.stashes,
      worktrees: this.worktrees,
      graph: { commits: this.commits, rows: this.rows, width: this.graphWidth, pages: this.graphPages },
      isFolded: (id) => this.isFolded(id),
    });
    return v_flex()
      .size_full()
      .min_h(0)
      .when(this.naming || this.stashing, (el) => el.child(this.sectionInputs(t)))
      .child(
        v_flex()
          .relative()
          .flex_1()
          .min_h(0)
          .child(
            list(
              "changes-sections",
              rows.length,
              (i) => rows[i]!.key,
              (i, cx) => this.sectionRow(rows[i]!, t, now, cx.theme().typography.mono),
            )
              .on_item_click((key, cx) => {
                const click = sectionClickOf(rows, key);
                if (click === undefined) return;
                this.handle.focus();
                this.runSectionClick(click, cx);
              })
              .on_item_secondary_click((key, _event, _cx) => {
                const menu = sectionMenuOf(rows, key);
                if (menu !== undefined) this.openMenu(menu.target, menu.items);
              })
              .size_full()
              .p(6),
          )
          .child(Scrollbar.vertical("changes-sections").absolute().inset_0()),
      );
  }

  /** The branch name row and the stash message row, each while open, above the sections list. */
  private sectionInputs(t: Colors) {
    return v_flex()
      .flex_none()
      .px(6)
      .pt(6)
      .when(this.naming, (el) => el.child(this.inputRow("branch-name", this.nameInput, t, this.nameLabel())))
      .when(this.stashing, (el) => el.child(this.inputRow("stash-message", this.stashInput, t)));
  }

  /** Runs what a click on a sections row decided: fold a header, switch to a branch, list a commit's files, open a worktree or load one more page. */
  private runSectionClick(click: SectionClick, cx: Context): void {
    switch (click.kind) {
      case "toggle":
        return this.toggle(click.id, cx);
      case "pick":
        return this.pick(click.branch, cx);
      case "show-commit":
        return this.openCommit(click.sha, click.subject, cx);
      case "open-worktree":
        return this.openWorktree(click.worktree, cx);
      case "load-more":
        return click.list === "commits" ? this.loadMoreCommits(cx) : this.loadMore(cx);
    }
  }

  /** The column of the files and the commit box above a draggable divider, the sections below it; the lower height is kept in the shared key. */
  private split(t: Colors) {
    const upper = this.mounted.render();
    // The divider group's own height bounds the lower panel; the header and branch line above it are not the group's to share.
    return v_flex()
      .id("changes-split-frame")
      .flex_1()
      .min_h(0)
      .on_size_change((size, cx) => {
        if (size.height !== this.viewHeight) {
          this.viewHeight = size.height;
          cx.notify();
        }
      })
      .child(
        v_resizable("changes-split")
          .size_full()
          .on_resize((sizes) => {
            const lower = sizes[1];
            if (lower !== undefined) runHost({ verb: "setShared", key: SPLIT_KEY, value: lower });
          })
          .child(resizable_panel().size_range(160).child(upper))
          .child(
            resizable_panel()
              .size(lowerPanelSize(runHost({ verb: "shared", key: SPLIT_KEY }), this.viewHeight))
              .size_range(100)
              .child(this.sections(t)),
          ),
      );
  }

  private branchLine(t: Colors) {
    const current = this.branches.find((b) => b.current);
    if (this.head === undefined) return [];
    const counts = current === undefined ? undefined : rowCounts(current);
    return [
      h_flex()
        .id("branch-line")
        .h(28)
        .flex_none()
        .px(14)
        .gap(8)
        .items_center()
        .border_b(1)
        .border_color(t["border"]!)
        .child(div().font_semibold().truncate().min_w(0).child(this.head))
        .when(this.progress !== undefined, (el) => el.child(this.progressChip(this.progress!, t)))
        .when(counts !== undefined, (el) => el.child(countsChip(counts!, t["muted"]!)))
        .child(div().flex_1())
        .children(current === undefined ? [] : SYNC_BUTTONS.map((b) => this.syncButton(b, t))),
    ];
  }

  private progressChip(kind: Progress, t: Colors) {
    const { label, tooltip } = progressChip(kind);
    return div()
      .id("branch-progress")
      .flex_none()
      .px(6)
      .h(18)
      .flex()
      .items_center()
      .rounded(9)
      .bg(t["raised"]!)
      .text_size(11)
      .text_color(t["ansi1"]!)
      .tooltip(tooltip)
      .child(label);
  }

  private syncButton({ kind, icon, label, busy }: (typeof SYNC_BUTTONS)[number], t: Colors) {
    const running = this.syncing === kind,
      enabled = this.idle();
    return div()
      .id(`sync-${kind}`)
      .w(26)
      .h(26)
      .flex_none()
      .flex()
      .items_center()
      .justify_center()
      .rounded(6)
      .bg(running ? t["raised"]! : t["background"]!)
      .accessibility_label(label)
      .tooltip(running ? busy : label)
      .disabled(!enabled)
      .when(enabled, (el) => el.cursor_pointer().hover((s) => s.opacity(0.7)))
      .on_click((_e, cx) => this.sync(kind, cx))
      .child(drawIcon(icon, 16, running ? t["accent"]! : enabled ? t["foreground"]! : t["dim"]!));
  }

  /** Closes the branch-name or stash-message row whose input has focus; false when neither has it. */
  private leaveInputRow(cx: Context): boolean {
    if (this.nameFocused) this.closeNaming(cx);
    else if (this.stashFocused) this.closeStashing(cx);
    else return false;
    cx.stop_propagation();
    return true;
  }

  /** Escape closes the branch-name or stash-message row whose input has focus; every other key is the column's: its arrows, its Space and Escape in the commit box. */
  private key_down(e: { key: string; keystroke: string }, cx: Context): void {
    if (e.key === "escape" && this.leaveInputRow(cx)) return;
    if (this.nameFocused || this.stashFocused) return;
    if (this.panel.press(e)) cx.stop_propagation();
  }

  render(cx: Context) {
    if (key() !== this.context) this.refresh(cx);
    const t = themeHexColors(runHost({ verb: "theme" }));
    return v_flex()
      .id("changes")
      .size_full()
      .min_h(0)
      .rounded(10)
      .overflow_hidden()
      .bg(t["background"]!)
      .border_1()
      .border_color(t["border"]!)
      .text_color(t["foreground"]!)
      .text_size(13)
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.key_down(e, cx))
      .child(header(this.everyChange(), t))
      .children(this.branchLine(t))
      .child(this.split(t));
  }
}

/** What the mod entry gives the list for one view: the way to start the column made over the seam the list lends it, and the way a key reaches it. */
export type Panel = {
  start: (cx: AsyncContext) => ProgramCopy;
  press: (press: { key: string; keystroke: string }) => boolean;
};

/** Makes the column for one view from the seam that view lends it. */
export type PanelMaker = (seam: Seam) => Panel;

/**
 * The class of the mod's view: the Changes view, or the confirmation dialog or a row's menu when an overlay opens the mod with that role.
 *
 * @param {PanelMaker} makePanel - Makes the upper column of a Changes view.
 * @returns {new (props?: Record<string, unknown>) => View} The class the mod entry default-exports.
 */
export function routerOf(makePanel: PanelMaker): new (props?: Record<string, unknown>) => View {
  return class Router extends View {
    private role!: Delegate;

    override init(p: unknown, cx: AsyncContext): void {
      const given = runHost({ verb: "props" }) ?? p;
      this.role =
        given?.role === "confirm" ? new Confirm() : given?.role === "menu" ? new Menu() : new Changes(makePanel);
      this.role.init?.(given, cx);
    }

    override render(cx: Context) {
      return this.role.render(cx);
    }

    override close(cx: AsyncContext): void | Promise<void> {
      this.role.close?.(cx);
    }
  };
}
