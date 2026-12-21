// The changes the dialogs make to the workspace store, as plain data, and what each one does to a store. Pure: no Herdr, no kit.
import {
  activeWorkspace,
  createGroup,
  createWorkspace,
  deleteWorkspace,
  moveToGroup,
  newGroupId,
  newWorkspaceId,
  renameGroup,
  renameWorkspace,
  type Outcome,
  type SpaceRef,
  type Store,
  type WorkspaceFields,
} from "#kernel/store.ts";

/** One change a dialog asks of the store file. */
export type StoreChange =
  /** Makes a workspace when `id` is none, else changes the one it names. */
  | { readonly kind: "saveWorkspace"; readonly id: string | undefined; readonly fields: WorkspaceFields }
  | { readonly kind: "deleteWorkspace"; readonly id: string }
  | { readonly kind: "renameGroup"; readonly group: string; readonly name: string }
  /** Makes a group in the active workspace, and puts `space` in it when one is named. */
  | { readonly kind: "newGroup"; readonly name: string; readonly space: string | undefined };

/** The command that writes a change to the store file. */
export type ChangeStoreCommand = { readonly type: "changeStore"; readonly change: StoreChange };

/** What the host holds that a change reads when it is applied: the active workspace and the spaces Herdr lists. */
export type StoreWorld = {
  readonly active: string | null;
  readonly spaces: readonly SpaceRef[];
};

/** The answer to a change that was written: the change, and the id of the workspace it made. */
export type StoreWrittenMsg = {
  readonly type: "storeWritten";
  readonly change: StoreChange;
  readonly created: string | undefined;
};

/** The answer to a change that was refused or could not be written, with the reason to show. */
export type StoreRefusedMsg = { readonly type: "storeRefused"; readonly error: string };

/** What a change did to a store: the outcome, and the id of the workspace it made. */
export type Applied = { readonly outcome: Outcome; readonly created: string | undefined };

/**
 * What a change does to the store the file holds now.
 *
 * @param {Store} store - The store as the file holds it.
 * @param {StoreChange} change - The change.
 * @param {StoreWorld} world - The active workspace and the spaces, which a new group reads.
 * @returns {Applied} The changed store or the reason it is refused, and the id of the workspace made.
 */
export function applyDialogChange(store: Store, change: StoreChange, world: StoreWorld): Applied {
  switch (change.kind) {
    case "saveWorkspace":
      return saveWorkspace(store, change);
    case "deleteWorkspace":
      return { outcome: { store: deleteWorkspace(store, change.id) }, created: undefined };
    case "renameGroup":
      return { outcome: renameGroup(store, change.group, change.name), created: undefined };
    case "newGroup":
      return { outcome: newGroup(store, change, world), created: undefined };
  }
}

function saveWorkspace(store: Store, change: Extract<StoreChange, { kind: "saveWorkspace" }>): Applied {
  const { id, fields } = change;
  if (id === undefined) {
    const created = newWorkspaceId(store, fields.name);
    return { outcome: createWorkspace(store, fields, created), created };
  }
  if (!store.workspaces.some((w) => w.id === id)) {
    return { outcome: { error: "This workspace no longer exists." }, created: undefined };
  }
  return { outcome: renameWorkspace(store, id, fields), created: undefined };
}

function newGroup(store: Store, change: Extract<StoreChange, { kind: "newGroup" }>, world: StoreWorld): Outcome {
  const workspace = activeWorkspace(store, world.active)?.id;
  const id = newGroupId(store, change.name);
  const made = createGroup(store, workspace, change.name, id);
  if ("error" in made || change.space === undefined) return made;
  return moveToGroup(made.store, world.active, world.spaces, change.space, id);
}
