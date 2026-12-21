// What the chooser's list shows and what "Create space" would use. Pure: no Herdr, no kit.
import { folderChild, folderParent, folderToCreate } from "#kernel/folders.ts";
import type { FolderChooserModel } from "./model.ts";

/** One row of the list: the folder above, or a child folder with its absolute path. */
export type ChooserEntry =
  | { readonly kind: "up"; readonly path: string }
  | { readonly kind: "folder"; readonly name: string; readonly git: boolean; readonly path: string };

/**
 * The rows the list draws: the folder above where there is one, then the child folders.
 *
 * @param {FolderChooserModel} model - The chooser's model.
 * @returns {readonly ChooserEntry[]} The rows in order.
 */
export function entriesOf(model: FolderChooserModel): readonly ChooserEntry[] {
  const { folder } = model;
  if (folder === undefined) return [];
  const up = folderParent(folder);
  return [
    ...(up === undefined ? [] : [{ kind: "up", path: up } as const]),
    ...model.rows.map((row) => ({ kind: "folder", ...row, path: folderChild(folder, row.name) }) as const),
  ];
}

/**
 * The folder "Create space" would use now: the selected row's folder, else the listed folder; never text that was not listed.
 *
 * @param {FolderChooserModel} model - The chooser's model.
 * @returns {string | undefined} The folder, or none when creating is refused.
 */
export function createFolder(model: FolderChooserModel): string | undefined {
  const entry = entriesOf(model)[model.at];
  const selected =
    entry === undefined ? undefined : entry.kind === "up" ? ({ up: true } as const) : { name: entry.name };
  return folderToCreate({
    typed: model.text,
    folder: model.folder,
    selected,
    pending: model.pending,
    failed: model.message !== undefined,
  });
}

/**
 * Whether "Create space" can be pressed: the space is not already being made and there is a folder to make it in.
 *
 * @param {FolderChooserModel} model - The chooser's model.
 * @returns {boolean} True when pressing it would make the space.
 */
export const canCreate = (model: FolderChooserModel): boolean => !model.made && createFolder(model) !== undefined;
