// The Changes list's git operations over the injected `Exec` port: no host import, so each runs under node and its guards are testable against a fake.
import type { Exec } from "@herdr-ade/kernel";
import { gitAt, liesInside } from "#kernel/git.ts";
import { untrackedAdds, type StageAllPlan } from "./target.ts";
import { PROGRESS_ARGS, progressOf, progressPaths, type Progress } from "./progress.ts";
import {
  BRANCH_ARGS,
  DIRTY_ARGS,
  applyPlan,
  blockedBy,
  checkoutPlan,
  conflictNote,
  createPlan,
  deletePlan,
  mergeConflictNote,
  mergePlan,
  renamePlan,
  shortSha,
  headLabel,
  notFullyMerged,
  parseBranches,
  stoppedOnConflict,
  switchPlan,
  unmergedCountArgs,
  type ApplyKind,
  type Branch,
} from "./branches.ts";
import {
  forceDeleteProps,
  forceRemoveWorktreeProps,
  publishProps,
  resetHardProps,
  stashDropProps,
  stashRestoreProps,
  type Action,
  type BranchDelete,
  type BranchPublish,
  type CommitAll,
  type ConfirmProps,
  type ResetChoice,
  type ResetHard,
  type StashDrop,
  type StashRestore,
  type StashTarget,
  type WorktreeRemove,
} from "./confirm.ts";
import { NETWORK_TIMEOUT, fetchArgs, parseRemotes, pickRemote, publishArgs, pullArgs, pushArgs } from "./sync.ts";
import {
  STASH_CHANGED,
  STASH_LIST_ARGS,
  indexRefused,
  parseStashes,
  sameStash,
  stashApplyArgs,
  stashApplyNoIndexArgs,
  stashDropArgs,
  stashFilesArgs,
  stashPopArgs,
  stashPopNoIndexArgs,
  stashPushArgs,
  stashRevArgs,
  type Stash,
} from "./stashes.ts";
import {
  WORKTREE_ARGS,
  changedFileCount,
  changedFilesArgs,
  hasChanges,
  parseWorktrees,
  removeArgs,
  type Worktree,
} from "./worktrees.ts";
import {
  HEAD_MOVED,
  aheadCountArgs,
  currentBranchArgs,
  graphArgs,
  headArgs,
  parseGraph,
  resetArgs,
  safetyStashArgs,
  sameHead,
  savableChangesArgs,
  type Commit,
} from "./graph.ts";
import { REF_OBJECTS_ARGS, refsFingerprint } from "./refresh.ts";
import { COMMITS_PAGE, historyArgs, incomingArgs, outgoingArgs, parseCommits, type BranchCommit } from "./commits.ts";
import {
  LIMIT,
  STAGED_NUMSTAT_ARGS,
  STATUS_ARGS,
  worktreeNumstatArgs,
  addStats,
  chunkPaths,
  commitSteps,
  splitChanges,
  untrackedPaths,
  type FileChange,
  type Stat,
} from "./status.ts";

type GitResult = { code: number; stdout: string; stderr: string };

/** What a repository read found: nothing newer than the caller's folder (`stale`), no repository (`none`), or the repository's state. */
export type Loaded =
  | { kind: "stale" }
  | { kind: "none" }
  | {
      kind: "ok";
      root: string;
      /** Whether the repository's git folder lies inside `root`; a linked worktree's does not. */
      gitInside: boolean;
      staged: FileChange[];
      changes: FileChange[];
      conflicts: FileChange[];
      limited: boolean;
      conflicted: boolean;
      branches: Branch[];
      head: string | undefined;
      worktrees: Worktree[];
      stashes: Stash[];
      fingerprint: string;
      commits: Commit[] | undefined;
      branchCommits: BranchCommits | undefined;
      progress: Progress | undefined;
    };

/** What a command the load cannot do without printed; a failed one fails the load with git's message. */
function printed(result: GitResult): string {
  if (result.code !== 0) throw new Error(result.stderr);
  return result.stdout;
}

/** The line counts of the tracked files one count command reports. */
function statsOf(result: GitResult): Record<string, Stat> {
  const stats: Record<string, Stat> = {};
  addStats(stats, printed(result));
  return stats;
}

/** The merge, cherry-pick or revert git left unfinished: which of the state files git named exist. Any failure (git, `ls` or an unreachable machine) means none, so it never fails the load; `ls` exits non-zero when a file is missing, so only its output counts. */
async function readProgress(
  exec: Exec,
  where: GitResult | undefined,
  cwd: string,
  on: string | null,
): Promise<Progress | undefined> {
  if (where?.code !== 0) return undefined;
  const paths = progressPaths(where.stdout);
  if (paths.length === 0) return undefined;
  const listed = await exec("ls", ["-d", "--", ...paths], { cwd, on }).then(
    (r) => r.stdout,
    () => "",
  );
  return progressOf(where.stdout, listed);
}

/** The first `pages` pages of the history, without `HEAD` only while it has no commit (`born` is false); none, and no git call, while the Graph section is folded. Any other failure fails the read. */
async function readGraph(
  git: (args: string[]) => Promise<GitResult>,
  pages: number,
  born: boolean,
): Promise<Commit[] | undefined> {
  if (pages === 0) return undefined;
  return parseGraph(printed(await git(graphArgs(pages, born))));
}

/** The current branch's commit lists: the commits only it has, the commits only its upstream has and the first pages of its history, with whether another page may exist. */
export type BranchCommits = {
  outgoing: BranchCommit[];
  incoming: BranchCommit[];
  history: BranchCommit[];
  more: boolean;
};

/** The commits of one log that may fail (the upstream was deleted): a failed read is an empty list. */
async function readGroup(git: (args: string[]) => Promise<GitResult>, args: string[]): Promise<BranchCommit[]> {
  const read = await git(args).catch(() => undefined);
  return read?.code === 0 ? parseCommits(read.stdout) : [];
}

/** The first `pages` pages of the history and, with a live upstream, the newest page of commits ahead of it (read only while `ahead` is above 0) and behind it (only while `behind` is above 0); none, and no git call, while the section is folded. A repository with no commit has an empty history and no call. A failing history read fails the read; a failing group read leaves that group empty. */
async function readBranchCommits(
  git: (args: string[]) => Promise<GitResult>,
  pages: number,
  born: boolean,
  branches: Branch[],
): Promise<BranchCommits | undefined> {
  if (pages === 0) return undefined;
  if (!born) return { outgoing: [], incoming: [], history: [], more: false };
  const current = branches.find((b) => b.current);
  const tracking = current?.upstream !== undefined && !current.gone;
  const [outgoing, incoming, read] = await Promise.all([
    tracking && (current.ahead ?? 0) > 0 ? readGroup(git, outgoingArgs()) : [],
    tracking && (current.behind ?? 0) > 0 ? readGroup(git, incomingArgs()) : [],
    git(historyArgs(pages)),
  ]);
  const history = parseCommits(printed(read));
  return { outgoing, incoming, history, more: history.length >= COMMITS_PAGE * pages };
}

/** The refs fingerprint of the commit the `head` read names (empty before the first commit), the branch list, every ref with its object name and each stash's ref and sha (not its age text, which changes by itself). */
const fingerprintOf = (head: GitResult, branches: string, objects: string, stashes: readonly Stash[]): string =>
  refsFingerprint(
    head.code === 0 ? head.stdout.trim() : "",
    branches,
    objects,
    stashes.map((s) => `${s.ref} ${s.sha}`).join("\n"),
  );

/** The pages of the graph log and of the history log to read: none while the caller already holds the logs of these refs (`known` is their fingerprint). */
function logPages(
  known: string | undefined,
  fingerprint: string,
  graphPages: number,
  commitPages: number,
): [graph: number, commits: number] {
  return known === fingerprint ? [0, 0] : [graphPages, commitPages];
}

/**
 * Whether a folder is in a repository, asked of git alone.
 *
 * @param {Exec} exec - Runs a program on the machine.
 * @param {string} cwd - The folder.
 * @param {string | null} on - The machine; null for this computer.
 * @returns {Promise<boolean>} True when git finds the repository's top folder.
 */
export async function inRepository(exec: Exec, cwd: string, on: string | null): Promise<boolean> {
  return (await gitAt(exec, cwd, on).read(["rev-parse", "--show-toplevel"])).code === 0;
}

/** The first wave of a load: every command that needs no other's answer, run in the caller's folder. */
async function readFirst(here: (args: string[]) => Promise<GitResult>) {
  const [top, status, head, staged, refs, trees, stashed, objects, where] = await Promise.all([
    here(["rev-parse", "--show-toplevel"]),
    here(STATUS_ARGS),
    here(headArgs()),
    here(STAGED_NUMSTAT_ARGS),
    here(BRANCH_ARGS),
    here(WORKTREE_ARGS),
    here(STASH_LIST_ARGS),
    here(REF_OBJECTS_ARGS),
    here(PROGRESS_ARGS).catch(() => undefined),
  ]);
  return { top, status, head, staged, refs, trees, stashed, objects, where };
}

/**
 * Reads the repository of `cwd` in two waves of commands that run at once, so a load waits for the machine twice however much it
 * reads: what needs no other answer, then the logs, the line counts of the files the status lists, the state files and a detached HEAD's name.
 * Neither log is read, and both lists come back undefined, when `known` equals the refs fingerprint of this read: the caller holds the
 * logs of those refs at these pages.
 *
 * @param {Exec} exec - Runs a program on the machine.
 * @param {string} cwd - A folder of the repository.
 * @param {string | null} on - The machine; null for this computer.
 * @param {() => boolean} current - Whether the caller still wants this folder; asked after the first wave and at the end.
 * @param {number} graphPages - The pages of the history graph to read; 0 reads none.
 * @param {number} commitPages - The pages of the current branch's commit lists to read; 0 reads none.
 * @param {string | undefined} known - The fingerprint whose logs the caller holds.
 * @returns {Promise<Loaded>} The repository's state, that there is none, or that the caller moved on.
 * @throws {Error} With git's message when a command the load cannot do without fails.
 */
export async function loadChanges(
  exec: Exec,
  cwd: string,
  on: string | null,
  current: () => boolean,
  graphPages: number,
  commitPages = 0,
  known?: string,
): Promise<Loaded> {
  const first = await readFirst((args) => gitAt(exec, cwd, on).read(args));
  if (!current()) return { kind: "stale" };
  if (first.top.code !== 0) return { kind: "none" };
  const root = first.top.stdout.trim(),
    git = (args: string[]) => gitAt(exec, root, on).read(args);
  const status = printed(first.status);
  const born = first.head.code === 0;
  const stagedStats = statsOf(first.staged);
  const worktreeCounts = worktreeNumstatArgs(status, LIMIT);
  const refs = printed(first.refs);
  const branches = parseBranches(refs);
  const worktrees = parseWorktrees(printed(first.trees), root);
  const stashes = parseStashes(printed(first.stashed));
  const fingerprint = fingerprintOf(first.head, refs, printed(first.objects), stashes);
  const [graphToRead, commitsToRead] = logPages(known, fingerprint, graphPages, commitPages);
  const [worktreeStats, commits, branchCommits, sha, adds, progress] = await Promise.all([
    worktreeCounts === undefined ? {} : git(worktreeCounts).then(statsOf),
    readGraph(git, graphToRead, born),
    readBranchCommits(git, commitsToRead, born, branches),
    branches.some((b) => b.current) ? undefined : git(["rev-parse", "--short", "HEAD"]),
    untrackedAdds(exec, root, untrackedPaths(status, LIMIT), on),
    readProgress(exec, first.where, cwd, on),
  ]);
  if (!current()) return { kind: "stale" };
  return {
    kind: "ok",
    root,
    gitInside: liesInside(first.where?.code === 0 ? first.where.stdout : "", root),
    progress,
    fingerprint,
    branches,
    worktrees,
    stashes,
    commits,
    branchCommits,
    head: headLabel(branches, sha?.code === 0 ? sha.stdout.trim() : undefined),
    ...splitChanges(status, stagedStats, worktreeStats, adds, LIMIT),
  };
}

/** Switches to the branch unless a tracked file has changes; returns the reason when it did not run. */
export async function switchBranch(
  exec: Exec,
  root: string,
  on: string | null,
  branch: Branch,
  branches: readonly Branch[],
): Promise<string | undefined> {
  const plan = switchPlan(await readDirty(exec, root, on), branch, branches);
  if (plan.kind === "run") await gitAt(exec, root, on).run(plan.steps);
  return plan.kind === "blocked" ? plan.message : undefined;
}

/** The tracked-changes status read; a failed read rejects with git's message. */
async function readDirty(exec: Exec, root: string, on: string | null): Promise<string> {
  const status = await gitAt(exec, root, on).read(DIRTY_ARGS);
  if (status.code !== 0) throw new Error(status.stderr.trim());
  return status.stdout;
}

/** Detaches HEAD at the commit unless a tracked file has changes; returns the reason when it did not run. */
export async function checkoutCommit(
  exec: Exec,
  root: string,
  on: string | null,
  sha: string,
): Promise<string | undefined> {
  const plan = checkoutPlan(await readDirty(exec, root, on), sha);
  if (plan.kind === "run") await gitAt(exec, root, on).run(plan.steps);
  return plan.kind === "blocked" ? plan.message : undefined;
}

/**
 * Cherry-picks or reverts the commit onto HEAD unless a tracked file has changes.
 *
 * @param kind - The operation to run.
 * @param sha - The full sha of the commit.
 * @returns The reason it did not run (a tracked change) or the note of a conflict that git left in the repository; nothing when it applied.
 * @throws Error with git's message when the status read or the git step fails for any reason other than a conflict.
 */
export async function applyCommit(
  exec: Exec,
  root: string,
  on: string | null,
  kind: ApplyKind,
  sha: string,
): Promise<string | undefined> {
  const plan = applyPlan(await readDirty(exec, root, on), kind, sha);
  if (plan.kind === "blocked") return plan.message;
  if (plan.kind !== "run") return undefined;
  try {
    await gitAt(exec, root, on).run(plan.steps);
  } catch (e) {
    if (e instanceof Error && stoppedOnConflict(e.message)) return conflictNote(kind, sha);
    throw e;
  }
  return undefined;
}

/**
 * Renames the local branch; a rename touches no file, so no status is read.
 *
 * @param old - The branch's current name.
 * @param name - The new name, as typed (trimmed here).
 * @returns The reason the name is refused; nothing when it was renamed or is unchanged.
 * @throws Error with git's message when the name check or the rename fails.
 */
export async function renameBranch(
  exec: Exec,
  root: string,
  on: string | null,
  old: string,
  name: string,
): Promise<string | undefined> {
  const plan = renamePlan(old, name);
  if (plan.kind === "refused") return plan.message;
  if (plan.kind === "run") await gitAt(exec, root, on).run(plan.steps);
  return undefined;
}

/**
 * Merges the branch into HEAD unless a tracked file has changes.
 *
 * @param name - The branch's ref name, such as "dev" or "origin/dev".
 * @returns The reason it did not run (a tracked change) or the note of a conflict that git left in the repository; nothing when it merged.
 * @throws Error with git's message when the status read or the merge fails for any reason other than a conflict.
 */
export async function mergeBranch(
  exec: Exec,
  root: string,
  on: string | null,
  name: string,
): Promise<string | undefined> {
  const plan = mergePlan(await readDirty(exec, root, on), name);
  if (plan.kind === "blocked") return plan.message;
  if (plan.kind !== "run") return undefined;
  try {
    await gitAt(exec, root, on).run(plan.steps);
  } catch (e) {
    if (e instanceof Error && stoppedOnConflict(e.message)) return mergeConflictNote(name);
    throw e;
  }
  return undefined;
}

/** The reason a branch cannot be created at the commit now (a tracked file has changes), else nothing; runs no git step. */
export async function branchAtBlock(
  exec: Exec,
  root: string,
  on: string | null,
  sha: string,
): Promise<string | undefined> {
  const blocked = blockedBy(await readDirty(exec, root, on), `creating a branch at ${shortSha(sha)}`);
  return blocked?.kind === "blocked" ? blocked.message : undefined;
}

/** Creates a branch at the commit and switches to it unless the name is refused or a tracked file has changes; returns the reason when it did not run. */
export async function createBranchAt(
  exec: Exec,
  root: string,
  on: string | null,
  name: string,
  sha: string,
): Promise<string | undefined> {
  const plan = createPlan(name, sha);
  if (plan.kind === "refused") return plan.message;
  if (plan.kind !== "run") return undefined;
  const blocked = await branchAtBlock(exec, root, on, sha);
  if (blocked !== undefined) return blocked;
  await gitAt(exec, root, on).run(plan.steps);
  return undefined;
}

/** Deletes the branch; when git refuses an unmerged one, returns the dialog that asks before forcing it. */
async function deleteBranch(
  exec: Exec,
  action: BranchDelete,
  current: string | undefined,
): Promise<ConfirmProps | undefined> {
  const { root, on, name, force } = action;
  try {
    await gitAt(exec, root, on).run([deletePlan(name, force)]);
    return undefined;
  } catch (e) {
    if (force || !notFullyMerged(String(e))) throw e;
  }
  const counted = await gitAt(exec, root, on).read(unmergedCountArgs(name));
  if (counted.code !== 0) throw new Error(counted.stderr.trim());
  return forceDeleteProps({ root, on, name }, Number(counted.stdout.trim()), current);
}

/** What the three branch row buttons run. */
export type Sync = "fetch" | "pull" | "push";

/** Pushes the branch to its upstream; one with none returns the dialog that asks before publishing it, and throws when no remote fits. */
async function pushBranch(
  exec: Exec,
  root: string,
  on: string | null,
  branch: Branch,
): Promise<ConfirmProps<BranchPublish> | undefined> {
  if (branch.upstream !== undefined) {
    await gitAt(exec, root, on).run([pushArgs()], { timeout: NETWORK_TIMEOUT });
    return undefined;
  }
  const listed = await gitAt(exec, root, on).read(["remote"]);
  if (listed.code !== 0) throw new Error(listed.stderr.trim());
  const remote = pickRemote(parseRemotes(listed.stdout));
  if (remote === undefined) throw new Error("No remote to publish to");
  return publishProps({ root, on, branch: branch.name, remote });
}

/** Removes the worktree; when git refuses one with changes, returns the dialog that asks before forcing it, counting the files that would be lost. */
async function removeWorktree(exec: Exec, action: WorktreeRemove): Promise<ConfirmProps | undefined> {
  const { root, on, path, force } = action;
  try {
    await gitAt(exec, root, on).run([removeArgs(path, force)]);
    return undefined;
  } catch (e) {
    if (force || !hasChanges(String(e))) throw e;
  }
  const status = await gitAt(exec, root, on).read(changedFilesArgs(path));
  if (status.code !== 0) throw new Error(status.stderr.trim());
  return forceRemoveWorktreeProps({ root, on, path }, changedFileCount(status.stdout));
}

/** A stash that is no longer at the position the list read it. */
export class StashChanged extends Error {
  constructor() {
    super(STASH_CHANGED);
  }
}

/** HEAD is no longer the commit the hard-reset dialog counted against. */
export class HeadMoved extends Error {
  constructor() {
    super(HEAD_MOVED);
  }
}

/** The note for a failed action: the plain stash-changed or branch-moved text, else the action's name with git's message. */
export const noteOf = (what: string, e: unknown): string =>
  e instanceof StashChanged ? STASH_CHANGED : e instanceof HeadMoved ? HEAD_MOVED : `${what}: ${String(e)}`;

/** Runs one read-only git command in the repository root and returns its output; a failure throws git's message. */
async function readGit(exec: Exec, root: string, on: string | null, args: string[]): Promise<string> {
  const r = await gitAt(exec, root, on).read(args);
  if (r.code !== 0) throw new Error(r.stderr.trim());
  return r.stdout;
}

/** Resets without a dialog for a soft or mixed choice; a hard choice returns the dialog that names the commits that leave and the files the safety stash saves. */
async function resetTo(exec: Exec, { root, on, sha, mode }: ResetChoice): Promise<ConfirmProps | undefined> {
  if (mode !== "hard") {
    await gitAt(exec, root, on).run([resetArgs(mode, sha)]);
    return undefined;
  }
  const head = (await readGit(exec, root, on, headArgs())).trim();
  const commits = Number((await readGit(exec, root, on, aheadCountArgs(sha))).trim());
  const saved = changedFileCount(await readGit(exec, root, on, savableChangesArgs()));
  const detached = (await readGit(exec, root, on, currentBranchArgs())).trim() === "";
  return resetHardProps({ root, on, sha, head }, { commits, saved, detached });
}

/** Runs the confirmed hard reset only while HEAD is still the commit the dialog counted against: the changed and untracked files go to a stash first, and the reset never runs when that stash failed. */
async function resetHard(exec: Exec, { root, on, sha, head }: ResetHard): Promise<void> {
  const now = await gitAt(exec, root, on).read(headArgs());
  if (now.code !== 0 || !sameHead(head, now.stdout)) throw new HeadMoved();
  const short = sha.slice(0, 7);
  const saved = changedFileCount(await readGit(exec, root, on, savableChangesArgs())) > 0;
  if (saved) await gitAt(exec, root, on).run([safetyStashArgs(short)]);
  try {
    await gitAt(exec, root, on).run([resetArgs("hard", sha)]);
  } catch (e) {
    if (!saved) throw e;
    throw new Error(
      `your changes are in the stash "before reset to ${short}"; ${e instanceof Error ? e.message : String(e)}`,
    );
  }
}

/** Throws `StashChanged` unless the position still names the sha the list read, so pop and drop never reach a different stash. */
async function checkStash(
  exec: Exec,
  root: string,
  on: string | null,
  { ref, sha }: { ref: string; sha: string },
): Promise<void> {
  const now = await gitAt(exec, root, on).read(stashRevArgs(ref));
  if (now.code !== 0 || !sameStash(sha, now.stdout)) throw new StashChanged();
}

/** Drops the stash after checking it is still the one the dialog named. */
async function dropStash(exec: Exec, { root, on, ref, sha }: StashDrop): Promise<void> {
  await checkStash(exec, root, on, { ref, sha });
  await gitAt(exec, root, on).run([stashDropArgs(ref)]);
}

/** The dialog that asks before a drop, counting the files the stash holds; when git cannot list them the body leaves the count out. */
export async function dropDialog(exec: Exec, root: string, on: string | null, stash: Stash): Promise<ConfirmProps> {
  const shown = await gitAt(exec, root, on).read(stashFilesArgs(stash.sha));
  return stashDropProps({ root, on, ...stash }, shown.code === 0 ? changedFileCount(shown.stdout) : undefined);
}

/** What a failed apply or pop asks of the view: git's refusal to restore the staged state is the dialog that asks before retrying without it; any other failure is a note. */
export type RestoreFailure = { kind: "note"; text: string } | { kind: "dialog"; props: ConfirmProps<StashRestore> };

/** Classifies a failed apply or pop. */
export function restoreFailure(kind: "apply" | "pop", target: StashTarget, e: unknown): RestoreFailure {
  if (e instanceof Error && indexRefused(e.message))
    return { kind: "dialog", props: stashRestoreProps(target, kind === "pop") };
  return { kind: "note", text: noteOf(kind === "pop" ? "Cannot pop the stash" : "Cannot apply the stash", e) };
}

/** Applies by sha or pops by position, restoring the staged state too; a pop first checks the position still names the sha the list read. */
export async function restoreIndexed(
  exec: Exec,
  root: string,
  on: string | null,
  kind: "apply" | "pop",
  stash: Stash,
): Promise<void> {
  if (kind === "pop") await checkStash(exec, root, on, stash);
  await gitAt(exec, root, on).run([kind === "pop" ? stashPopArgs(stash.ref) : stashApplyArgs(stash.sha)]);
}

/** Stashes every pending change, untracked files included, with the message. */
export async function stashChanges(exec: Exec, root: string, on: string | null, message: string): Promise<void> {
  await gitAt(exec, root, on).run([stashPushArgs(message)]);
}

/** Commits the index alone with the message; git's refusal (such as unmerged files) rejects. */
export async function commitChanges(exec: Exec, root: string, on: string | null, message: string): Promise<void> {
  await gitAt(exec, root, on).run(commitSteps(message));
}

/**
 * Stages by the stage-all plan, then commits with the message; the commit never runs when staging failed.
 *
 * @param plan - Everything (`add -A`) or the listed paths, taken literally; no paths stages nothing.
 * @throws Error with git's message at the first failing step.
 */
export async function stageAllAndCommit(
  exec: Exec,
  root: string,
  on: string | null,
  message: string,
  plan: StageAllPlan,
): Promise<void> {
  if (plan.kind === "everything") await stageAll(exec, root, on);
  else await stageFiles(exec, root, on, plan.paths);
  await commitChanges(exec, root, on, message);
}

/** Runs the steps that create a branch and switch to it. */
export async function createBranch(exec: Exec, root: string, on: string | null, steps: string[][]): Promise<void> {
  await gitAt(exec, root, on).run(steps);
}

/**
 * Stages the working-tree changes of the paths, taken literally (no glob or magic), in chunks of at most 30000 characters.
 * Only paths with a working-tree change belong here: git aborts the whole add for a path whose deletion is already staged.
 *
 * @param paths - Repository-relative paths with a working-tree change or untracked.
 * @throws Error with git's message at the first failing chunk; the next chunks do not run.
 */
export async function stageFiles(exec: Exec, root: string, on: string | null, paths: readonly string[]): Promise<void> {
  await gitAt(exec, root, on).run(
    chunkPaths(paths).map((chunk) => ["--literal-pathspecs", "add", "-A", "--", ...chunk]),
  );
}

/**
 * Unstages the paths, taken literally, in chunks of at most 30000 characters; `reset` also works before the first commit.
 *
 * @param paths - Repository-relative paths with a staged change.
 * @throws Error with git's message at the first failing chunk; the next chunks do not run.
 */
export async function unstageFiles(
  exec: Exec,
  root: string,
  on: string | null,
  paths: readonly string[],
): Promise<void> {
  await gitAt(exec, root, on).run(
    chunkPaths(paths).map((chunk) => ["--literal-pathspecs", "reset", "-q", "--", ...chunk]),
  );
}

/** Stages every change of the working tree, untracked files and deletions included. */
export async function stageAll(exec: Exec, root: string, on: string | null): Promise<void> {
  await gitAt(exec, root, on).run([["add", "-A", "--", "."]]);
}

/** Unstages every staged change, also before the first commit. */
export async function unstageAll(exec: Exec, root: string, on: string | null): Promise<void> {
  await gitAt(exec, root, on).run([["reset", "-q"]]);
}

/** Applies or pops the stash without `--index`; a pop first checks the position still names the sha the dialog named. */
async function restoreStash(exec: Exec, { root, on, ref, sha, pop }: StashRestore): Promise<void> {
  if (pop) await checkStash(exec, root, on, { ref, sha });
  await gitAt(exec, root, on).run([pop ? stashPopNoIndexArgs(ref) : stashApplyNoIndexArgs(sha)]);
}

/** The note's lead for each kind of confirmed action that failed. */
export const FAILED = {
  "branch-delete": "Cannot delete the branch",
  publish: "Cannot publish the branch",
  "worktree-remove": "Cannot remove the worktree",
  "stash-drop": "Cannot drop the stash",
  "stash-restore": "Cannot apply the stash",
  reset: "Cannot reset the branch",
  "reset-hard": "Cannot reset the branch",
};
const SYNC_ARGS = { fetch: fetchArgs, pull: pullArgs };

/** Fetches, pulls or pushes the current branch; a push may return the publish dialog. */
export async function syncBranch(
  exec: Exec,
  kind: Sync,
  root: string,
  on: string | null,
  branch: Branch,
): Promise<ConfirmProps<BranchPublish> | undefined> {
  if (kind === "push") return pushBranch(exec, root, on, branch);
  await gitAt(exec, root, on).run([SYNC_ARGS[kind]()], { timeout: NETWORK_TIMEOUT });
  return undefined;
}

/** Runs a confirmed request or a reset choice; a refused delete or remove, or a hard reset choice, returns the dialog that asks first. */
export async function runRequest(
  exec: Exec,
  action: Exclude<Action, CommitAll>,
  current: string | undefined,
): Promise<ConfirmProps | undefined> {
  if (action.kind === "worktree-remove") return removeWorktree(exec, action);
  if (action.kind === "branch-delete") return deleteBranch(exec, action, current);
  if (action.kind === "stash-drop") {
    await dropStash(exec, action);
    return undefined;
  }
  if (action.kind === "stash-restore") {
    await restoreStash(exec, action);
    return undefined;
  }
  if (action.kind === "reset") return resetTo(exec, action);
  if (action.kind === "reset-hard") {
    await resetHard(exec, action);
    return undefined;
  }
  await gitAt(exec, action.root, action.on).run([publishArgs(action.branch, action.remote)], {
    timeout: NETWORK_TIMEOUT,
  });
  return undefined;
}
