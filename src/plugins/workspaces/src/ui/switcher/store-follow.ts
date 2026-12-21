// Following the workspace store: the header chip and the popup draw the workspaces of a file other windows and mods write.
// The first frame draws the last store read (held in shared state); every read of the file then replaces it, and refreshes
// the shared copy only when it differs, so followers do not re-render each other. Pure: the file is read by a source the
// program is given (see `program.ts`), which runs the host calls.
import { serializeStore, storeFromShared, type Store } from "#kernel/store.ts";
import type { SetSharedCommand } from "./host-commands.ts";
import { STORE_CACHE_KEY } from "./keys.ts";

/** The folders the window's paths start from: the user's home, this window's app home and the shared `workspaces.home`. */
export type Homes = {
  readonly userHome: string;
  readonly appHome: string;
  readonly sharedHome: unknown;
};

/** What a view that follows the store keeps in its model. */
export type StoreFollow = {
  /** The store the view draws. */
  readonly store: Store;
  /** What the shared copy of the store held at the last look. */
  readonly cache: unknown;
  /** Whether the first look at the shared copy has given the view its first store. */
  readonly seeded: boolean;
  /** Where the store lives; none until the first look at the host. */
  readonly homes: Homes | null;
};

/** The state of a view that has not looked at the host yet. */
export const NOT_FOLLOWING: StoreFollow = {
  store: storeFromShared(undefined),
  cache: undefined,
  seeded: false,
  homes: null,
};

/** The messages of following the store. */
export type StoreFollowMsg =
  | { readonly type: "homesRead"; readonly homes: Homes }
  | { readonly type: "storeCacheRead"; readonly value: unknown }
  | { readonly type: "storeFileRead"; readonly store: Store };

/** Whether a message is one of those of following the store. */
export const isStoreFollowMsg = (msg: { readonly type: string }): msg is StoreFollowMsg =>
  msg.type === "homesRead" || msg.type === "storeCacheRead" || msg.type === "storeFileRead";

/**
 * What a message of following the store changes in a model, and the shared copy it asks to refresh.
 *
 * @param {Model} model - The view's model.
 * @param {StoreFollowMsg} msg - The message.
 * @returns {readonly [Model, readonly SetSharedCommand[]]} The model, the same object when nothing changed, and the commands.
 */
export function followStore<Model extends StoreFollow>(
  model: Model,
  msg: StoreFollowMsg,
): readonly [Model, readonly SetSharedCommand[]] {
  switch (msg.type) {
    case "homesRead":
      return [{ ...model, homes: msg.homes }, []];
    case "storeCacheRead":
      // The first look gives the first frame its store; the file's reads replace it, and a later change of the copy does not.
      return [
        { ...model, cache: msg.value, seeded: true, store: model.seeded ? model.store : storeFromShared(msg.value) },
        [],
      ];
    case "storeFileRead": {
      const text = serializeStore(msg.store);
      const shown = text === serializeStore(model.store) ? model : { ...model, store: msg.store };
      const stale = text !== serializeStore(storeFromShared(model.cache));
      return [shown, stale ? [{ type: "setShared", key: STORE_CACHE_KEY, value: msg.store }] : []];
    }
  }
}

/** What the subscriptions of following the store read from Herdr, each as a plain value. */
export type FollowReads = {
  /** The folders the paths start from. */
  readonly homes: () => Homes;
  /** What the shared copy of the store holds. */
  readonly storeCache: () => unknown;
};
