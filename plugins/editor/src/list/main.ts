// The focused pane's repository: the current branch, the changed files with a commit box above a draggable divider (its lower panel, whose height is remembered, scrolls the Branches, Commits, Stashes, Worktrees and Graph sections); a click on a file shows it in the diff pane, a click on a branch switches to it, the branch row's buttons fetch, pull and push, a folding Commits section, open at first and read only while open, lists the current branch's commits (Outgoing and Incoming subgroups when it has an upstream, then its history 50 at a time with "Load more"), a folding Stashes section lists the stashes ("+" stashes every pending change), a folding Worktrees section lists the repository's worktrees (a click shows or opens a space in one, "+" opens Herdr's worktree dialog), and a Graph section, folded at first and read only while open, draws the history with its lanes, ref labels and author, 200 commits at a time ("Load more"). A right-click on a branch, stash, worktree or commit opens a popup menu of that row's actions (switch, apply, pop, open, reset and the like, each with a copy of its name, path or SHA; the ones that lose work ask first). With `props().role` of "confirm" the same mod is that confirmation dialog, and with "menu" that popup menu.
import { View, div } from "gpui-kit";
import type { Context, AsyncContext } from "gpui-kit";
import { v_flex, h_flex, v_resizable, resizable_panel, InputState, Input } from "gpui-base";
import type { FocusHandle } from "gpui";
import { spaces, panes, focused, exec, run, shared, setShared, watchFolder, theme, props, openOverlay, closeOverlay } from "herdr";
import { arrowDirection, diffTarget, distinctFiles, nextSelection, toggleOf, stageAllPlan, commitPlan, type CommitPlan, type StageAllPlan, emptyChangesText, nextTargets, paneProps, panelLocation, totals, renamedKey, TARGETS_KEY, EARLIER_TARGETS_KEY } from "./target.ts";
import { FOLDED_KEY, createPlan, groupBranches, isFolded, rowCounts, shortSha, toggleFolded, type ApplyKind, type Branch, type Labeled } from "./branches.ts";
import { CONFIRMED_KEY, commitAllProps, deleteProps, nextSeq, parseConfirmProps, pendingRequest, removeWorktreeProps, type Action, type CommitAll, type ConfirmProps } from "./confirm.ts";
import { progressChip, type Progress } from "./progress.ts";
import { FAILED, applyCommit, type BranchCommits, branchAtBlock, checkoutCommit, commitChanges, createBranch, createBranchAt, dropDialog, loadChanges, mergeBranch, renameBranch, noteOf, restoreFailure, restoreIndexed, runRequest, stageAll, stageAllAndCommit, stageFiles, stashChanges, switchBranch, syncBranch, unstageFiles, type Loaded, type Sync } from "./ops.ts";
import type { Stash } from "./stashes.ts";
import { baseName, removable, worktreeAction, worktreeLabel, worktreeMarkers, type Worktree } from "./worktrees.ts";
import { PAGE, graphFolded, hasMore, layoutGraph, toggleGraph, type Commit, type ResetMode, type Row } from "./graph.ts";
import { COMMITS_PAGE, moreNotShown, type BranchCommit } from "./commits.ts";
import { PICKED_KEY, branchMenu, commitMenu, menuProps, parseMenuProps, pendingPick, stashMenu, worktreeMenu, findBranch, menuHeight, type BranchItemId, type CommitItemId, type StashItemId, type WorktreeItemId, type MenuItem, type MenuPick, type MenuProps, type MenuTarget } from "./menus.ts";
import { SPLIT_KEY, lowerPanelSize } from "./split.ts";
import { emptyMessage, type FileChange } from "./status.ts";

/** The shared key that remembers "Always": once true, Commit with nothing staged stages all without asking. */
const SMART_COMMIT_KEY = "editor-changes.smart-commit";

type Hex = `#${string}`;
type Colors = Record<string, Hex>;
type Location = { cwd: string | null | undefined; on: string | null };

const colorsOf = (t: Record<string, string>): Colors =>
  Object.fromEntries(Object.entries(t).map(([name, v]) => [name, v.startsWith("#") ? (v as Hex) : "#808080"]));

let lastTerminal: { space: string; at: Location } | undefined;

const location = (): Location => {
  const space = spaces().find(s => s.active), f = focused();
  const pane = f?.pane ? panes().find(p => p.pane === f.pane) : undefined;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? (f.terminal.split("/")[0] ?? null) : null) : space?.machine ?? null;
  const read = { cwd: pane?.cwd || f?.cwd || space?.folder, on };
  const { at, last } = panelLocation(f, read, lastTerminal);
  lastTerminal = last;
  return at;
};
const key = (): string => JSON.stringify(location());

/** The graph cell's lane width and the row height, in px. */
const GRAPH_LANE = 12, GRAPH_ROW = 28;

const statColor = (status: string, t: Colors): Hex => (status === "A" ? t["ansi2"]! : status === "D" || status === "U" ? t["ansi1"]! : t["blocked"]!);

/** What the three branch row buttons show. */
const SYNC_BUTTONS: readonly { kind: Sync; icon: string; label: string; busy: string }[] = [
  { kind: "fetch", icon: "⟳", label: "Fetch", busy: "Fetching…" },
  { kind: "pull", icon: "⇣", label: "Pull", busy: "Pulling…" },
  { kind: "push", icon: "⇡", label: "Push", busy: "Pushing…" },
];

/** Creates the branch at `start` when one is given (returning the reason it did not run), else from HEAD by the plan's steps. */
const makeBranch = async (root: string, on: string | null, name: string, steps: string[][], start: string | undefined): Promise<string | undefined> => {
  if (start !== undefined) return createBranchAt(exec, root, on, name, start);
  await createBranch(exec, root, on, steps);
  return undefined;
};

const figure = (text: string, color: Hex) => div().text_size(11).text_color(color).child(text);

const header = (files: readonly FileChange[], t: Colors) => {
  const { add, del } = totals(files);
  return h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t["border"]!)
    .child(div().font_semibold().child("Changes"))
    .child(div().px(5).py(1).rounded(4).border_1().border_color(t["border"]!).text_size(10).text_color(t["muted"]!).child(`${distinctFiles([files])} files`))
    .child(div().flex_1()).child(figure(`+${add}`, t["ansi2"]!)).child(figure(`−${del}`, t["ansi1"]!));
};

/** How the note opens when git refuses a cherry-pick or a revert for a reason other than a conflict. */
const APPLY_REFUSAL: Record<ApplyKind, string> = { "cherry-pick": "Cannot cherry-pick", revert: "Cannot revert" };

/** The three groups of the changes list, in the order they are drawn. */
type Section = "merge" | "staged" | "changes";

/** One drawn row of the changes list: the selection key (the same path in two sections is two rows), its section and path. */
type Entry = { key: string; section: Section; path: string };

const SECTION_TITLES: Record<Section, string> = { merge: "Merge Changes", staged: "Staged Changes", changes: "Changes" };

const selectionKey = (section: Section, path: string): string => `${section}:${path}`;

class Changes extends View {
  private staged: FileChange[] = [];
  private changes: FileChange[] = [];
  private conflicts: FileChange[] = [];
  /** Whether any status entry is conflicted, including entries past the listed ones. */
  private conflicted = false;
  /** The selection key of the row the pointer is on, which shows its stage or unstage button. */
  private hovered: string | null = null;
  private message = "";
  private handle!: FocusHandle;
  private input!: InputState;
  private typing = false;
  private viewHeight = 0;
  private context: string | undefined;
  private root: string | null = null;
  private on: string | null = null;
  private watched: string | null | undefined;
  private loading = false;
  private busy = false;
  private committing = false;
  private syncing: Sync | undefined;
  private limited = false;
  private error: string | null = null;
  private note: string | null = null;
  private selected: string | null = null;
  private branches: Branch[] = [];
  private worktrees: Worktree[] = [];
  private head: string | undefined;
  /** The merge, cherry-pick or revert git left unfinished in the repository. */
  private progress: Progress | undefined;
  private naming = false;
  /** The full sha the open name row creates its branch at; none for the "+" row, which branches from HEAD. */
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
  /** Whether a refresh was asked while a read was running, so one more runs when it finishes. */
  private pending = false;
  private graphWidth = 1;
  private stashing = false;
  private stashFocused = false;
  private stashInput!: InputState;
  private handled = 0;
  private pickHandled = 0;

  override init(_props: unknown, cx: AsyncContext): void {
    this.handle = cx.focus_handle();
    this.input = InputState.new({ placeholder: "Commit message" });
    this.input.on("change", (_e, cx) => {
      const hadMessage = Boolean(this.message.trim());
      this.message = this.input.value();
      if (hadMessage !== Boolean(this.message.trim())) cx.notify();
    });
    this.input.on("submit", (_e, cx) => this.commit(cx));
    this.input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
    this.nameInput = InputState.new({ placeholder: "New branch name" });
    this.nameInput.on("submit", (_e, cx) => this.create(cx));
    this.nameInput.on("focus", () => { this.nameFocused = true; });
    this.nameInput.on("blur", (_e, cx) => { this.nameFocused = false; if (!this.nameInput.value().trim()) this.closeNaming(cx); });
    this.stashInput = InputState.new({ placeholder: "Stash message (optional)" });
    this.stashInput.on("submit", (_e, cx) => this.stashChanges(cx));
    this.stashInput.on("focus", () => { this.stashFocused = true; });
    this.stashInput.on("blur", (_e, cx) => { this.stashFocused = false; if (!this.stashInput.value().trim()) this.closeStashing(cx); });
    // A request already stored belongs to an earlier session; only later ones run.
    this.handled = nextSeq(shared(CONFIRMED_KEY)) - 1;
    this.pickHandled = nextSeq(shared(PICKED_KEY)) - 1;
    this.refresh(cx);
    cx.timer.every(10000, cx => this.refresh(cx));
  }

  private watch(root: string, cx: AsyncContext): void {
    if (this.on || this.watched === root) return;
    this.watched = root;
    cx.spawn(async cx => {
      try {
        while (this.watched === root) {
          await watchFolder(root);
          if (this.watched === root) this.refresh(cx);
        }
      } catch { this.watched = null; }
    });
  }

  private resetContext(context: string): void {
    this.context = context; this.root = null; this.clearFiles(); this.selected = null; this.branches = []; this.worktrees = []; this.stashes = []; this.setGraph([], 1); this.clearBranchCommits(); this.head = undefined; this.progress = undefined; this.leaveNaming(); this.leaveStashing();
    this.message = ""; this.input.set_value(""); this.error = null; this.note = null; this.watched = null; this.limited = false;
  }

  /** Keeps the commits read so far and the rows laid out from them; the lanes are computed over the whole list, so the earlier pages' rows stay. */
  private setGraph(commits: Commit[], pages: number): void {
    this.commits = commits; this.graphPages = pages;
    this.rows = layoutGraph(commits);
    this.graphWidth = Math.max(1, ...this.rows.map(r => r.width));
  }

  /** The pages of the Graph and of the Commits section a refresh reads; a folded section reads none. */
  private pagesToRead(): [graph: number, commits: number] {
    return [graphFolded(shared(FOLDED_KEY)) ? 0 : this.graphPages, this.isFolded("commits") ? 0 : this.commitPages];
  }

  /** Forgets the Commits section's lists and pages, as for another repository. */
  private clearBranchCommits(): void {
    this.branchCommits = { outgoing: [], incoming: [], history: [], more: false }; this.commitPages = 1;
  }

  /** Takes a finished read into the panel: nothing for a stale read, the error for a folder outside a repository, else the files. */
  private apply(loaded: Loaded, on: string | null, cx: AsyncContext): void {
    if (loaded.kind === "stale") return;
    if (loaded.kind === "none") { this.root = null; this.clearFiles(); this.selected = null; this.branches = []; this.worktrees = []; this.stashes = []; this.setGraph([], 1); this.clearBranchCommits(); this.head = undefined; this.progress = undefined; this.error = "Not a git repository"; return; }
    this.root = loaded.root; this.on = on; this.staged = loaded.staged; this.changes = loaded.changes; this.conflicts = loaded.conflicts; this.conflicted = loaded.conflicted; this.limited = loaded.limited; this.branches = loaded.branches; this.worktrees = loaded.worktrees; this.stashes = loaded.stashes; if (loaded.commits !== undefined) this.setGraph(loaded.commits, this.graphPages); if (loaded.branchCommits !== undefined) this.branchCommits = loaded.branchCommits; this.head = loaded.head; this.progress = loaded.progress; this.error = null;
    this.watch(loaded.root, cx);
    if (this.selected && !this.entries(false).some(e => e.key === this.selected)) this.selected = null;
  }

  private clearFiles(): void {
    this.staged = []; this.changes = []; this.conflicts = []; this.conflicted = false;
  }

  /** Every listed file of the three groups, a file changed on both sides twice. */
  private everyChange(): FileChange[] {
    return [...this.conflicts, ...this.staged, ...this.changes];
  }

  private filesOf(section: Section): FileChange[] {
    return section === "merge" ? this.conflicts : section === "staged" ? this.staged : this.changes;
  }

  /** The sections to draw in order: Merge Changes and Staged Changes only while they hold files, Changes always. */
  private drawnSections(): Section[] {
    return (["merge", "staged", "changes"] as const).filter(s => s === "changes" || this.filesOf(s).length > 0);
  }

  /** The rows of the drawn sections in order; with `visibleOnly`, only those of sections that are not folded. */
  private entries(visibleOnly: boolean): Entry[] {
    return this.drawnSections()
      .filter(s => !visibleOnly || !this.isFolded(s))
      .flatMap(section => this.filesOf(section).map(f => ({ key: selectionKey(section, f.path), section, path: f.path })));
  }

  private refresh(cx: AsyncContext): void {
    if (this.loading) this.pending = true;
    if (this.loading || this.busy) return;
    const { cwd, on } = location(), context = key();
    if (context !== this.context) this.resetContext(context);
    if (!cwd) return;
    this.loading = true;
    cx.spawn(async cx => {
      try { this.apply(await loadChanges(exec, cwd, on, () => key() === context, ...this.pagesToRead()), on, cx); }
      catch (e) { if (key() === context) this.error = String(e); }
      finally { this.loading = false; cx.notify(); if (this.pending) { this.pending = false; this.refresh(cx); } }
    });
  }

  /** Hands the file to the diff pane through the focused space's entry in the shared targets, then opens that pane when none shows; when one already shows, focus stays in the list so the arrow keys keep working. */
  private show(entry: Entry, cx: Context): void {
    const f = focused(), path = entry.path;
    if (!f || this.root === null) return;
    this.selected = entry.key; this.note = null;
    const targets = nextTargets(renamedKey(shared(TARGETS_KEY), shared(EARLIER_TARGETS_KEY)), f.space, { root: this.root, path, on: this.on }, spaces().map(s => s.id));
    const target = targets[f.space]!;
    const tabs = spaces().find(s => s.id === f.space)?.tabs.map(t => t.id) ?? [];
    const action = diffTarget({ panes: panes(), focused: { tab: f.tab, pane: f.pane }, tabs });
    try {
      setShared(TARGETS_KEY, targets);
      if (action?.kind === "focus") this.handle.focus();
      else if (action?.kind === "split") run("pane.split", { direction: "right", pane: action.pane, mod: "editor-diff", props: paneProps(f.space, target) });
      else if (action?.kind === "tab") run("tab.new", { mod: "editor-diff", props: paneProps(f.space, target) });
    } catch (e) { this.note = `Cannot open the diff: ${String(e)}`; }
    cx.notify();
  }

  /** Whether no read or git command is running and the panel still shows the folder it loaded. */
  private idle(): boolean {
    return !this.busy && !this.loading && this.context === key();
  }

  /** Whether a commit can start: a message, a repository, and no read or commit running. */
  private ready(): boolean {
    return Boolean(this.message.trim() && this.root !== null && !this.busy && !this.loading);
  }

  /** Commits by the lists as shown now: the staged files alone; with nothing staged, stage all after asking (or at once once Always was chosen); with nothing to commit, only a note. */
  private commit(cx: Context): void {
    if (!this.ready() || this.context !== key()) return;
    const message = this.message.trim();
    const plan = this.commitPlanNow(shared(SMART_COMMIT_KEY) === true);
    if (plan === "nothing") { this.note = "No changes to commit"; cx.notify(); return; }
    if (plan === "ask") {
      openOverlay({ mod: "editor-changes", kind: "dialog", modal: true, width: 420, height: 170, props: commitAllProps({ root: this.root!, on: this.on, message }) });
      return;
    }
    this.runCommit(message, plan === "index" ? undefined : this.stageAllPlanNow(), cx);
  }

  /** The stage-all plan for the lists as shown now. */
  private stageAllPlanNow(): StageAllPlan {
    return stageAllPlan({ changes: this.changes, conflicted: this.conflicted, limited: this.limited });
  }

  /** The commit plan for the lists as shown now, with a merge, cherry-pick or revert in progress counted. */
  private commitPlanNow(always: boolean): CommitPlan {
    return commitPlan({ staged: this.staged, changes: this.changes, conflicts: this.conflicts, always, inProgress: this.progress !== undefined });
  }

  /** Commits a confirmed "Stage all and commit"; Always first stores the choice, so later commits stage all without asking. The lists may have changed since the dialog opened, so it decides again from them. */
  private commitAll({ message, remember }: CommitAll, cx: Context): void {
    if (remember) setShared(SMART_COMMIT_KEY, true);
    const plan = this.commitPlanNow(true);
    if (plan === "nothing") { this.note = "No changes to commit"; cx.notify(); return; }
    this.runCommit(message, plan === "index" ? undefined : this.stageAllPlanNow(), cx);
  }

  /** Commits the index, or with a plan stages by it first; a note of the plan shows after a successful commit, a failure shows as "Commit failed: …". */
  private runCommit(message: string, plan: StageAllPlan | undefined, cx: Context): void {
    const root = this.root!, on = this.on, context = this.context;
    this.busy = true; this.committing = true; this.note = null;
    cx.spawn(async cx => {
      try {
        if (plan === undefined) await commitChanges(exec, root, on, message);
        else await stageAllAndCommit(exec, root, on, message, plan);
        if (key() === context) { this.message = ""; this.input.set_value(""); if (plan?.kind === "paths") this.note = plan.note ?? null; }
      } catch (e) { if (key() === context) this.note = `Commit failed: ${String(e)}`; }
      finally { this.busy = false; this.committing = false; this.refresh(cx); cx.notify(); }
    });
    cx.notify();
  }

  /** Switches to the branch unless a tracked file has changes, which `git switch` would carry or refuse; the reason shows in the note. */
  private pick(branch: Branch, cx: Context): void {
    if (this.root === null || !this.idle()) return;
    const root = this.root, on = this.on, context = this.context, branches = this.branches;
    this.busy = true; this.note = null;
    cx.spawn(async cx => {
      try {
        const blocked = await switchBranch(exec, root, on, branch, branches);
        if (blocked !== undefined && key() === context) this.note = blocked;
      } catch (e) { if (key() === context) this.note = `Switch failed: ${String(e)}`; }
      finally { this.busy = false; this.refresh(cx); cx.notify(); }
    });
    cx.notify();
  }

  /** Asks before deleting a local branch that is not the current one. */
  private askDelete(branch: Branch): void {
    if (this.root === null || !this.idle() || branch.remote !== undefined || branch.current) return;
    openOverlay({ mod: "editor-changes", kind: "dialog", modal: true, width: 420, height: 170, props: deleteProps({ root: this.root, on: this.on, name: branch.name }) });
  }

  /** Opens the popup menu of a row at the pointer; it runs nothing itself, its pick comes back through the shared key. */
  private openMenu(target: MenuTarget, items: MenuItem[]): void {
    if (this.root === null || !this.idle()) return;
    openOverlay({ mod: "editor-changes", kind: "popup", width: 220, height: menuHeight(items.length), props: menuProps({ root: this.root, on: this.on, target, items }) });
  }

  /** Shows the space that has the worktree's folder, else opens one there. */
  private openWorktree(w: Worktree, cx: Context): void {
    this.note = null;
    const action = worktreeAction(spaces(), w.path, this.on);
    try {
      if (action.kind === "select") run("space.select", { id: action.id });
      else run("space.new", { folder: action.folder, ...action.machine === undefined ? {} : { machine: action.machine } });
    } catch (e) { this.note = `Cannot open the worktree: ${String(e)}`; }
    cx.notify();
  }

  /** Opens Herdr's own dialog that creates a worktree for the focused space. */
  private addWorktree(cx: Context): void {
    const space = focused()?.space;
    if (space === undefined) { this.note = "Select a space first"; cx.notify(); return; }
    this.note = null;
    try { openOverlay({ mod: "worktree", kind: "dialog", width: 440, height: 260, props: { space, action: "new" } }); }
    catch (e) { this.note = `Cannot open the worktree dialog: ${String(e)}`; }
    cx.notify();
  }

  /** Asks before removing a linked worktree that is not the one shown and not locked. */
  private askRemove(w: Worktree): void {
    if (this.root === null || !this.idle() || !removable(w)) return;
    openOverlay({ mod: "editor-changes", kind: "dialog", modal: true, width: 420, height: 170, props: removeWorktreeProps({ root: this.root, on: this.on, path: w.path, ...w.branch === undefined ? {} : { branch: w.branch } }) });
  }

  /** Applies a stash by its sha, or pops it by its position after checking the position still names that sha; when git refuses to restore the staged state, a dialog asks before retrying without it. The stash list refreshes after. */
  private restore(kind: "apply" | "pop", stash: Stash, cx: Context): void {
    if (this.root === null || !this.idle()) return;
    const root = this.root, on = this.on, context = this.context;
    this.busy = true; this.note = null;
    cx.spawn(async cx => {
      try {
        await restoreIndexed(exec, root, on, kind, stash);
      } catch (e) {
        if (key() === context) {
          const failure = restoreFailure(kind, { root, on, ...stash }, e);
          if (failure.kind === "dialog") openOverlay({ mod: "editor-changes", kind: "dialog", modal: true, width: 420, height: 170, props: failure.props });
          else this.note = failure.text;
        }
      }
      finally { this.busy = false; this.refresh(cx); cx.notify(); }
    });
    cx.notify();
  }

  /** Opens the dialog that asks before dropping the stash, naming the files it holds. */
  private askDrop(stash: Stash, cx: Context): void {
    if (this.root === null || !this.idle()) return;
    const root = this.root, on = this.on, context = this.context;
    this.busy = true; this.note = null;
    cx.spawn(async cx => {
      try { openOverlay({ mod: "editor-changes", kind: "dialog", modal: true, width: 420, height: 170, props: await dropDialog(exec, root, on, stash) }); }
      catch (e) { if (key() === context) this.note = `Cannot drop the stash: ${String(e)}`; }
      finally { this.busy = false; this.refresh(cx); cx.notify(); }
    });
    cx.notify();
  }

  /** Opens the message row, unless there is nothing to stash. */
  private openStashing(cx: Context): void {
    if (this.everyChange().length === 0) { this.note = "No changes to stash"; cx.notify(); return; }
    this.stashing = true; this.note = null;
    if (isFolded(shared(FOLDED_KEY), "stashes")) this.toggle("stashes", cx);
    this.stashInput.focus();
    cx.notify();
  }

  /** Closes the message row; when its input has focus, focus returns to the list so the arrow keys work again. */
  private leaveStashing(): void {
    this.stashing = false; this.stashInput.set_value("");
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
    const root = this.root, on = this.on, context = this.context, message = this.stashInput.value();
    this.busy = true; this.note = null;
    cx.spawn(async cx => {
      try {
        await stashChanges(exec, root, on, message);
        if (key() === context) this.leaveStashing();
      } catch (e) { if (key() === context) this.note = `Cannot stash the changes: ${String(e)}`; }
      finally { this.busy = false; this.refresh(cx); cx.notify(); }
    });
    cx.notify();
  }

  /** Runs a fetch, pull or push for the current branch; the buttons stay disabled until it ends and the view refreshes after. */
  private sync(kind: Sync, cx: Context): void {
    const branch = this.branches.find(b => b.current);
    if (this.root === null || branch === undefined || !this.idle()) return;
    const root = this.root, on = this.on, context = this.context;
    this.busy = true; this.syncing = kind; this.note = null;
    cx.spawn(async cx => {
      try {
        const publish = await syncBranch(exec, kind, root, on, branch);
        if (publish !== undefined) openOverlay({ mod: "editor-changes", kind: "dialog", modal: true, width: 420, height: 170, props: publish });
      } catch (e) { if (key() === context) this.note = `${SYNC_BUTTONS.find(b => b.kind === kind)!.label} failed: ${String(e)}`; }
      finally { this.busy = false; this.syncing = undefined; this.refresh(cx); cx.notify(); }
    });
    cx.notify();
  }

  /** Runs each confirmed request once, for this view's repository only; a request that arrives while a command runs waits for the next render. */
  private takeRequest(cx: Context): void {
    const request = pendingRequest(shared(CONFIRMED_KEY), this.handled);
    if (request === undefined) return;
    const { root, on } = request.action;
    if (root !== this.root || on !== this.on) { this.handled = request.seq; return; }
    if (!this.idle()) return;
    this.handled = request.seq;
    this.runAction(request.action, cx);
  }

  /** Runs a confirmed or chosen action; a hard reset opens its dialog instead of running. */
  private runAction(action: Action, cx: Context): void {
    if (action.kind === "commit-all") { this.commitAll(action, cx); return; }
    const context = this.context, current = this.branches.find(b => b.current)?.name;
    this.busy = true; this.note = null;
    cx.spawn(async cx => {
      try {
        const again = await runRequest(exec, action, current);
        if (again !== undefined) openOverlay({ mod: "editor-changes", kind: "dialog", modal: true, width: 420, height: 170, props: again });
      } catch (e) { if (key() === context) this.note = noteOf(FAILED[action.kind], e); }
      finally { this.busy = false; this.refresh(cx); cx.notify(); }
    });
  }

  /** Dispatches each menu pick once, for this view's repository only, to the handler a click or a dialog already uses; a pick that arrives while a command runs waits for the next render. */
  private takePick(cx: Context): void {
    const picked = pendingPick(shared(PICKED_KEY), this.pickHandled);
    if (picked === undefined) return;
    const { root, on } = picked.pick;
    if (root !== this.root || on !== this.on) { this.pickHandled = picked.seq; return; }
    if (!this.idle()) return;
    this.pickHandled = picked.seq;
    this.runPick(picked.pick, cx);
  }

  /** Runs the handler of the picked item, when the row it was picked on is still listed. */
  private runPick({ target, item, root, on }: MenuPick, cx: Context): void {
    const handlers = this.handlersOf(target, { root, on }, cx);
    if (handlers !== undefined && Object.hasOwn(handlers, item)) handlers[item]?.();
  }

  /** Detaches HEAD at the commit unless a tracked file has changes; the reason shows in the note. */
  private checkout(sha: string, cx: Context): void {
    if (this.root === null || !this.idle()) return;
    const root = this.root, on = this.on, context = this.context;
    this.busy = true; this.note = null;
    cx.spawn(async cx => {
      try {
        const blocked = await checkoutCommit(exec, root, on, sha);
        if (blocked !== undefined && key() === context) this.note = blocked;
      } catch (e) { if (key() === context) this.note = `Check out failed: ${String(e)}`; }
      finally { this.busy = false; this.refresh(cx); cx.notify(); }
    });
    cx.notify();
  }

  /** Cherry-picks or reverts the commit unless a tracked file has changes; the reason, or the note of a conflict git left in the repository, shows in the note. */
  private applyCommit(kind: ApplyKind, sha: string, cx: Context): void {
    if (this.root === null || !this.idle()) return;
    const root = this.root, on = this.on, context = this.context;
    this.busy = true; this.note = null;
    cx.spawn(async cx => {
      try {
        const note = await applyCommit(exec, root, on, kind, sha);
        if (note !== undefined && key() === context) this.note = note;
      } catch (e) { if (key() === context) this.note = `${APPLY_REFUSAL[kind]}: ${String(e)}`; }
      finally { this.busy = false; this.refresh(cx); cx.notify(); }
    });
    cx.notify();
  }

  /** Opens the name row at the commit unless a tracked file has changes; then the reason shows in the note and the row stays closed. */
  private branchHere(sha: string, cx: Context): void {
    if (this.root === null || !this.idle()) return;
    const root = this.root, on = this.on, context = this.context;
    this.busy = true; this.note = null;
    cx.spawn(async cx => {
      try {
        const blocked = await branchAtBlock(exec, root, on, sha);
        if (key() === context) { if (blocked === undefined) this.openNaming(cx, sha); else this.refuseBranchHere(sha, blocked); }
      } catch (e) { if (key() === context) this.refuseBranchHere(sha, `Cannot create the branch: ${String(e)}`); }
      finally { this.busy = false; this.refresh(cx); cx.notify(); }
    });
    cx.notify();
  }

  /** Shows why the branch cannot start at `sha`; a name row still open at another commit closes, so the row never names a commit the note does not. */
  private refuseBranchHere(sha: string, text: string): void {
    if (this.naming && this.startAt !== sha) this.leaveNaming();
    this.note = text;
  }

  /** The handler of each item id of the row's menu, none when the row is no longer listed. */
  private handlersOf(target: MenuTarget, at: { root: string; on: string | null }, cx: Context): Record<string, () => void> | undefined {
    if (target.kind === "branch") return this.branchHandlers(target, cx);
    if (target.kind === "stash") return this.stashHandlers(target.sha, cx);
    if (target.kind === "worktree") return this.worktreeHandlers(target.path, cx);
    const reset = (mode: ResetMode) => () => this.runAction({ kind: "reset", ...at, sha: target.sha, mode }, cx);
    const commit: Record<CommitItemId, () => void> = { "copy-sha": () => cx.write_to_clipboard(target.sha), "checkout": () => this.checkout(target.sha, cx), "branch-here": () => this.branchHere(target.sha, cx), "cherry-pick": () => this.applyCommit("cherry-pick", target.sha, cx), "revert": () => this.applyCommit("revert", target.sha, cx), "reset-soft": reset("soft"), "reset-mixed": reset("mixed"), "reset-hard": reset("hard") };
    return commit;
  }

  private branchHandlers(target: { name: string; remote?: string }, cx: Context): Record<BranchItemId, () => void> | undefined {
    const branch = findBranch(this.branches, target);
    return branch && {
      switch: () => this.pick(branch, cx),
      merge: () => this.merge(branch, cx),
      rename: () => this.openRename(branch, cx),
      "copy-name": () => cx.write_to_clipboard(branch.name),
      delete: () => this.askDelete(branch),
    };
  }

  /** Merges the branch into the current one unless a tracked file has changes; the reason, or the note of a conflict git left in the repository, shows in the note. */
  private merge(branch: Branch, cx: Context): void {
    if (this.root === null || !this.idle()) return;
    const root = this.root, on = this.on, context = this.context;
    this.busy = true; this.note = null;
    cx.spawn(async cx => {
      try {
        const note = await mergeBranch(exec, root, on, branch.name);
        if (note !== undefined && key() === context) this.note = note;
      } catch (e) { if (key() === context) this.note = `Cannot merge: ${String(e)}`; }
      finally { this.busy = false; this.refresh(cx); cx.notify(); }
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
    const root = this.root, on = this.on, context = this.context, name = this.nameInput.value();
    this.busy = true; this.note = null;
    cx.spawn(async cx => {
      try {
        const reason = await renameBranch(exec, root, on, old, name);
        if (key() === context) this.endNaming(reason);
      } catch (e) { if (key() === context) this.note = `Cannot rename the branch: ${String(e)}`; }
      finally { this.busy = false; this.refresh(cx); cx.notify(); }
    });
    cx.notify();
  }

  private stashHandlers(sha: string, cx: Context): Record<StashItemId, () => void> | undefined {
    const stash = this.stashes.find(s => s.sha === sha);
    return stash && { apply: () => this.restore("apply", stash, cx), pop: () => this.restore("pop", stash, cx), drop: () => this.askDrop(stash, cx) };
  }

  private worktreeHandlers(path: string, cx: Context): Record<WorktreeItemId, () => void> | undefined {
    const worktree = this.worktrees.find(w => w.path === path);
    return worktree && { open: () => this.openWorktree(worktree, cx), "copy-path": () => cx.write_to_clipboard(worktree.path), remove: () => this.askRemove(worktree) };
  }

  /** Opens the name row; with `start` the branch is created at that commit, without it from HEAD. */
  private openNaming(cx: Context, start?: string): void {
    this.naming = true; this.note = null; this.startAt = start; this.renaming = undefined;
    if (isFolded(shared(FOLDED_KEY), "branches")) this.toggle("branches", cx);
    this.nameInput.focus();
    cx.notify();
  }

  /** Closes the name row; when its input has focus, focus returns to the list so the arrow keys work again. */
  private leaveNaming(): void {
    this.naming = false; this.startAt = undefined; this.renaming = undefined; this.nameInput.set_value("");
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
    if (reason === undefined) this.leaveNaming(); else this.note = reason;
  }

  /** Creates the named branch (at the remembered commit, else from HEAD) and switches to it; a start commit with tracked changes keeps the row and shows the reason; an empty name closes the row, and a name git rejects stays in the row with git's message. */
  private create(cx: Context): void {
    if (this.renaming !== undefined) { this.rename(this.renaming, cx); return; }
    const name = this.nameInput.value();
    if (!name.trim()) { this.closeNaming(cx); return; }
    if (this.root === null || !this.idle()) return;
    const plan = createPlan(name);
    if (plan.kind === "refused") { this.note = plan.message; cx.notify(); return; }
    if (plan.kind !== "run") return;
    const root = this.root, on = this.on, context = this.context, start = this.startAt;
    this.busy = true; this.note = null;
    cx.spawn(async cx => {
      try {
        const blocked = await makeBranch(root, on, name, plan.steps, start);
        if (key() === context) this.endNaming(blocked);
      } catch (e) { if (key() === context) this.note = `Cannot create the branch: ${String(e)}`; }
      finally { this.busy = false; this.refresh(cx); cx.notify(); }
    });
    cx.notify();
  }

  private toggle(id: string, cx: Context): void {
    try { setShared(FOLDED_KEY, id === "graph" ? toggleGraph(shared(FOLDED_KEY)) : toggleFolded(shared(FOLDED_KEY), id)); }
    catch (e) { this.note = `Cannot keep the folded state: ${String(e)}`; }
    if ((id === "graph" || id === "commits") && !this.isFolded(id)) this.refresh(cx);
    cx.notify();
  }

  private isFolded(id: string): boolean {
    return id === "graph" ? graphFolded(shared(FOLDED_KEY)) : isFolded(shared(FOLDED_KEY), id);
  }

  /** A 22px icon button: its glyph, accessible label and tooltip, dimmed and inert when `enabled` is false. */
  private iconButton(id: string, glyph: string, label: string, enabled: boolean, onClick: (cx: Context) => void, t: Colors) {
    return div().id(id).w(22).h(22).flex_none().flex().items_center().justify_center().rounded(5).when(enabled, el => el.cursor_pointer().hover(s => s.bg(t["hover"]!))).text_color(enabled ? t["muted"]! : t["dim"]!)
      .accessibility_label(label).tooltip(label).on_click((_e, cx) => { if (enabled) onClick(cx); }).child(glyph);
  }

  /** The stage button of a Changes row and the unstage button of a Staged Changes row; a Merge Changes row has none. */
  private rowButton(section: Section, path: string, t: Colors) {
    const id = `${section}-${path}`;
    if (section === "changes") return this.iconButton(`stage-${id}`, "+", "Stage changes", true, cx => this.change("stage", (root, on) => stageFiles(exec, root, on, [path]), cx), t);
    if (section === "staged") return this.iconButton(`unstage-${id}`, "−", "Unstage changes", true, cx => this.change("unstage", (root, on) => unstageFiles(exec, root, on, [path]), cx), t);
    return undefined;
  }

  /** The stage-all button of the Changes header and the unstage-all button of the Staged Changes header; Merge Changes has none. */
  private sectionButton(section: Section, t: Colors) {
    if (section === "changes") return this.iconButton("stage-all", "+", "Stage all changes", this.changes.length > 0, cx => this.stageEverything(cx), t);
    if (section === "staged") return this.iconButton("unstage-all", "−", "Unstage all changes", true, cx => {
      const paths = this.staged.map(f => f.path);
      this.change("unstage", (root, on) => unstageFiles(exec, root, on, paths), cx);
    }, t);
    return undefined;
  }

  /** The Changes header's "+": stages by the plan for the list as shown now, which also covers files past the list's limit. */
  private stageEverything(cx: Context): void {
    const plan = stageAllPlan({ changes: this.changes, conflicted: this.conflicted, limited: this.limited });
    if (plan.kind === "everything") this.change("stage", (root, on) => stageAll(exec, root, on), cx);
    else if (plan.paths.length > 0) this.change("stage", async (root, on) => { await stageFiles(exec, root, on, plan.paths); return plan.note; }, cx);
  }

  /** Runs the stage or unstage operation on the repository shown at the click, then refreshes; a refusal shows in the note ("Cannot stage: …"), and so does the note the operation returns. */
  private change(verb: "stage" | "unstage", operation: (root: string, on: string | null) => Promise<string | void>, cx: Context): void {
    if (this.root === null || !this.idle()) return;
    const { root, on, context } = this;
    this.busy = true; this.note = null;
    cx.spawn(async cx => {
      try { const note = await operation(root, on); if (note !== undefined && key() === context) this.note = note; }
      catch (e) { if (key() === context) this.note = `Cannot ${verb}: ${String(e)}`; }
      finally { this.busy = false; this.refresh(cx); cx.notify(); }
    });
    cx.notify();
  }

  private row(section: Section, f: FileChange, t: Colors) {
    const parts = f.path.split("/"), name = parts.pop(), selection = selectionKey(section, f.path), entry = { key: selection, section, path: f.path };
    const button = this.hovered === selection || this.selected === selection ?this.rowButton(section, f.path, t) : undefined;
    return h_flex().id(`change-${selection}`).h(28).flex_none().px(8).gap(4).items_center().rounded(7).when(this.selected === selection, el => el.bg(t["selected"]!)).hover(s => s.bg(t["hover"]!))
      .on_hover((over, cx) => { const next = over ? selection : this.hovered === selection ? null : this.hovered; if (next !== this.hovered) { this.hovered = next; cx.notify(); } })
      .child(h_flex().id(`open-${selection}`).flex_1().min_w(0).h_full().gap(8).items_center().cursor_pointer().on_click((_e, cx) => { this.handle.focus(); this.show(entry, cx); })
        .child(div().w(14).text_size(11).text_color(statColor(f.status, t)).child(f.status))
        .child(h_flex().flex_1().min_w(0).child(div().text_color(t["dim"]!).truncate().child(parts.length ? parts.join("/") + "/" : "")).child(div().max_w(260).min_w(0).truncate().child(name ?? "")))
        .when(f.add > 0, el => el.child(figure(`+${f.add}`, t["ansi2"]!))).when(f.del > 0, el => el.child(figure(`−${f.del}`, t["ansi1"]!))))
      .when(button !== undefined, el => el.child(button!));
  }

  /** One section of the changes list: its fold header with its stage-all or unstage-all button, then its rows. */
  private changeSection(section: Section, t: Colors) {
    const extra = this.sectionButton(section, t), files = this.filesOf(section);
    return [this.fold(section, SECTION_TITLES[section], files.length, t, 8, extra)]
      .concat(this.isFolded(section) ? [] : files.map(f => this.row(section, f, t)));
  }

  /** The header row of a section or folder: a fold arrow, the title and its count, with `extra` at the right edge. */
  private fold(id: string, title: string, count: number, t: Colors, indent: number, extra?: ReturnType<typeof div>) {
    const folded = this.isFolded(id);
    return h_flex().flex_none().h(26).items_center().pl(indent).pr(8).gap(4)
      .child(h_flex().id(`fold-${id}`).flex_1().min_w(0).h_full().items_center().gap(6).cursor_pointer().on_click((_e, cx) => { this.handle.focus(); this.toggle(id, cx); })
        .child(div().w(12).text_size(10).text_color(t["muted"]!).child(folded ? "▸" : "▾"))
        .child(div().font_semibold().truncate().child(title))
        .child(div().text_size(10).text_color(t["muted"]!).child(String(count))))
      .when(extra !== undefined, el => el.child(extra!));
  }

  private branchRow({ label, branch }: Labeled, indent: number, t: Colors) {
    const id = branch.remote === undefined ? `local-${branch.name}` : `remote-${branch.name}`, counts = rowCounts(branch);
    return h_flex().id(`branch-${id}`).h(26).flex_none().pl(indent).pr(8).gap(6).items_center().rounded(7).cursor_pointer().hover(s => s.bg(t["hover"]!))
      .on_click((_e, cx) => { this.handle.focus(); this.pick(branch, cx); })
      .on_mouse_down("right", () => this.openMenu({ kind: "branch", name: branch.name, ...branch.remote === undefined ? {} : { remote: branch.remote } }, branchMenu(branch, this.branches.some(b => b.current))))
      .child(div().w(10).text_size(10).text_color(t["accent"]!).child(branch.current ? "●" : ""))
      .child(div().flex_1().min_w(0).truncate().when(branch.current, el => el.font_semibold()).child(label))
      .when(Boolean(counts), el => el.child(div().flex_none().text_size(11).text_color(t["dim"]!).child(counts)));
  }

  private folder(id: string, name: string, entries: Labeled[], indent: number, t: Colors) {
    return [this.fold(id, `${name}/`, entries.length, t, indent)]
      .concat(isFolded(shared(FOLDED_KEY), id) ? [] : entries.map(e => this.branchRow(e, indent + 18, t)));
  }

  /** The label of the name row: the commit the branch starts at, none for a branch from HEAD. */
  private nameLabel(): string | undefined {
    if (this.renaming !== undefined) return `Rename ${this.renaming}`;
    return this.startAt === undefined ? undefined : `Branch at ${shortSha(this.startAt)}`;
  }

  /** An input row; `label` names what the input creates, drawn before it. */
  private inputRow(id: string, input: InputState, t: Colors, label?: string) {
    return h_flex().flex_none().h(30).px(8).gap(6).items_center()
      .when(label !== undefined, el => el.child(div().flex_none().text_size(11).text_color(t["dim"]!).child(label ?? "")))
      .child(div().id(id).flex_1().min_w(0).h(26).px(8).flex().items_center().rounded(6).border_1().border_color(t["accent"]!).cursor_text().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Input.new(input).h_full().text_size(12).text_color(t["foreground"]!)));
  }

  private branchesSection(t: Colors) {
    const { top, folders, remotes } = groupBranches(this.branches), open = !isFolded(shared(FOLDED_KEY), "branches");
    const add = div().id("branch-add").w(22).h(22).flex().items_center().justify_center().rounded(5).cursor_pointer().hover(s => s.bg(t["hover"]!)).text_color(t["muted"]!)
      .on_click((_e, cx) => this.openNaming(cx)).child("+");
    const remoteOpen = open && remotes.length > 0 && !isFolded(shared(FOLDED_KEY), "branches/remote:");
    return [this.fold("branches", "Branches", this.branches.length, t, 8, add)]
      .concat(open && this.naming ? [this.inputRow("branch-name", this.nameInput, t, this.nameLabel())] : [])
      .concat(open ? top.map(b => this.branchRow({ label: b.name, branch: b }, 26, t)) : [])
      .concat(open ? folders.flatMap(f => this.folder(`branches/${f.name}`, f.name, f.branches, 26, t)) : [])
      .concat(open && remotes.length ? [this.fold("branches/remote:", "Remotes", remotes.reduce((n, r) => n + r.branches.length, 0), t, 26)] : [])
      .concat(remoteOpen ? remotes.flatMap(r => this.folder(`branches/remote:${r.name}`, r.name, r.branches, 44, t)) : []);
  }

  private stashRow(s: Stash, t: Colors) {
    return h_flex().id(`stash-${s.sha}`).h(26).flex_none().pl(26).pr(8).gap(6).items_center().rounded(7).hover(r => r.bg(t["hover"]!))
      .on_mouse_down("right", () => this.openMenu({ kind: "stash", sha: s.sha }, stashMenu()))
      .child(div().flex_1().min_w(0).truncate().child(s.message))
      .child(div().flex_none().text_size(11).text_color(t["dim"]!).child(s.age));
  }

  private stashesSection(t: Colors) {
    const open = !isFolded(shared(FOLDED_KEY), "stashes"), available = this.everyChange().length > 0;
    const add = div().id("stash-add").w(22).h(22).flex().items_center().justify_center().rounded(5).when(available, el => el.cursor_pointer().hover(s => s.bg(t["hover"]!))).text_color(available ? t["muted"]! : t["dim"]!)
      .accessibility_label("Stash changes").tooltip("Stash changes").on_click((_e, cx) => this.openStashing(cx)).child("+");
    return [this.fold("stashes", "Stashes", this.stashes.length, t, 8, add)]
      .concat(open && this.stashing ? [this.inputRow("stash-message", this.stashInput, t)] : [])
      .concat(open ? this.stashes.map(s => this.stashRow(s, t)) : []);
  }

  private worktreeRow(w: Worktree, t: Colors) {
    return h_flex().id(`worktree-${w.path}`).h(26).flex_none().pl(26).pr(8).gap(6).items_center().rounded(7).cursor_pointer().hover(s => s.bg(t["hover"]!))
      .on_click((_e, cx) => { this.handle.focus(); this.openWorktree(w, cx); })
      .on_mouse_down("right", () => this.openMenu({ kind: "worktree", path: w.path }, worktreeMenu(w)))
      .child(div().flex_none().max_w(200).min_w(0).truncate().when(w.current, el => el.font_semibold()).child(baseName(w.path)))
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t["dim"]!).child(worktreeLabel(w)))
      .children(worktreeMarkers(w).map(m => div().flex_none().text_size(m === "●" ? 10 : 11).text_color(m === "●" ? t["accent"]! : t["muted"]!).child(m)));
  }

  private worktreesSection(t: Colors) {
    const add = div().id("worktree-add").w(22).h(22).flex().items_center().justify_center().rounded(5).cursor_pointer().hover(s => s.bg(t["hover"]!)).text_color(t["muted"]!)
      .accessibility_label("New worktree").tooltip("New worktree").on_click((_e, cx) => this.addWorktree(cx)).child("+");
    return [this.fold("worktrees", "Worktrees", this.worktrees.length, t, 8, add)]
      .concat(isFolded(shared(FOLDED_KEY), "worktrees") ? [] : this.worktrees.map(w => this.worktreeRow(w, t)));
  }

  /** Asks for one more page of the history: the refresh that follows reads every page in one git call, and the lanes are laid out over the whole list. */
  private loadMore(cx: Context): void {
    if (this.root === null || !this.idle()) return;
    this.graphPages += 1; this.note = null;
    this.refresh(cx);
    cx.notify();
  }

  /** Asks for one more page of the current branch's history; the refresh that follows reads every page in one git call. */
  private loadMoreCommits(cx: Context): void {
    if (this.root === null || !this.idle()) return;
    this.commitPages += 1; this.note = null;
    this.refresh(cx);
    cx.notify();
  }

  private commitRow(commit: BranchCommit, group: string, indent: number, t: Colors) {
    return h_flex().id(`commit-${group}-${commit.sha}`).h(26).flex_none().pl(indent).pr(8).gap(8).items_center().rounded(7).hover(s => s.bg(t["hover"]!))
      .on_mouse_down("right", () => this.openMenu({ kind: "commit", sha: commit.sha }, commitMenu(commit.sha)))
      .child(div().flex_1().min_w(0).truncate().child(commit.subject))
      .child(div().flex_none().text_size(11).text_color(t["muted"]!).child(commit.short))
      .child(div().flex_none().max_w(160).min_w(0).truncate().text_size(11).text_color(t["dim"]!).child(`${commit.author} · ${commit.age}`));
  }

  /** The Commits section: Outgoing and Incoming subgroups (only with commits in them), then the history rows and "Load more". */
  private commitsSection(t: Colors) {
    const open = !this.isFolded("commits"), { outgoing, incoming, history, more } = this.branchCommits;
    const current = this.branches.find(b => b.current);
    const notShown = (id: string, count: number, shown: number) => {
      const text = moreNotShown(count, shown);
      return text === undefined ? [] : [div().id(`commits-${id}-more`).h(22).flex_none().pl(44).flex().items_center().text_size(11).text_color(t["dim"]!).child(text)];
    };
    const group = (id: string, title: string, count: number, commits: BranchCommit[]) => commits.length === 0 ? [] : [this.fold(`commits-${id}`, title, count, t, 18)]
      .concat(this.isFolded(`commits-${id}`) ? [] : [...commits.map(c => this.commitRow(c, id, 44, t)), ...notShown(id, count, commits.length)]);
    const loadMore = div().id("commits-more").h(26).flex_none().px(8).flex().items_center().rounded(7).text_size(11).text_color(t["muted"]!)
      .when(this.idle(), el => el.cursor_pointer().hover(s => s.bg(t["hover"]!))).on_click((_e, cx) => this.loadMoreCommits(cx)).child(`Load more (${COMMITS_PAGE})`);
    return [this.fold("commits", "Commits", open ? history.length : 0, t, 8)]
      .concat(open ? group("outgoing", "Outgoing", current?.ahead ?? 0, outgoing) : [])
      .concat(open ? group("incoming", "Incoming", current?.behind ?? 0, incoming) : [])
      .concat(open ? history.map(c => this.commitRow(c, "history", 26, t)) : [])
      .concat(open && more ? [loadMore] : []);
  }

  /** A 2px bar or join of the graph cell, in the theme color the lane was given. */
  private lane(left: number, top: number, width: number, height: number, color: string, t: Colors) {
    return div().absolute().left(left).top(top).w(width).h(height).bg(t[color] ?? t["foreground"]!);
  }

  /** The graph cell of a row: the lanes entering above the middle, the ones leaving below it, a join at the middle where a lane changes column, and the node. */
  private graphCell(row: Row, t: Colors) {
    const middle = GRAPH_ROW / 2;
    const bars = [
      ...row.top.map(b => this.lane(b.column * GRAPH_LANE + GRAPH_LANE / 2 - 1, 0, 2, middle, b.color, t)),
      ...row.bottom.map(b => this.lane(b.column * GRAPH_LANE + GRAPH_LANE / 2 - 1, middle, 2, middle, b.color, t)),
      ...row.joins.map(j => this.lane(Math.min(j.from, j.to) * GRAPH_LANE + GRAPH_LANE / 2 - 1, middle - 1, Math.abs(j.to - j.from) * GRAPH_LANE + 2, 2, j.color, t)),
    ];
    const dot = div().absolute().left(row.node * GRAPH_LANE + GRAPH_LANE / 2 - 4).top(middle - 4).w(8).h(8).rounded_full().bg(row.head ? t["accent"]! : t[row.nodeColor] ?? t["foreground"]!);
    return div().relative().flex_none().w(this.graphWidth * GRAPH_LANE).h(GRAPH_ROW).children(bars).child(dot);
  }

  private graphRow(row: Row, t: Colors) {
    const { commit } = row;
    return h_flex().id(`graph-${commit.sha}`).h(GRAPH_ROW).flex_none().px(8).gap(8).items_center().hover(s => s.bg(t["hover"]!))
      .on_mouse_down("right", () => this.openMenu({ kind: "commit", sha: commit.sha }, commitMenu(commit.sha)))
      .child(this.graphCell(row, t))
      .child(div().flex_1().min_w(0).truncate().child(commit.subject))
      .children(commit.labels.map(l => div().flex_none().max_w(120).min_w(0).truncate().px(5).rounded(7).bg(t["raised"]!).text_size(10)
        .text_color(l.kind === "head" ? t["accent"]! : l.kind === "tag" ? t["ansi3"]! : l.kind === "remote" ? t["muted"]! : t["foreground"]!).child(l.name)))
      .child(div().flex_none().max_w(160).min_w(0).truncate().text_size(11).text_color(t["dim"]!).child(`${commit.author} · ${commit.age}`));
  }

  private graphSection(t: Colors) {
    const open = !this.isFolded("graph");
    const more = div().id("graph-more").h(26).flex_none().px(8).flex().items_center().rounded(7).text_size(11).text_color(t["muted"]!)
      .when(this.idle(), el => el.cursor_pointer().hover(s => s.bg(t["hover"]!))).on_click((_e, cx) => this.loadMore(cx)).child(`Load more (${PAGE})`);
    return [this.fold("graph", "Graph", open ? this.commits.length : 0, t, 8)]
      .concat(open ? this.rows.map(r => this.graphRow(r, t)) : [])
      .concat(open && hasMore(this.commits.length, this.graphPages) ? [more] : []);
  }

  /** The changed files in their own scrolling column. */
  private list(t: Colors) {
    const open = !isFolded(shared(FOLDED_KEY), "changes");
    return v_flex().id("changes-list").flex_1().min_h(0).overflow_y_scrollbar().p(6)
      .children(this.drawnSections().flatMap(s => this.changeSection(s, t)))
      .when(open && !this.changes.length, el => el.child(div().p(8).text_color(t["dim"]!).child(this.emptyText())));
  }

  /** The text of an empty Changes section: the full empty message when nothing is listed anywhere, else that no changes are unstaged. */
  private emptyText(): string {
    return emptyChangesText({ staged: this.staged, changes: this.changes, conflicts: this.conflicts }) === "unstaged"
      ? "No unstaged changes"
      : emptyMessage({ error: this.error, loading: this.loading, root: this.root });

  }

  /** Branches, Commits, Stashes, Worktrees and Graph in their own scrolling column. */
  private sections(t: Colors) {
    return v_flex().id("changes-sections").size_full().min_h(0).overflow_y_scrollbar().p(6)
      .children(this.branchesSection(t))
      .children(this.commitsSection(t))
      .children(this.stashesSection(t))
      .children(this.worktreesSection(t))
      .children(this.graphSection(t));
  }

  /** The files and the commit box above a draggable divider, the sections below it; the lower height is kept in the shared key. */
  private split(t: Colors) {
    const upper = v_flex().size_full().min_h(0)
      .child(this.list(t))
      .when(this.limited, el => el.child(div().px(12).py(4).text_size(11).text_color(t["dim"]!).child("Showing the first 1,000 changed files")))
      .when(Boolean(this.note), el => el.child(div().px(10).pb(8).text_size(11).text_color(t["ansi1"]!).child(this.note ?? "")))
      .child(this.commitBox(t));
    // The divider group's own height bounds the lower panel; the header and branch line above it are not the group's to share.
    return v_flex().id("changes-split-frame").flex_1().min_h(0)
      .on_size_change((size, cx) => { if (size.height !== this.viewHeight) { this.viewHeight = size.height; cx.notify(); } })
      .child(v_resizable("changes-split").size_full()
        .on_resize(sizes => { const lower = sizes[1]; if (lower !== undefined) setShared(SPLIT_KEY, lower); })
        .child(resizable_panel().size_range(160).child(upper))
        .child(resizable_panel().size(lowerPanelSize(shared(SPLIT_KEY), this.viewHeight)).size_range(100).child(this.sections(t))));
  }

  private branchLine(t: Colors) {
    const current = this.branches.find(b => b.current);
    if (this.head === undefined) return [];
    const counts = current === undefined ? "" : rowCounts(current);
    return [h_flex().id("branch-line").h(28).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t["border"]!)
      .child(div().font_semibold().truncate().min_w(0).child(this.head))
      .when(this.progress !== undefined, el => el.child(this.progressChip(this.progress!, t)))
      .when(Boolean(counts), el => el.child(div().flex_none().text_size(11).text_color(t["muted"]!).child(counts)))
      .child(div().flex_1())
      .children(current === undefined ? [] : SYNC_BUTTONS.map(b => this.syncButton(b, t)))];
  }

  private progressChip(kind: Progress, t: Colors) {
    const { label, tooltip } = progressChip(kind);
    return div().id("branch-progress").flex_none().px(6).h(18).flex().items_center().rounded(9).bg(t["raised"]!).text_size(11).text_color(t["ansi1"]!)
      .tooltip(tooltip).child(label);
  }

  private syncButton({ kind, icon, label, busy }: (typeof SYNC_BUTTONS)[number], t: Colors) {
    const running = this.syncing === kind, enabled = this.idle();
    return div().id(`sync-${kind}`).w(26).h(26).flex_none().flex().items_center().justify_center().rounded(6)
      .bg(running ? t["raised"]! : t["background"]!).text_size(14).text_color(running ? t["accent"]! : enabled ? t["foreground"]! : t["dim"]!)
      .accessibility_label(label).tooltip(running ? busy : label).disabled(!enabled).when(enabled, el => el.cursor_pointer().hover(s => s.opacity(0.7)))
      .on_click((_e, cx) => this.sync(kind, cx)).child(icon);
  }

  private commitBox(t: Colors) {
    const enabled = this.ready();
    return h_flex().flex_none().p(10).gap(8).border_t(1).border_color(t["border"]!)
      .child(div().id("commit-message").flex_1().min_w(0).h(32).px(10).flex().items_center().rounded(8).border_1().border_color(this.typing ? t["accent"]! : t["border"]!).cursor_text().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Input.new(this.input).h_full().text_size(12).text_color(t["foreground"]!)))
      .child(div().id("commit").h(32).px(14).flex().items_center().rounded(8).bg(enabled ? t["solid"]! : t["raised"]!).text_color(enabled ? t["solid_foreground"]! : t["dim"]!).text_size(12).when(enabled, el => el.cursor_pointer()).on_click((_e, cx) => this.commit(cx)).child(this.committing ? "Committing…" : "Commit"));
  }

  /** Closes the branch-name or stash-message row whose input has focus; false when neither has it. */
  private leaveInputRow(cx: Context): boolean {
    if (this.nameFocused) this.closeNaming(cx);
    else if (this.stashFocused) this.closeStashing(cx);
    else return false;
    cx.stop_propagation();
    return true;
  }

  /** Escape leaves the commit box; while not typing, a plain up or down arrow selects the previous and next file. */
  private key_down(e: { key: string; keystroke: string }, cx: Context): void {
    if (e.key === "escape" && this.leaveInputRow(cx)) return;
    if (this.typing) {
      if (e.key !== "escape") return;
      this.typing = false; this.handle.focus(); cx.stop_propagation(); cx.notify();
      return;
    }
    if (this.nameFocused || this.stashFocused) return;
    if (e.keystroke === "space") { this.toggleSelected(cx); return; }
    this.moveSelection(arrowDirection(e.keystroke), cx);
  }

  /** Space: stages the selected Changes row or unstages the selected Staged Changes row; a conflict, no selection or a folded section does nothing. */
  private toggleSelected(cx: Context): void {
    const toggle = toggleOf(this.selected ?? undefined);
    if (toggle === undefined || this.root === null || this.isFolded(toggle.kind === "stage" ? "changes" : "staged")) return;
    this.change(toggle.kind, (root, on) => (toggle.kind === "stage" ? stageFiles : unstageFiles)(exec, root, on, [toggle.path]), cx);
    cx.stop_propagation();
  }

  private moveSelection(direction: "up" | "down" | undefined, cx: Context): void {
    if (direction === undefined) return;
    const entries = this.entries(true), key = nextSelection(entries.map(e => e.key), this.selected ?? undefined, direction);
    const entry = entries.find(e => e.key === key);
    if (entry !== undefined) this.show(entry, cx);
    cx.stop_propagation();
  }

  override render(cx: Context) {
    if (key() !== this.context) this.refresh(cx);
    this.takeRequest(cx);
    this.takePick(cx);
    const t = colorsOf(theme());
    return v_flex().id("changes").size_full().min_h(0).rounded(10).overflow_hidden().bg(t["background"]!).border_1().border_color(t["border"]!).text_color(t["foreground"]!).text_size(13).track_focus(this.handle)
      .on_key_down((e, cx) => this.key_down(e, cx))
      .child(header(this.everyChange(), t))
      .children(this.branchLine(t))
      .child(this.split(t));
  }
}

/** The confirmation dialog: it only records the confirmed action in the shared key and closes, because Herdr cancels a closed overlay's tasks and the Changes view runs it. */
class Confirm extends View {
  private ask!: ConfirmProps;
  private done = false;
  private handle!: FocusHandle;

  override init(p: unknown, cx: AsyncContext): void {
    const given = parseConfirmProps(props() ?? p);
    if (given !== undefined) this.ask = given;
    this.handle = cx.focus_handle();
    this.handle.focus();
    cx.timer.after(600, () => this.handle.focus());
  }

  private dismiss(): void {
    closeOverlay(props().overlay);
  }

  private accept(action: Action = this.ask.action): void {
    if (this.done) return;
    this.done = true;
    setShared(CONFIRMED_KEY, { seq: nextSeq(shared(CONFIRMED_KEY)), action });
    this.dismiss();
  }

  override render() {
    const t = colorsOf(theme());
    if (this.ask === undefined) return div().p(18).child("editor-changes: the confirmation has no action");
    const button = (id: string, text: string, color: Hex | undefined, action: () => void) => h_flex().id(id).h(32).px(14).items_center().rounded(8)
      .border_1().border_color(color ?? t["input"]!).bg(color ?? t["raised"]!).text_color(color === undefined ? t["foreground"]! : t["solid_foreground"]!)
      .text_size(12.5).font_medium().cursor_pointer().hover(s => s.opacity(0.88)).on_click(action).child(text);
    return v_flex().id("confirm").track_focus(this.handle).on_key_down((e, cx) => {
      if (e.key === "escape") { this.dismiss(); cx.stop_propagation(); }
      else if (e.key === "enter") { this.accept(); cx.stop_propagation(); }
    })
      .w_full().h_full().p(18).bg(t["popover"]!).text_color(t["foreground"]!)
      .child(div().text_size(15).font_semibold().child(this.ask.title))
      .child(div().pt(10).text_size(12.5).text_color(t["dim"]!).child(this.ask.body))
      .child(div().flex_1())
      .child(h_flex().pt(12).gap(8).justify_end()
        .child(button("confirm-cancel", "Cancel", undefined, () => this.dismiss()))
        .when(this.ask.extra !== undefined, el => el.child(button("confirm-extra", this.ask.extra!.label, undefined, () => this.accept(this.ask.extra!.action))))
        .child(button("confirm-accept", this.ask.confirm, this.ask.tone === "danger" ? t["ansi1"]! : t["solid"]!, () => this.accept())));
  }
}

/** The right-click menu of a row: its items only record the chosen one in the shared key and close, because the Changes view runs it; Escape closes without a choice. */
class Menu extends View {
  private menu!: MenuProps;
  private done = false;
  private handle!: FocusHandle;

  override init(p: unknown, cx: AsyncContext): void {
    const given = parseMenuProps(props() ?? p);
    if (given !== undefined) this.menu = given;
    this.handle = cx.focus_handle();
    this.handle.focus();
    cx.timer.after(600, () => this.handle.focus());
  }

  private dismiss(): void {
    closeOverlay(props().overlay);
  }

  private choose(item: string): void {
    if (this.done) return;
    this.done = true;
    const { root, on, target } = this.menu;
    setShared(PICKED_KEY, { seq: nextSeq(shared(PICKED_KEY)), pick: { root, on, target, item } });
    this.dismiss();
  }

  override render() {
    const t = colorsOf(theme());
    if (this.menu === undefined) return div().p(18).child("editor-changes: the menu has no row");
    return v_flex().id("menu").track_focus(this.handle).on_key_down((e, cx) => { if (e.key === "escape") { this.dismiss(); cx.stop_propagation(); } })
      .w_full().h_full().p(8).gap(2).bg(t["popover"]!).text_color(t["foreground"]!).text_size(12.5)
      .children(this.menu.items.map(item => h_flex().id(`menu-${item.id}`).h(32).flex_none().px(10).items_center().rounded(7).cursor_pointer().hover(s => s.bg(t["hover"]!))
        .text_color(item.tone === "danger" ? t["ansi1"]! : t["foreground"]!).on_click(() => this.choose(item.id)).child(item.label)));
  }
}

/** The Changes view, or the confirmation dialog or a row's menu when an overlay opens the mod with that role. */
export default class Router extends View {
  private role!: View;

  override init(p: unknown, cx: AsyncContext): void {
    const given = props() ?? p;
    this.role = given?.role === "confirm" ? new Confirm() : given?.role === "menu" ? new Menu() : new Changes();
    this.role.init?.(given, cx);
  }

  override render(cx: Context) {
    return this.role.render(cx);
  }
}
