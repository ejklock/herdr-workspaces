// The focused pane's repository: the current branch, the changed files with a commit box above a draggable divider (its lower panel, whose height is remembered, scrolls the Branches, Stashes, Worktrees and Graph sections); a click on a file shows it in the diff pane, a click on a branch switches to it, the branch row's buttons fetch, pull and push, a folding Stashes section lists the stashes ("+" stashes every pending change), a folding Worktrees section lists the repository's worktrees (a click shows or opens a space in one, "+" opens Herdr's worktree dialog), and a Graph section, folded at first and read only while open, draws the history with its lanes, ref labels and author, 200 commits at a time ("Load more"). A right-click on a branch, stash, worktree or commit opens a popup menu of that row's actions (switch, apply, pop, open, reset and the like, each with a copy of its name, path or SHA; the ones that lose work ask first). With `props().role` of "confirm" the same mod is that confirmation dialog, and with "menu" that popup menu.
import { View, div } from "gpui-kit";
import type { Context, AsyncContext } from "gpui-kit";
import { v_flex, h_flex, v_resizable, resizable_panel, InputState, Input } from "gpui-base";
import type { FocusHandle } from "gpui";
import { spaces, panes, focused, exec, run, shared, setShared, watchFolder, theme, props, openOverlay, closeOverlay } from "herdr";
import { arrowDirection, diffTarget, nextSelection, nextTargets, paneProps, panelLocation, totals, untrackedAdds, renamedKey, TARGETS_KEY, EARLIER_TARGETS_KEY } from "./target.ts";
import { BRANCH_ARGS, DIRTY_ARGS, FOLDED_KEY, createPlan, deletePlan, notFullyMerged, groupBranches, headLabel, isFolded, parseBranches, rowCounts, switchPlan, toggleFolded, unmergedCountArgs, type Branch, type Labeled } from "./branches.ts";
import { CONFIRMED_KEY, deleteProps, forceDeleteProps, forceRemoveWorktreeProps, nextSeq, parseConfirmProps, pendingRequest, publishProps, removeWorktreeProps, resetHardProps, stashDropProps, stashRestoreProps, type Action, type BranchDelete, type BranchPublish, type ConfirmProps, type ResetChoice, type ResetHard, type StashDrop, type StashRestore, type StashTarget, type WorktreeRemove } from "./confirm.ts";
import { NETWORK_TIMEOUT, failureMessage, fetchArgs, parseRemotes, pickRemote, publishArgs, pullArgs, pushArgs } from "./sync.ts";
import { STASH_CHANGED, STASH_LIST_ARGS, indexRefused, parseStashes, sameStash, stashApplyArgs, stashApplyNoIndexArgs, stashDropArgs, stashFilesArgs, stashPopArgs, stashPopNoIndexArgs, stashPushArgs, stashRevArgs, type Stash } from "./stashes.ts";
import { WORKTREE_ARGS, baseName, changedFileCount, changedFilesArgs, hasChanges, parseWorktrees, removable, removeArgs, worktreeAction, worktreeLabel, worktreeMarkers, type Worktree } from "./worktrees.ts";
import { HEAD_MOVED, PAGE, aheadCountArgs, graphArgs, graphFolded, hasMore, headArgs, layoutGraph, parseGraph, resetArgs, safetyStashArgs, sameHead, savableChangesArgs, toggleGraph, currentBranchArgs, type Commit, type ResetMode, type Row } from "./graph.ts";
import { PICKED_KEY, branchMenu, commitMenu, menuProps, parseMenuProps, pendingPick, stashMenu, worktreeMenu, findBranch, menuHeight, type BranchItemId, type CommitItemId, type StashItemId, type WorktreeItemId, type MenuItem, type MenuPick, type MenuProps, type MenuTarget } from "./menus.ts";
import { SPLIT_KEY, lowerPanelSize } from "./split.ts";
import { LIMIT, STATUS_ARGS, addStats, changeList, commitSteps, emptyMessage, numstatArgs, untrackedPaths, type FileChange, type Stat } from "./status.ts";

type Hex = `#${string}`;
type Colors = Record<string, Hex>;
type Location = { cwd: string | null | undefined; on: string | null };
type GitResult = { code: number; stdout: string; stderr: string };
type Loaded = { kind: "stale" } | { kind: "none" } | { kind: "ok"; root: string; files: FileChange[]; limited: boolean; branches: Branch[]; head: string | undefined; worktrees: Worktree[]; stashes: Stash[]; commits: Commit[] | undefined };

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

// Reads write nothing under .git (no index refresh or lock, no fsmonitor cookie):
// the folder watch would see it, and every refresh would start the next one.
const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];

/** The graph cell's lane width and the row height, in px. */
const GRAPH_LANE = 12, GRAPH_ROW = 28;

const statColor = (status: string, t: Colors): Hex => (status === "A" ? t["ansi2"]! : status === "D" || status === "U" ? t["ansi1"]! : t["blocked"]!);

/** The line counts of the tracked files, summed over the count commands that apply (`born` is whether HEAD has a commit); a failing command fails the read. */
async function readStats(git: (args: string[]) => Promise<GitResult>, born: boolean): Promise<Record<string, Stat>> {
  const results: GitResult[] = [];
  for (const args of numstatArgs(born)) results.push(await git(args));
  const stats: Record<string, Stat> = {};
  for (const result of results) {
    if (result.code !== 0) throw new Error(result.stderr);
    addStats(stats, result.stdout);
  }
  return stats;
}

/** The first `pages` pages of the history, without `HEAD` only while it has no commit (`born` is false); none, and no git call, while the Graph section is folded. Any other failure fails the read. */
async function readGraph(git: (args: string[]) => Promise<GitResult>, pages: number, born: boolean): Promise<Commit[] | undefined> {
  if (pages === 0) return undefined;
  const read = await git(graphArgs(pages, born));
  if (read.code !== 0) throw new Error(read.stderr);
  return parseGraph(read.stdout);
}

/** Reads the repository of `cwd`: its changed files with their counts, its branches, its worktrees, its stashes, what HEAD points at and, when `graphPages` is above 0, that many pages of its history. Stale when `current` turns false once the repository is found or at the end. */
async function loadChanges(cwd: string, on: string | null, current: () => boolean, graphPages: number): Promise<Loaded> {
  const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on });
  if (!current()) return { kind: "stale" };
  if (top.code !== 0) return { kind: "none" };
  const root = top.stdout.trim(), git = (args: string[]) => exec("git", [...READ, ...args], { cwd: root, on });
  const status = await git(STATUS_ARGS);
  if (status.code !== 0) throw new Error(status.stderr);
  const born = (await git(headArgs())).code === 0;
  const stats = await readStats(git, born);
  const refs = await git(BRANCH_ARGS);
  if (refs.code !== 0) throw new Error(refs.stderr);
  const branches = parseBranches(refs.stdout);
  const trees = await git(WORKTREE_ARGS);
  if (trees.code !== 0) throw new Error(trees.stderr);
  const stashed = await git(STASH_LIST_ARGS);
  if (stashed.code !== 0) throw new Error(stashed.stderr);
  const commits = await readGraph(git, graphPages, born);
  const sha = branches.some(b => b.current) ? undefined : await git(["rev-parse", "--short", "HEAD"]);
  const adds = await untrackedAdds(exec, root, untrackedPaths(status.stdout, LIMIT), on);
  if (!current()) return { kind: "stale" };
  return { kind: "ok", root, branches, worktrees: parseWorktrees(trees.stdout, root), stashes: parseStashes(stashed.stdout), commits, head: headLabel(branches, sha?.code === 0 ? sha.stdout.trim() : undefined), ...changeList(status.stdout, stats, adds, LIMIT) };
}

/** Runs the git steps in the repository root in git's C locale, so its refusals read the same everywhere, and with `GIT_TERMINAL_PROMPT=0`, so git fails instead of waiting for a password nobody can type; stops at the first that fails, with its message. `timeout` is exec's, in milliseconds. */
async function runGit(root: string, on: string | null, steps: string[][], options: { timeout?: number } = {}): Promise<void> {
  for (const args of steps) {
    const r = await exec("env", ["LC_ALL=C", "GIT_TERMINAL_PROMPT=0", "git", ...args], { cwd: root, on, ...options });
    if (r.code !== 0) throw new Error(failureMessage(r));
  }
}

/** Switches to the branch unless a tracked file has changes; returns the reason when it did not run. */
async function switchBranch(root: string, on: string | null, branch: Branch, branches: readonly Branch[]): Promise<string | undefined> {
  const status = await exec("git", [...READ, ...DIRTY_ARGS], { cwd: root, on });
  if (status.code !== 0) throw new Error(status.stderr.trim());
  const plan = switchPlan(status.stdout, branch, branches);
  if (plan.kind === "run") await runGit(root, on, plan.steps);
  return plan.kind === "blocked" ? plan.message : undefined;
}

/** Deletes the branch; when git refuses an unmerged one, returns the dialog that asks before forcing it. */
async function deleteBranch(action: BranchDelete, current: string | undefined): Promise<ConfirmProps | undefined> {
  const { root, on, name, force } = action;
  try { await runGit(root, on, [deletePlan(name, force)]); return undefined; }
  catch (e) {
    if (force || !notFullyMerged(String(e))) throw e;
  }
  const counted = await exec("git", [...READ, ...unmergedCountArgs(name)], { cwd: root, on });
  if (counted.code !== 0) throw new Error(counted.stderr.trim());
  return forceDeleteProps({ root, on, name }, Number(counted.stdout.trim()), current);
}

/** What the three branch row buttons run. */
type Sync = "fetch" | "pull" | "push";
const SYNC_BUTTONS: readonly { kind: Sync; icon: string; label: string; busy: string }[] = [
  { kind: "fetch", icon: "⟳", label: "Fetch", busy: "Fetching…" },
  { kind: "pull", icon: "⇣", label: "Pull", busy: "Pulling…" },
  { kind: "push", icon: "⇡", label: "Push", busy: "Pushing…" },
];

/** Pushes the branch to its upstream; one with none returns the dialog that asks before publishing it, and throws when no remote fits. */
async function pushBranch(root: string, on: string | null, branch: Branch): Promise<ConfirmProps<BranchPublish> | undefined> {
  if (branch.upstream !== undefined) { await runGit(root, on, [pushArgs()], { timeout: NETWORK_TIMEOUT }); return undefined; }
  const listed = await exec("git", [...READ, "remote"], { cwd: root, on });
  if (listed.code !== 0) throw new Error(listed.stderr.trim());
  const remote = pickRemote(parseRemotes(listed.stdout));
  if (remote === undefined) throw new Error("No remote to publish to");
  return publishProps({ root, on, branch: branch.name, remote });
}

/** Removes the worktree; when git refuses one with changes, returns the dialog that asks before forcing it, counting the files that would be lost. */
async function removeWorktree(action: WorktreeRemove): Promise<ConfirmProps | undefined> {
  const { root, on, path, force } = action;
  try { await runGit(root, on, [removeArgs(path, force)]); return undefined; }
  catch (e) {
    if (force || !hasChanges(String(e))) throw e;
  }
  const status = await exec("git", changedFilesArgs(READ, path), { cwd: root, on });
  if (status.code !== 0) throw new Error(status.stderr.trim());
  return forceRemoveWorktreeProps({ root, on, path }, changedFileCount(status.stdout));
}

/** A stash that is no longer at the position the list read it. */
class StashChanged extends Error {
  constructor() { super(STASH_CHANGED); }
}

/** HEAD is no longer the commit the hard-reset dialog counted against. */
class HeadMoved extends Error {
  constructor() { super(HEAD_MOVED); }
}

/** The note for a failed action: the plain stash-changed or branch-moved text, else the action's name with git's message. */
const noteOf = (what: string, e: unknown): string => (e instanceof StashChanged ? STASH_CHANGED : e instanceof HeadMoved ? HEAD_MOVED : `${what}: ${String(e)}`);

/** Runs one read-only git command in the repository root and returns its output; a failure throws git's message. */
async function readGit(root: string, on: string | null, args: string[]): Promise<string> {
  const r = await exec("git", [...READ, ...args], { cwd: root, on });
  if (r.code !== 0) throw new Error(r.stderr.trim());
  return r.stdout;
}

/** Resets without a dialog for a soft or mixed choice; a hard choice returns the dialog that names the commits that leave and the files the safety stash saves. */
async function resetTo({ root, on, sha, mode }: ResetChoice): Promise<ConfirmProps | undefined> {
  if (mode !== "hard") { await runGit(root, on, [resetArgs(mode, sha)]); return undefined; }
  const head = (await readGit(root, on, headArgs())).trim();
  const commits = Number((await readGit(root, on, aheadCountArgs(sha))).trim());
  const saved = changedFileCount(await readGit(root, on, savableChangesArgs()));
  const detached = (await readGit(root, on, currentBranchArgs())).trim() === "";
  return resetHardProps({ root, on, sha, head }, { commits, saved, detached });
}

/** Runs the confirmed hard reset only while HEAD is still the commit the dialog counted against: the changed and untracked files go to a stash first, and the reset never runs when that stash failed. */
async function resetHard({ root, on, sha, head }: ResetHard): Promise<void> {
  const now = await exec("git", [...READ, ...headArgs()], { cwd: root, on });
  if (now.code !== 0 || !sameHead(head, now.stdout)) throw new HeadMoved();
  const short = sha.slice(0, 7);
  const saved = changedFileCount(await readGit(root, on, savableChangesArgs())) > 0;
  if (saved) await runGit(root, on, [safetyStashArgs(short)]);
  try { await runGit(root, on, [resetArgs("hard", sha)]); }
  catch (e) {
    if (!saved) throw e;
    throw new Error(`your changes are in the stash "before reset to ${short}"; ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Throws `StashChanged` unless the position still names the sha the list read, so pop and drop never reach a different stash. */
async function checkStash(root: string, on: string | null, { ref, sha }: { ref: string; sha: string }): Promise<void> {
  const now = await exec("git", [...READ, ...stashRevArgs(ref)], { cwd: root, on });
  if (now.code !== 0 || !sameStash(sha, now.stdout)) throw new StashChanged();
}

/** Drops the stash after checking it is still the one the dialog named. */
async function dropStash({ root, on, ref, sha }: StashDrop): Promise<void> {
  await checkStash(root, on, { ref, sha });
  await runGit(root, on, [stashDropArgs(ref)]);
}

/** The dialog that asks before a drop, counting the files the stash holds; when git cannot list them the body leaves the count out. */
async function dropDialog(root: string, on: string | null, stash: Stash): Promise<ConfirmProps> {
  const shown = await exec("git", [...READ, ...stashFilesArgs(stash.sha)], { cwd: root, on });
  return stashDropProps({ root, on, ...stash }, shown.code === 0 ? changedFileCount(shown.stdout) : undefined);
}

/** Handles a failed apply or pop: git's refusal to restore the staged state opens the dialog that asks before retrying without it and leaves no note; any other failure is the note. */
function restoreFailure(kind: "apply" | "pop", target: StashTarget, e: unknown): string | null {
  if (!(e instanceof Error && indexRefused(e.message))) return noteOf(kind === "pop" ? "Cannot pop the stash" : "Cannot apply the stash", e);
  openOverlay({ mod: "editor-changes", kind: "dialog", modal: true, width: 420, height: 170, props: stashRestoreProps(target, kind === "pop") });
  return null;
}

/** Applies or pops the stash without `--index`; a pop first checks the position still names the sha the dialog named. */
async function restoreStash({ root, on, ref, sha, pop }: StashRestore): Promise<void> {
  if (pop) await checkStash(root, on, { ref, sha });
  await runGit(root, on, [pop ? stashPopNoIndexArgs(ref) : stashApplyNoIndexArgs(sha)]);
}

const FAILED = { "branch-delete": "Cannot delete the branch", publish: "Cannot publish the branch", "worktree-remove": "Cannot remove the worktree", "stash-drop": "Cannot drop the stash", "stash-restore": "Cannot apply the stash", reset: "Cannot reset the branch", "reset-hard": "Cannot reset the branch" };
const SYNC_ARGS = { fetch: fetchArgs, pull: pullArgs };

/** Fetches, pulls or pushes the current branch; a push may return the publish dialog. */
async function syncBranch(kind: Sync, root: string, on: string | null, branch: Branch): Promise<ConfirmProps<BranchPublish> | undefined> {
  if (kind === "push") return pushBranch(root, on, branch);
  await runGit(root, on, [SYNC_ARGS[kind]()], { timeout: NETWORK_TIMEOUT });
  return undefined;
}

/** Runs a confirmed request or a reset choice; a refused delete or remove, or a hard reset choice, returns the dialog that asks first. */
async function runRequest(action: Action, current: string | undefined): Promise<ConfirmProps | undefined> {
  if (action.kind === "worktree-remove") return removeWorktree(action);
  if (action.kind === "branch-delete") return deleteBranch(action, current);
  if (action.kind === "stash-drop") { await dropStash(action); return undefined; }
  if (action.kind === "stash-restore") { await restoreStash(action); return undefined; }
  if (action.kind === "reset") return resetTo(action);
  if (action.kind === "reset-hard") { await resetHard(action); return undefined; }
  await runGit(action.root, action.on, [publishArgs(action.branch, action.remote)], { timeout: NETWORK_TIMEOUT });
  return undefined;
}

const figure = (text: string, color: Hex) => div().text_size(11).text_color(color).child(text);

const header = (files: readonly FileChange[], t: Colors) => {
  const { add, del } = totals(files);
  return h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t["border"]!)
    .child(div().font_semibold().child("Changes"))
    .child(div().px(5).py(1).rounded(4).border_1().border_color(t["border"]!).text_size(10).text_color(t["muted"]!).child(`${files.length} files`))
    .child(div().flex_1()).child(figure(`+${add}`, t["ansi2"]!)).child(figure(`−${del}`, t["ansi1"]!));
};

class Changes extends View {
  private files: FileChange[] = [];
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
  private naming = false;
  private nameFocused = false;
  private nameInput!: InputState;
  private stashes: Stash[] = [];
  private commits: Commit[] = [];
  private rows: Row[] = [];
  private graphPages = 1;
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
    this.context = context; this.root = null; this.files = []; this.selected = null; this.branches = []; this.worktrees = []; this.stashes = []; this.setGraph([], 1); this.head = undefined; this.leaveNaming(); this.leaveStashing();
    this.message = ""; this.input.set_value(""); this.error = null; this.note = null; this.watched = null; this.limited = false;
  }

  /** Keeps the commits read so far and the rows laid out from them; the lanes are computed over the whole list, so the earlier pages' rows stay. */
  private setGraph(commits: Commit[], pages: number): void {
    this.commits = commits; this.graphPages = pages;
    this.rows = layoutGraph(commits);
    this.graphWidth = Math.max(1, ...this.rows.map(r => r.width));
  }

  /** Takes a finished read into the panel: nothing for a stale read, the error for a folder outside a repository, else the files. */
  private apply(loaded: Loaded, on: string | null, cx: AsyncContext): void {
    if (loaded.kind === "stale") return;
    if (loaded.kind === "none") { this.root = null; this.files = []; this.selected = null; this.branches = []; this.worktrees = []; this.stashes = []; this.setGraph([], 1); this.head = undefined; this.error = "Not a git repository"; return; }
    this.root = loaded.root; this.on = on; this.files = loaded.files; this.limited = loaded.limited; this.branches = loaded.branches; this.worktrees = loaded.worktrees; this.stashes = loaded.stashes; if (loaded.commits !== undefined) this.setGraph(loaded.commits, this.graphPages); this.head = loaded.head; this.error = null;
    this.watch(loaded.root, cx);
    if (this.selected && !loaded.files.some(f => f.path === this.selected)) this.selected = null;
  }

  private refresh(cx: AsyncContext): void {
    if (this.loading) this.pending = true;
    if (this.loading || this.busy) return;
    const { cwd, on } = location(), context = key();
    if (context !== this.context) this.resetContext(context);
    if (!cwd) return;
    this.loading = true;
    cx.spawn(async cx => {
      try { this.apply(await loadChanges(cwd, on, () => key() === context, graphFolded(shared(FOLDED_KEY)) ? 0 : this.graphPages), on, cx); }
      catch (e) { if (key() === context) this.error = String(e); }
      finally { this.loading = false; cx.notify(); if (this.pending) { this.pending = false; this.refresh(cx); } }
    });
  }

  /** Hands the file to the diff pane through the focused space's entry in the shared targets, then opens that pane when none shows; when one already shows, focus stays in the list so the arrow keys keep working. */
  private show(path: string, cx: Context): void {
    const f = focused();
    if (!f || this.root === null) return;
    this.selected = path; this.note = null;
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

  private commit(cx: Context): void {
    if (!this.ready() || this.context !== key()) return;
    const root = this.root!, on = this.on, context = this.context, message = this.message.trim();
    this.busy = true; this.committing = true; this.note = null;
    cx.spawn(async cx => {
      try {
        await runGit(root, on, commitSteps(message));
        if (key() === context) { this.message = ""; this.input.set_value(""); }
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
        const blocked = await switchBranch(root, on, branch, branches);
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
        if (kind === "pop") await checkStash(root, on, stash);
        await runGit(root, on, [kind === "pop" ? stashPopArgs(stash.ref) : stashApplyArgs(stash.sha)]);
      } catch (e) { if (key() === context) this.note = restoreFailure(kind, { root, on, ...stash }, e); }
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
      try { openOverlay({ mod: "editor-changes", kind: "dialog", modal: true, width: 420, height: 170, props: await dropDialog(root, on, stash) }); }
      catch (e) { if (key() === context) this.note = `Cannot drop the stash: ${String(e)}`; }
      finally { this.busy = false; this.refresh(cx); cx.notify(); }
    });
    cx.notify();
  }

  /** Opens the message row, unless there is nothing to stash. */
  private openStashing(cx: Context): void {
    if (this.files.length === 0) { this.note = "No changes to stash"; cx.notify(); return; }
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
        await runGit(root, on, [stashPushArgs(message)]);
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
        const publish = await syncBranch(kind, root, on, branch);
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
    const context = this.context, current = this.branches.find(b => b.current)?.name;
    this.busy = true; this.note = null;
    cx.spawn(async cx => {
      try {
        const again = await runRequest(action, current);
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

  /** The handler of each item id of the row's menu, none when the row is no longer listed. */
  private handlersOf(target: MenuTarget, at: { root: string; on: string | null }, cx: Context): Record<string, () => void> | undefined {
    if (target.kind === "branch") return this.branchHandlers(target, cx);
    if (target.kind === "stash") return this.stashHandlers(target.sha, cx);
    if (target.kind === "worktree") return this.worktreeHandlers(target.path, cx);
    const reset = (mode: ResetMode) => () => this.runAction({ kind: "reset", ...at, sha: target.sha, mode }, cx);
    const commit: Record<CommitItemId, () => void> = { "copy-sha": () => cx.write_to_clipboard(target.sha), "reset-soft": reset("soft"), "reset-mixed": reset("mixed"), "reset-hard": reset("hard") };
    return commit;
  }

  private branchHandlers(target: { name: string; remote?: string }, cx: Context): Record<BranchItemId, () => void> | undefined {
    const branch = findBranch(this.branches, target);
    return branch && { switch: () => this.pick(branch, cx), "copy-name": () => cx.write_to_clipboard(branch.name), delete: () => this.askDelete(branch) };
  }

  private stashHandlers(sha: string, cx: Context): Record<StashItemId, () => void> | undefined {
    const stash = this.stashes.find(s => s.sha === sha);
    return stash && { apply: () => this.restore("apply", stash, cx), pop: () => this.restore("pop", stash, cx), drop: () => this.askDrop(stash, cx) };
  }

  private worktreeHandlers(path: string, cx: Context): Record<WorktreeItemId, () => void> | undefined {
    const worktree = this.worktrees.find(w => w.path === path);
    return worktree && { open: () => this.openWorktree(worktree, cx), "copy-path": () => cx.write_to_clipboard(worktree.path), remove: () => this.askRemove(worktree) };
  }

  private openNaming(cx: Context): void {
    this.naming = true; this.note = null;
    if (isFolded(shared(FOLDED_KEY), "branches")) this.toggle("branches", cx);
    this.nameInput.focus();
    cx.notify();
  }

  /** Closes the name row; when its input has focus, focus returns to the list so the arrow keys work again. */
  private leaveNaming(): void {
    this.naming = false; this.nameInput.set_value("");
    if (!this.nameFocused) return;
    this.nameFocused = false;
    this.handle.focus();
  }

  private closeNaming(cx: Context): void {
    this.leaveNaming();
    cx.notify();
  }

  /** Creates the named branch and switches to it; an empty name closes the row, and a name git rejects stays in the row with git's message. */
  private create(cx: Context): void {
    const name = this.nameInput.value();
    if (!name.trim()) { this.closeNaming(cx); return; }
    if (this.root === null || !this.idle()) return;
    const plan = createPlan(name);
    if (plan.kind === "refused") { this.note = plan.message; cx.notify(); return; }
    if (plan.kind !== "run") return;
    const root = this.root, on = this.on, context = this.context;
    this.busy = true; this.note = null;
    cx.spawn(async cx => {
      try {
        await runGit(root, on, plan.steps);
        if (key() === context) this.leaveNaming();
      } catch (e) { if (key() === context) this.note = `Cannot create the branch: ${String(e)}`; }
      finally { this.busy = false; this.refresh(cx); cx.notify(); }
    });
    cx.notify();
  }

  private toggle(id: string, cx: Context): void {
    try { setShared(FOLDED_KEY, id === "graph" ? toggleGraph(shared(FOLDED_KEY)) : toggleFolded(shared(FOLDED_KEY), id)); }
    catch (e) { this.note = `Cannot keep the folded state: ${String(e)}`; }
    if (id === "graph" && !graphFolded(shared(FOLDED_KEY))) this.refresh(cx);
    cx.notify();
  }

  private isFolded(id: string): boolean {
    return id === "graph" ? graphFolded(shared(FOLDED_KEY)) : isFolded(shared(FOLDED_KEY), id);
  }

  private row(f: FileChange, t: Colors) {
    const parts = f.path.split("/"), name = parts.pop();
    return h_flex().id(`change-${f.path}`).h(28).flex_none().px(8).gap(8).items_center().rounded(7).cursor_pointer().when(this.selected === f.path, el => el.bg(t["selected"]!)).hover(s => s.bg(t["hover"]!)).on_click((_e, cx) => { this.handle.focus(); this.show(f.path, cx); })
      .child(div().w(14).text_size(11).text_color(statColor(f.status, t)).child(f.status))
      .child(h_flex().flex_1().min_w(0).child(div().text_color(t["dim"]!).truncate().child(parts.length ? parts.join("/") + "/" : "")).child(div().max_w(260).min_w(0).truncate().child(name ?? "")))
      .when(f.add > 0, el => el.child(figure(`+${f.add}`, t["ansi2"]!))).when(f.del > 0, el => el.child(figure(`−${f.del}`, t["ansi1"]!)));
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
      .on_mouse_down("right", () => this.openMenu({ kind: "branch", name: branch.name, ...branch.remote === undefined ? {} : { remote: branch.remote } }, branchMenu(branch)))
      .child(div().w(10).text_size(10).text_color(t["accent"]!).child(branch.current ? "●" : ""))
      .child(div().flex_1().min_w(0).truncate().when(branch.current, el => el.font_semibold()).child(label))
      .when(Boolean(counts), el => el.child(div().flex_none().text_size(11).text_color(t["dim"]!).child(counts)));
  }

  private folder(id: string, name: string, entries: Labeled[], indent: number, t: Colors) {
    return [this.fold(id, `${name}/`, entries.length, t, indent)]
      .concat(isFolded(shared(FOLDED_KEY), id) ? [] : entries.map(e => this.branchRow(e, indent + 18, t)));
  }

  private inputRow(id: string, input: InputState, t: Colors) {
    return h_flex().flex_none().h(30).px(8).items_center()
      .child(div().id(id).flex_1().min_w(0).h(26).px(8).flex().items_center().rounded(6).border_1().border_color(t["accent"]!).cursor_text().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Input.new(input).h_full().text_size(12).text_color(t["foreground"]!)));
  }

  private branchesSection(t: Colors) {
    const { top, folders, remotes } = groupBranches(this.branches), open = !isFolded(shared(FOLDED_KEY), "branches");
    const add = div().id("branch-add").w(22).h(22).flex().items_center().justify_center().rounded(5).cursor_pointer().hover(s => s.bg(t["hover"]!)).text_color(t["muted"]!)
      .on_click((_e, cx) => this.openNaming(cx)).child("+");
    const remoteOpen = open && remotes.length > 0 && !isFolded(shared(FOLDED_KEY), "branches/remote:");
    return [this.fold("branches", "Branches", this.branches.length, t, 8, add)]
      .concat(open && this.naming ? [this.inputRow("branch-name", this.nameInput, t)] : [])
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
    const open = !isFolded(shared(FOLDED_KEY), "stashes"), available = this.files.length > 0;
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
      .child(this.fold("changes", "Changes", this.files.length, t, 8))
      .children(open ? this.files.map(f => this.row(f, t)) : [])
      .when(open && !this.files.length, el => el.child(div().p(8).text_color(t["dim"]!).child(emptyMessage({ error: this.error, loading: this.loading, root: this.root }))));
  }

  /** Branches, Stashes, Worktrees and Graph in their own scrolling column. */
  private sections(t: Colors) {
    return v_flex().id("changes-sections").size_full().min_h(0).overflow_y_scrollbar().p(6)
      .children(this.branchesSection(t))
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
      .when(Boolean(counts), el => el.child(div().flex_none().text_size(11).text_color(t["muted"]!).child(counts)))
      .child(div().flex_1())
      .children(current === undefined ? [] : SYNC_BUTTONS.map(b => this.syncButton(b, t)))];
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
    const direction = arrowDirection(e.keystroke);
    if (direction === undefined) return;
    const path = nextSelection(this.files.map(f => f.path), this.selected ?? undefined, direction);
    if (path !== undefined) this.show(path, cx);
    cx.stop_propagation();
  }

  override render(cx: Context) {
    if (key() !== this.context) this.refresh(cx);
    this.takeRequest(cx);
    this.takePick(cx);
    const t = colorsOf(theme());
    return v_flex().id("changes").size_full().min_h(0).rounded(10).overflow_hidden().bg(t["background"]!).border_1().border_color(t["border"]!).text_color(t["foreground"]!).text_size(13).track_focus(this.handle)
      .on_key_down((e, cx) => this.key_down(e, cx))
      .child(header(this.files, t))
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

  private accept(): void {
    if (this.done) return;
    this.done = true;
    setShared(CONFIRMED_KEY, { seq: nextSeq(shared(CONFIRMED_KEY)), action: this.ask.action });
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
