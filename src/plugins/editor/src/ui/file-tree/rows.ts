// The rows the tree draws, worked out from the model. Pure: no Herdr, no kit.
import { TOTAL } from "#files/tree.ts";
import type { FileTreeModel } from "./model.ts";

/** One row of the tree. */
export type TreeRow = {
  /** The path under the root, which is also the row's identity. */
  readonly path: string;
  readonly name: string;
  readonly dir: boolean;
  /** Whether the folder is shown open. */
  readonly open: boolean;
  /** How many folders deep the row is. */
  readonly depth: number;
  /** The git mark of the file or folder, if it has one. */
  readonly mark: string | undefined;
};

/** How deep the tree draws; a folder deeper than this is left folded. */
const MAX_DEPTH = 40;

/** Adds the rows of the folder at `prefix`, each followed by its children when it is open, until the total is reached. */
function appendRows(model: FileTreeModel, prefix: string, depth: number, out: TreeRow[]): void {
  if (depth > MAX_DEPTH) return;
  for (const entry of model.entries.get(prefix) ?? []) {
    if (out.length >= TOTAL) return;
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    const open = model.folders.has(path);
    out.push({ path, name: entry.name, dir: entry.dir, open, depth, mark: model.marks[`${model.root}/${path}`] });
    if (entry.dir && open) appendRows(model, path, depth + 1, out);
  }
}

/**
 * The rows in drawing order: each folder's children follow it while it is open, down to the depth and total the tree allows.
 *
 * @param {FileTreeModel} model - The tree's model.
 * @returns {TreeRow[]} The rows, at most the tree's total.
 */
export function treeRows(model: FileTreeModel): TreeRow[] {
  const out: TreeRow[] = [];
  appendRows(model, "", 0, out);
  return out;
}
