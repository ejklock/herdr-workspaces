/** A local or remote branch; `name` is the ref name without `refs/heads/` or `refs/remotes/`, `short` the name without the remote. */
export type Branch = {
  name: string;
  short: string;
  remote?: string;
  current: boolean;
  upstream?: string;
  ahead?: number;
  behind?: number;
  gone: boolean;
};
export type Labeled = { label: string; branch: Branch };
export type Folder = { name: string; branches: Labeled[] };
export type Grouped = { top: Branch[]; folders: Folder[]; remotes: Folder[] };
export type Plan =
  | { kind: "none" }
  | { kind: "blocked"; message: string }
  | { kind: "refused"; message: string }
  | { kind: "run"; steps: string[][] };

/** The shared key holding which sections and folders are folded. */
export const FOLDED_KEY = "editor-changes.folded";

/** One line per ref: the HEAD marker, the ref name, its upstream and the upstream's ahead and behind counts, tab separated. */
export const BRANCH_ARGS = [
  "for-each-ref",
  "--format=%(HEAD)%09%(refname)%09%(upstream:short)%09%(upstream:track)",
  "refs/heads",
  "refs/remotes",
];

/** The tracked changes only: untracked files travel with a switch, so they never block one. */
export const DIRTY_ARGS = ["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=no"];

const LOCAL = "refs/heads/",
  REMOTE = "refs/remotes/",
  NAMED_DIRTY = 3;

/** The abbreviated sha shown in menus and notes. */
export const shortSha = (sha: string): string => sha.slice(0, 7);

const byName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The counts of a `%(upstream:track)` text: "[ahead 2, behind 1]", "[gone]" or empty. */
function counts(track: string): { ahead: number; behind: number; gone: boolean } {
  const number = (word: string) => Number(new RegExp(`${word} (\\d+)`).exec(track)?.[1] ?? 0);
  return { ahead: number("ahead"), behind: number("behind"), gone: track === "[gone]" };
}

function parseLine(text: string): Branch | undefined {
  const [head, ref, upstream, track] = text.split("\t");
  if (head === undefined || ref === undefined || upstream === undefined || track === undefined) return undefined;
  const isLocal = ref.startsWith(LOCAL),
    isRemote = ref.startsWith(REMOTE);
  if (!isLocal && !isRemote) return undefined;
  const name = ref.slice(isLocal ? LOCAL.length : REMOTE.length);
  if (isLocal) {
    const base: Branch = { name, short: name, current: head === "*", gone: false };
    if (!upstream) return base;
    const { ahead, behind, gone } = counts(track);
    return gone ? { ...base, upstream, gone } : { ...base, upstream, ahead, behind };
  }
  const slash = name.indexOf("/");
  if (slash < 1 || name.slice(slash + 1) === "HEAD") return undefined;
  return { name, short: name.slice(slash + 1), remote: name.slice(0, slash), current: false, gone: false };
}

/** What a local branch row shows after its name: how far it is behind and ahead of its upstream, or that the upstream is gone. */
export type RowCounts = { behind: number; ahead: number } | { gone: true };

/** The counts a local branch row shows after its name, or none without an upstream. */
export function rowCounts(branch: Branch): RowCounts | undefined {
  if (branch.upstream === undefined) return undefined;
  return branch.gone ? { gone: true } : { behind: branch.behind ?? 0, ahead: branch.ahead ?? 0 };
}

/** The branches of a `BRANCH_ARGS` output; a malformed line and a remote's HEAD are skipped. */
export function parseBranches(output: string): Branch[] {
  return output.split("\n").flatMap((text) => parseLine(text) ?? []);
}

/** What the branch row names: the current branch, else "detached at <sha>" when HEAD resolves, else nothing (a repository with no commit). */
export function headLabel(branches: readonly Branch[], shortSha: string | undefined): string | undefined {
  const current = branches.find((b) => b.current);
  return current ? current.name : shortSha === undefined ? undefined : `detached at ${shortSha}`;
}

const push = (groups: Map<string, Labeled[]>, name: string, entry: Labeled): void => {
  const group = groups.get(name);
  if (group) group.push(entry);
  else groups.set(name, [entry]);
};

/** Local branches as plain names on top and folders by the part before the first slash, the current branch's folder first; remote branches in one sorted group per remote. */
export function groupBranches(branches: readonly Branch[]): Grouped {
  const top: Branch[] = [],
    folders = new Map<string, Labeled[]>(),
    remotes = new Map<string, Labeled[]>();
  for (const branch of branches) {
    if (branch.remote !== undefined) {
      push(remotes, branch.remote, { label: branch.short, branch });
      continue;
    }
    const slash = branch.name.indexOf("/");
    if (slash < 0) top.push(branch);
    else push(folders, branch.name.slice(0, slash), { label: branch.name.slice(slash + 1), branch });
  }
  const groups = (map: Map<string, Labeled[]>): Folder[] =>
    [...map].map(([name, entries]) => ({ name, branches: [...entries].sort((a, b) => byName(a.label, b.label)) }));
  const hasCurrent = (folder: Folder) => Number(folder.branches.some((e) => e.branch.current));
  return {
    top: top.sort((a, b) => byName(a.name, b.name)),
    folders: groups(folders).sort((a, b) => hasCurrent(b) - hasCurrent(a) || byName(a.name, b.name)),
    remotes: groups(remotes).sort((a, b) => byName(a.name, b.name)),
  };
}

/** The paths of a tracked-status listing (`DIRTY_ARGS` output). */
function dirtyPaths(statusText: string): string[] {
  return statusText
    .split("\0")
    .filter(Boolean)
    .map((entry) => entry.slice(3));
}

/**
 * What a click on a branch does. The current branch (or the remote branch of the same name) does nothing;
 * a tracked change blocks the switch with the first paths; otherwise `git switch` of the local name, which for
 * a remote branch without a local one lets git create the tracking branch.
 */
export function switchPlan(statusText: string, target: Branch, branches: readonly Branch[]): Plan {
  const name = target.short;
  if (branches.some((b) => b.remote === undefined && b.current && b.name === name)) return { kind: "none" };
  return blockedBy(statusText, "switching") ?? { kind: "run", steps: [["switch", "--", name]] };
}

/** The blocked plan naming the first tracked changes when there are any, else nothing; `doing` completes "Commit or stash your changes before …". */
export function blockedBy(statusText: string, doing: string): Plan | undefined {
  const dirty = dirtyPaths(statusText);
  if (!dirty.length) return undefined;
  const named = dirty.slice(0, NAMED_DIRTY).join(", ");
  return {
    kind: "blocked",
    message: `Commit or stash your changes before ${doing}: ${named}${dirty.length > NAMED_DIRTY ? "…" : ""}`,
  };
}

/** What a click on Check out of a commit does: a tracked change blocks it with the first paths, otherwise `git switch --detach` at the commit. */
export function checkoutPlan(statusText: string, sha: string): Plan {
  return (
    blockedBy(statusText, `checking out ${shortSha(sha)}`) ?? { kind: "run", steps: [["switch", "--detach", sha]] }
  );
}

/** The operations that replay a commit on HEAD or undo it there. */
export type ApplyKind = "cherry-pick" | "revert";

const APPLY_WORDS: Record<ApplyKind, { doing: string; title: string; args: (sha: string) => string[] }> = {
  "cherry-pick": { doing: "cherry-picking", title: "Cherry-pick", args: (sha) => ["cherry-pick", sha] },
  revert: { doing: "reverting", title: "Revert", args: (sha) => ["revert", "--no-edit", sha] },
};

/** What a click on Cherry-pick or Revert of a commit does: a tracked change blocks it with the first paths, otherwise the git step (a revert takes git's message, so no editor opens). */
export function applyPlan(statusText: string, kind: ApplyKind, sha: string): Plan {
  return (
    blockedBy(statusText, `${APPLY_WORDS[kind].doing} ${shortSha(sha)}`) ?? {
      kind: "run",
      steps: [APPLY_WORDS[kind].args(sha)],
    }
  );
}

/** Whether a failed cherry-pick or revert stopped on a conflict, which git reports with "CONFLICT (" lines and a "could not apply" or "could not revert" error, rather than refusing. */
export function stoppedOnConflict(message: string): boolean {
  return message.includes("CONFLICT (") || /error: could not (apply|revert) /.test(message);
}

/** The note a conflicted cherry-pick or revert leaves: the repository stays as git left it. */
export function conflictNote(kind: ApplyKind, sha: string): string {
  return `${APPLY_WORDS[kind].title} of ${shortSha(sha)} stopped on a conflict; resolve the files in the list, then commit.`;
}

/** The steps that create a branch and switch to it, at `start` when given: the name is checked first, and a name that git would read as an option is refused. */
export function createPlan(name: string, start?: string): Plan {
  const trimmed = name.trim();
  if (!trimmed) return { kind: "refused", message: "Enter a branch name" };
  if (trimmed.startsWith("-")) return { kind: "refused", message: "A branch name cannot start with a dash" };
  return {
    kind: "run",
    steps: [
      ["check-ref-format", "--branch", trimmed],
      ["switch", "-c", trimmed, ...(start === undefined ? [] : [start])],
    ],
  };
}

/** The steps that rename the local branch `old`: the new name is trimmed and checked first; empty and dash-leading names are refused, and an unchanged name plans nothing. */
export function renamePlan(old: string, name: string): Plan {
  const trimmed = name.trim();
  if (!trimmed) return { kind: "refused", message: "Enter a branch name" };
  if (trimmed.startsWith("-")) return { kind: "refused", message: "A branch name cannot start with a dash" };
  if (trimmed === old) return { kind: "none" };
  return {
    kind: "run",
    steps: [
      ["check-ref-format", "--branch", trimmed],
      ["branch", "-m", "--", old, trimmed],
    ],
  };
}

/** What a click on Merge into current branch does: a tracked change blocks it with the first paths, otherwise `git merge --no-edit` of the branch (git's own message, so no editor opens). */
export function mergePlan(statusText: string, name: string): Plan {
  return blockedBy(statusText, `merging ${name}`) ?? { kind: "run", steps: [["merge", "--no-edit", name]] };
}

/** The note a conflicted merge leaves: the repository stays as git left it. */
export function mergeConflictNote(name: string): string {
  return `Merge of ${name} stopped on a conflict; resolve the files in the list, then commit.`;
}

/** The arguments that delete a local branch: `-d` refuses one that is not merged, `-D` drops it anyway. */
export function deletePlan(name: string, force: boolean): string[] {
  return ["branch", force ? "-D" : "-d", "--", name];
}

/** The arguments that count the commits only `name` holds; the full ref keeps a tag of the same name from being counted instead. */
export function unmergedCountArgs(name: string): string[] {
  return ["rev-list", "--count", `HEAD..refs/heads/${name}`];
}

/** Whether git refused a `branch -d` because the branch has commits that are not merged. */
export function notFullyMerged(message: string): boolean {
  return message.includes("not fully merged");
}

const foldedMap = (stored: unknown): Record<string, boolean> =>
  typeof stored === "object" && stored !== null && !Array.isArray(stored)
    ? Object.fromEntries(
        Object.entries(stored).filter((entry): entry is [string, boolean] => typeof entry[1] === "boolean"),
      )
    : {};

/** Whether a section or folder is folded: a stored choice wins; sections start open and folders (ids with a slash) closed. */
export function isFolded(stored: unknown, id: string): boolean {
  return foldedMap(stored)[id] ?? id.includes("/");
}

/** The stored map with the section or folder flipped. */
export function toggleFolded(stored: unknown, id: string): Record<string, boolean> {
  return { ...foldedMap(stored), [id]: !isFolded(stored, id) };
}
