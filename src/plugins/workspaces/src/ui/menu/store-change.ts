// The changes a menu item makes to the store file, as plain data: the menu asks for one and the host applies it to the store
// the file holds. Pure: it imports no Herdr.
import { assignSpace, deleteGroup, moveToGroup, type Outcome, type SpaceRef, type Store } from "#kernel/store.ts";

/** A change a menu item makes: assign a space to a workspace, put it in a group, or delete a group. */
export type StoreChange =
  | { readonly kind: "assign"; readonly space: string; readonly workspace: string | undefined }
  | {
      readonly kind: "group";
      readonly space: string;
      readonly group: string | undefined;
      /** The active workspace's id, whose groups the space may join. */
      readonly active: string | null;
      /** Every space Herdr lists, which decide whether the space is shown in that workspace. */
      readonly spaces: readonly SpaceRef[];
    }
  | { readonly kind: "deleteGroup"; readonly group: string };

/**
 * Applies a change to a store.
 *
 * @param {Store} store - The store the file holds.
 * @param {StoreChange} change - The change to make.
 * @returns {Outcome} The changed store, or why the change was refused.
 */
export function applyStoreChange(store: Store, change: StoreChange): Outcome {
  switch (change.kind) {
    case "assign":
      return { store: assignSpace(store, change.space, change.workspace) };
    case "group":
      return moveToGroup(store, change.active, change.spaces, change.space, change.group);
    case "deleteGroup":
      return deleteGroup(store, change.group);
  }
}
