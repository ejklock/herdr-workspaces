// What the column lists from its model: the sections that are drawn, their rows and entries, the note under a cut list and the text of
// an empty section. Pure: no Herdr, no kit.
import { isFolded } from "#list/branches.ts";
import {
  filesColumnRows,
  sectionsColumnRows,
  selectionKey,
  type ColumnRow,
  type Entry,
  type Section,
  type SectionRow,
} from "#list/column-rows.ts";
import { graphFolded } from "#list/graph.ts";
import { emptyMessage, type FileChange } from "#list/status.ts";
import { emptyChangesText } from "#list/target.ts";
import type { ChangesModel } from "./model.ts";

/** The files of one section of the working tree. */
export function filesOf({ snapshot }: ChangesModel, section: Section): readonly FileChange[] {
  return section === "merge" ? snapshot.conflicts : section === "staged" ? snapshot.staged : snapshot.changes;
}

/** The sections to draw in order: Merge Changes and Staged Changes only while they hold files, Changes always. */
export function drawnSections(model: ChangesModel): Section[] {
  return (["merge", "staged", "changes"] as const).filter((s) => s === "changes" || filesOf(model, s).length > 0);
}

/** Whether a section is folded. */
export const folded = (model: ChangesModel, section: Section): boolean => isFolded(model.folded, section);

/** The rows of the drawn sections in order; with `visibleOnly`, only those of sections that are not folded. */
export function entriesOf(model: ChangesModel, visibleOnly: boolean): Entry[] {
  return drawnSections(model)
    .filter((section) => !visibleOnly || !folded(model, section))
    .flatMap((section) =>
      filesOf(model, section).map((file) => ({ key: selectionKey(section, file.path), section, path: file.path })),
    );
}

/** The rows of the files column. */
export function rowsOf(model: ChangesModel): ColumnRow[] {
  return filesColumnRows(
    drawnSections(model).map((section) => ({
      section,
      files: filesOf(model, section),
      folded: folded(model, section),
    })),
  );
}

/** The rows of the sections column in draw order: Branches, Commits, Stashes, Worktrees and Graph, each with its fold state from the shared value. */
export function sectionRowsOf({ snapshot, folded: stored }: ChangesModel): SectionRow[] {
  const { branches, branchCommits, stashes, worktrees, graph } = snapshot;
  return sectionsColumnRows({
    branches,
    commits: branchCommits,
    stashes,
    worktrees,
    graph,
    isFolded: (id) => (id === "graph" ? graphFolded(stored) : isFolded(stored, id)),
  });
}

/** The text of an empty Changes section: the full empty message when nothing is listed anywhere, else that no changes are unstaged. */
export function emptyText({ snapshot }: ChangesModel): string {
  return emptyChangesText({ staged: snapshot.staged, changes: snapshot.changes, conflicts: snapshot.conflicts }) ===
    "unstaged"
    ? "No unstaged changes"
    : emptyMessage({ error: snapshot.error, loading: snapshot.loading, root: snapshot.root });
}

/** The note under the files when they are only the first of more: of the open commit's, or of the changed files. */
export function cutNote({ snapshot }: ChangesModel): string | undefined {
  const mode = snapshot.commitMode;
  if (mode === undefined) return snapshot.limited ? "Showing the first 1,000 changed files" : undefined;
  return mode.state.kind === "ready" && mode.state.total > mode.state.files.length
    ? `Showing the first ${mode.state.files.length.toLocaleString("en-US")} of ${mode.state.total.toLocaleString("en-US")} changed files`
    : undefined;
}
