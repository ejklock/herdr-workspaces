/** An operation git left unfinished in the repository. */
export type Progress = "merge" | "cherry-pick" | "revert";

/** The state file of each operation, in the order the first one found wins. */
const STATE_FILES: readonly { kind: Progress; file: string; label: string; abort: string }[] = [
  { kind: "merge", file: "MERGE_HEAD", label: "Merging", abort: "git merge --abort" },
  { kind: "cherry-pick", file: "CHERRY_PICK_HEAD", label: "Cherry-picking", abort: "git cherry-pick --abort" },
  { kind: "revert", file: "REVERT_HEAD", label: "Reverting", abort: "git revert --abort" },
];

/** One call that prints where git keeps each state file, one path per line in the order of `STATE_FILES`; the path is relative to the repository root, or absolute in a linked worktree. */
export const PROGRESS_ARGS: string[] = ["rev-parse", ...STATE_FILES.flatMap((s) => ["--git-path", s.file])];

const lines = (text: string): string[] =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

/**
 * The operation in progress, from the paths git printed and the ones `ls -d` found to exist.
 *
 * @param printed - The stdout of the `PROGRESS_ARGS` call.
 * @param listed - The stdout of `ls -d` over those paths; a missing path is simply absent from it.
 * @returns The first operation, in merge, cherry-pick, revert order, whose file is listed; nothing when none is, or when git did not print all three paths.
 */
export function progressOf(printed: string, listed: string): Progress | undefined {
  const where = lines(printed);
  if (where.length !== STATE_FILES.length) return undefined;
  const found = new Set(lines(listed));
  return STATE_FILES.find((s, i) => found.has(where[i]!))?.kind;
}

/** The paths of the three state files in `printed`, for the existence check; none when git did not print all three. */
export function progressPaths(printed: string): string[] {
  const where = lines(printed);
  return where.length === STATE_FILES.length ? where : [];
}

/**
 * The branch line's chip for an operation.
 *
 * @param kind - The operation in progress.
 * @returns The chip's label and a tooltip on how to finish the operation from a terminal.
 */
export function progressChip(kind: Progress): { label: string; tooltip: string } {
  const state = STATE_FILES.find((s) => s.kind === kind)!;
  return {
    label: state.label,
    tooltip: `${state.label}: resolve the conflicts and commit from a terminal, or run ${state.abort} to give up.`,
  };
}
