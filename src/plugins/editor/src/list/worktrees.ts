/** A worktree of the repository; `branch` is absent when detached or bare, `head` when bare. */
export type Worktree = {
  path: string;
  head?: string;
  branch?: string;
  main: boolean;
  locked: boolean;
  prunable: boolean;
  current: boolean;
};
export type SpaceFolder = { id: string; folder: string; machine: string | null };
/** What a click on a worktree does: show the space that has its folder, else open one. */
export type WorktreeAction = { kind: "select"; id: string } | { kind: "new"; folder: string; machine?: string };

/** The worktrees of the repository, NUL-separated so a path with a newline stays whole; each record ends with an empty field. */
export const WORKTREE_ARGS = ["worktree", "list", "--porcelain", "-z"];

const HEADS = "refs/heads/",
  SHORT = 7;

const trimmed = (path: string): string => (path.length > 1 ? path.replace(/\/+$/, "") : path);

/** The last part of a path, whatever trailing slash it has. */
export const baseName = (path: string): string => trimmed(path).split("/").pop() ?? path;

function parseBlock(block: string, main: boolean, root: string): Worktree | undefined {
  const lines = block.split("\0");
  const field = (name: string): string | undefined =>
    lines.find((l) => l === name || l.startsWith(`${name} `))?.slice(name.length + 1);
  const path = field("worktree"),
    head = field("HEAD"),
    ref = field("branch");
  if (path === undefined) return undefined;
  const has = (name: string): boolean => lines.some((l) => l === name || l.startsWith(`${name} `));
  return {
    path,
    ...(head === undefined ? {} : { head }),
    ...(ref?.startsWith(HEADS) ? { branch: ref.slice(HEADS.length) } : {}),
    main,
    locked: has("locked"),
    prunable: has("prunable"),
    current: trimmed(path) === trimmed(root),
  };
}

/** The worktrees of a `WORKTREE_ARGS` output; the first is the main one, and `root` marks the current one. A block with no path is skipped. */
export function parseWorktrees(output: string, root: string): Worktree[] {
  const blocks = output.split("\0\0").filter((b) => b.replace(/\0/g, "") !== "");
  return blocks.flatMap((block, i) => parseBlock(block, i === 0, root) ?? []);
}

/** What a row shows after the folder name: the branch, else "detached <short sha>" (just "detached" for a bare repository). */
export function worktreeLabel(w: Worktree): string {
  if (w.branch !== undefined) return w.branch;
  return w.head === undefined ? "detached" : `detached ${w.head.slice(0, SHORT)}`;
}

/** The markers after the label: ● for the current worktree, then "main", "locked" and "prunable" as set. */
export function worktreeMarkers(w: Worktree): string[] {
  return [
    ...(w.current ? ["●"] : []),
    ...(w.main ? ["main"] : []),
    ...(w.locked ? ["locked"] : []),
    ...(w.prunable ? ["prunable"] : []),
  ];
}

/** Whether a right-click may offer removal: never the main checkout, the one shown or a locked one. */
export const removable = (w: Worktree): boolean => !w.main && !w.current && !w.locked;

/** The space that already shows the folder on the same machine is selected; otherwise a space opens there, with no `machine` for this computer. */
export function worktreeAction(spaces: readonly SpaceFolder[], path: string, on: string | null): WorktreeAction {
  const found = spaces.find((s) => trimmed(s.folder) === trimmed(path) && s.machine === on);
  if (found !== undefined) return { kind: "select", id: found.id };
  return on === null ? { kind: "new", folder: path } : { kind: "new", folder: path, machine: on };
}

/** The arguments that remove a worktree: without `force` git refuses one with changes, and a path never reads as an option. */
export function removeArgs(path: string, force: boolean): string[] {
  return ["worktree", "remove", ...(force ? ["--force"] : []), "--", path];
}

/** Whether git refused a remove because the worktree has modified or untracked files. */
export function hasChanges(message: string): boolean {
  return message.includes("contains modified or untracked files");
}

/** The arguments that list a worktree's changes in `path`, every untracked file on its own line (not one line for a new folder). */
export function changedFilesArgs(path: string): string[] {
  return ["-C", path, "status", "--porcelain", "--untracked-files=all"];
}

/** The number of files in a `changedFilesArgs` output. */
export function changedFileCount(output: string): number {
  return output.split("\n").filter(Boolean).length;
}
