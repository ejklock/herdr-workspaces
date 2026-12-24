/** A file's added and removed line counts; a binary file has no line counts. */
export type Stat = { add: number; del: number; binary?: boolean };
export type FileChange = { path: string; status: string } & Stat;

/** The most changed files the panel lists. */
export const LIMIT = 1000;

/** The status listing: porcelain v1, NUL separated, one entry per path, untracked files listed one by one. */
export const STATUS_ARGS = ["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"];

/** The count commands: with a HEAD one diff against it; before the first commit the staged and the unstaged diffs, which add up. */
export function numstatArgs(hasHead: boolean): string[][] {
  return hasHead
    ? [["diff", "HEAD", "--numstat", "-z", "--no-renames"]]
    : [
        ["diff", "--cached", "--numstat", "-z", "--no-renames"],
        ["diff", "--numstat", "-z", "--no-renames"],
      ];
}

/** The commands a commit runs: one commit of the index with the message. */
export function commitSteps(message: string): string[][] {
  return [["commit", "-m", message]];
}

/** The one-letter status of a porcelain XY pair: U for a conflict, D for a deletion, A for an addition (or an untracked file), else M. */
export function statusLetter(xy: string, fresh: boolean): string {
  if (xy.includes("U") || xy === "AA" || xy === "DD") return "U";
  return xy.includes("D") ? "D" : fresh || xy.includes("A") ? "A" : "M";
}

/** Adds the counts of a `--numstat -z` output into the stats by path; a "-" count marks a binary file. */
export function addStats(stats: Record<string, Stat>, numstat: string): void {
  for (const entry of numstat.split("\0")) {
    const [a, d, ...parts] = entry.split("\t");
    if (!parts.length) continue;
    const path = parts.join("\t"),
      old = stats[path] ?? { add: 0, del: 0 };
    stats[path] = { add: old.add + (Number(a) || 0), del: old.del + (Number(d) || 0), binary: a === "-" };
  }
}

const entriesOf = (statusText: string): string[] => statusText.split("\0").filter(Boolean);

/** The paths of the untracked entries among the first `limit` entries of a status listing. */
export function untrackedPaths(statusText: string, limit: number): string[] {
  return entriesOf(statusText)
    .slice(0, limit)
    .filter((entry) => entry.startsWith("??"))
    .map((entry) => entry.slice(3));
}

/**
 * The listed files of a status listing: the first `limit` entries, each with its status letter and its counts.
 * A tracked file takes its numstat count, an untracked file the line count of its content; `limited` says entries were cut.
 */
export function changeList(
  statusText: string,
  stats: Readonly<Record<string, Stat>>,
  adds: Readonly<Record<string, number>>,
  limit: number,
): { files: FileChange[]; limited: boolean } {
  const all = entriesOf(statusText);
  const files = all.slice(0, limit).map((entry): FileChange => {
    const xy = entry.slice(0, 2),
      path = entry.slice(3);
    return { path, status: statusLetter(xy, xy === "??"), ...(stats[path] ?? { add: adds[path] ?? 0, del: 0 }) };
  });
  return { files, limited: all.length > limit };
}

/** The count command of the staged side; it also works before the first commit. */
export const STAGED_NUMSTAT_ARGS = ["diff", "--cached", "--numstat", "-z", "--no-renames"];

/** The count command of the unstaged side: the working tree against the index. */
export const WORKTREE_NUMSTAT_ARGS = ["diff", "--numstat", "-z", "--no-renames"];

/**
 * The count command of the unstaged side for the files a status listing names. Git reads every file whose index entry is out of date
 * to count it, and a read of the list never writes the index, so without the paths each load read all of them again.
 *
 * @param {string} statusText - What the status listing printed.
 * @param {number} limit - How many entries of it are listed.
 * @returns {string[] | undefined} The arguments, for the whole tree when the paths do not fit one command; undefined when none of the
 *   listed files has a change to count.
 */
export function worktreeNumstatArgs(statusText: string, limit: number): string[] | undefined {
  const paths = entriesOf(statusText)
    .slice(0, limit)
    .filter((entry) => !entry.startsWith("??") && entry[1] !== " ")
    .map((entry) => `:(top,literal)${entry.slice(3)}`);
  if (paths.length === 0) return undefined;
  return chunkPaths(paths).length > 1 ? WORKTREE_NUMSTAT_ARGS : [...WORKTREE_NUMSTAT_ARGS, "--", ...paths];
}

/** The status listing split in three groups, whether more entries existed than were read, and whether any entry (listed or not) is conflicted. */
export type SplitChanges = {
  staged: FileChange[];
  changes: FileChange[];
  conflicts: FileChange[];
  limited: boolean;
  conflicted: boolean;
};
type Group = "staged" | "changes" | "conflicts";

const isConflict = (xy: string): boolean => xy.includes("U") || xy === "AA" || xy === "DD";
const sideLetter = (column: string): string => (column === "D" ? "D" : column === "A" ? "A" : "M");

/** The groups a porcelain XY pair lists its file in, each with the status letter shown there. */
function placements(xy: string): [Group, string][] {
  if (xy === "??") return [["changes", "A"]];
  if (isConflict(xy)) return [["conflicts", "U"]];
  const placed: [Group, string][] = [];
  if (xy[0] !== " ") placed.push(["staged", sideLetter(xy[0] ?? " ")]);
  if (xy[1] !== " ") placed.push(["changes", sideLetter(xy[1] ?? " ")]);
  return placed;
}

/**
 * The first `limit` entries of a status listing split by side: a file with an index change is staged, one with a working-tree change (or untracked) is in changes, and a file changed on both sides is in both.
 * A conflicted file is in conflicts alone. Each side takes its own counts; an untracked file takes its line count from `adds`.
 *
 * @param stagedStats - The counts of the index against HEAD, by path.
 * @param worktreeStats - The counts of the working tree against the index, by path.
 * @param adds - The line counts of the untracked files, by path.
 * @param limit - How many entries are read; `limited` says more existed.
 */
export function splitChanges(
  statusText: string,
  stagedStats: Readonly<Record<string, Stat>>,
  worktreeStats: Readonly<Record<string, Stat>>,
  adds: Readonly<Record<string, number>>,
  limit: number,
): SplitChanges {
  const all = entriesOf(statusText);
  const split: SplitChanges = {
    staged: [],
    changes: [],
    conflicts: [],
    limited: all.length > limit,
    conflicted: all.some((entry) => isConflict(entry.slice(0, 2))),
  };
  for (const entry of all.slice(0, limit)) {
    const xy = entry.slice(0, 2),
      path = entry.slice(3);
    const counts = {
      staged: stagedStats[path],
      changes: worktreeStats[path] ?? (xy === "??" ? { add: adds[path] ?? 0, del: 0 } : undefined),
      conflicts: worktreeStats[path],
    };
    for (const [group, status] of placements(xy))
      split[group].push({ path, status, ...(counts[group] ?? { add: 0, del: 0 }) });
  }
  return split;
}

/** The most characters of paths one git command gets, so the command line stays under the operating system's limit. */
const PATHS_PER_COMMAND = 30000;

/**
 * Splits the paths, in order, into runs whose space-joined length stays within the command-line budget; a path over the budget gets a run of its own.
 *
 * @param paths - The paths to split.
 * @returns The runs; none for no paths.
 */
export function chunkPaths(paths: readonly string[]): string[][] {
  const chunks: string[][] = [];
  let used = 0;
  for (const path of paths) {
    const last = chunks.at(-1);
    if (last !== undefined && used + 1 + path.length <= PATHS_PER_COMMAND) {
      last.push(path);
      used += 1 + path.length;
    } else {
      chunks.push([path]);
      used = path.length;
    }
  }
  return chunks;
}

/** What the empty list says: the error first, then loading, then no changes in a folder, else no folder. */
export function emptyMessage({
  error,
  loading,
  root,
}: {
  error: string | null;
  loading: boolean;
  root: string | null;
}): string {
  return error || (loading ? "Loading changes…" : root !== null ? "No uncommitted changes" : "No folder");
}
