import type { MenuItem, MenuTarget, Section } from "./menus.ts";
import type { FileChange } from "./status.ts";

export type { Section };

/** One file row of the changes list: the selection key (the same path in two sections is two rows), its section and path. */
export type Entry = { key: string; section: Section; path: string };

/** One row of the files column: a section header, a file, or the text of an open Changes section with no files. */
export type ColumnRow =
  | { kind: "header"; key: string; section: Section; count: number; folded: boolean }
  | { kind: "file"; key: string; section: Section; path: string; file: FileChange }
  | { kind: "empty"; key: string };

/** A drawn section: its files and whether it is folded. */
export type SectionFiles = { section: Section; files: readonly FileChange[]; folded: boolean };

/** What a click on a row does: fold or unfold its section, or show its file. */
export type Click = { kind: "toggle"; section: Section } | { kind: "show"; entry: Entry };

/** The popup menu a right-click on a row opens: the row it names and its items. */
export type RowMenu = { target: MenuTarget; items: MenuItem[] };

/** The selection key of a file row: the same path in two sections is two rows. */
export const selectionKey = (section: Section, path: string): string => `${section}:${path}`;

const headerKey = (section: Section): string => `header:${section}`;

const EMPTY_KEY = "empty:changes";

/**
 * The rows of the files column, in order.
 *
 * Each section gives its header, then one row per file unless it is folded; an open Changes section
 * with no files gives one empty-text row after its header. Every key is unique and the same for
 * the same row across builds.
 *
 * @param sections - The drawn sections in order, with their files and fold state.
 * @returns The column rows.
 */
export function filesColumnRows(sections: readonly SectionFiles[]): ColumnRow[] {
  const rows: ColumnRow[] = [];
  for (const { section, files, folded } of sections) {
    rows.push({ kind: "header", key: headerKey(section), section, count: files.length, folded });
    if (folded) continue;
    for (const file of files) rows.push({ kind: "file", key: selectionKey(section, file.path), section, path: file.path, file });
    if (section === "changes" && files.length === 0) rows.push({ kind: "empty", key: EMPTY_KEY });
  }
  return rows;
}

/**
 * What a click on the row with `key` does.
 *
 * @param rows - The column rows as drawn.
 * @param key - The key the list reported.
 * @returns A fold of the header's section, the file to show, or none for the empty-text row or a key no longer listed.
 */
export function clickOf(rows: readonly ColumnRow[], key: string): Click | undefined {
  const row = rows.find(r => r.key === key);
  if (row?.kind === "header") return { kind: "toggle", section: row.section };
  if (row?.kind === "file") return { kind: "show", entry: { key: row.key, section: row.section, path: row.path } };
  return undefined;
}

/**
 * The menu a right-click on the row with `key` opens.
 *
 * A Changes file offers "Stage changes", a Staged Changes file "Unstage changes"; the Changes header
 * offers "Stage all changes" while it has files, the Staged Changes header "Unstage all changes".
 *
 * @param rows - The column rows as drawn.
 * @param key - The key the list reported.
 * @returns The target and items, or none for a Merge Changes row, the empty-text row or a key no longer listed.
 */
export function menuOf(rows: readonly ColumnRow[], key: string): RowMenu | undefined {
  const row = rows.find(r => r.key === key);
  if (row?.kind === "file") {
    if (row.section === "changes") return { target: { kind: "file", section: row.section, path: row.path }, items: [{ id: "stage", label: "Stage changes" }] };
    if (row.section === "staged") return { target: { kind: "file", section: row.section, path: row.path }, items: [{ id: "unstage", label: "Unstage changes" }] };
  }
  if (row?.kind === "header") {
    if (row.section === "changes" && row.count > 0) return { target: { kind: "section", section: row.section }, items: [{ id: "stage-all", label: "Stage all changes" }] };
    if (row.section === "staged") return { target: { kind: "section", section: row.section }, items: [{ id: "unstage-all", label: "Unstage all changes" }] };
  }
  return undefined;
}
