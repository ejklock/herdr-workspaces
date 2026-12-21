// Following the workspace store as subscriptions, for the programs of the views that draw it (the header chip and the popup):
// the shared copy, the homes until they are known, and then the store's file through a source the program is given. The
// model and messages of following are in `../switcher/store-follow.ts`; this module imports no view.
import { reading, type SourceHost, type Sub } from "@herdr-ade/view-program";
import { storeHome, storePaths, type Store } from "#kernel/store.ts";
import type { FollowReads, StoreFollow, StoreFollowMsg } from "#ui/switcher/store-follow.ts";

/**
 * Follows the store's file: starts reading it and sends each store it reads to `onStore`, with every host call in a task
 * of `host`, which the view owns.
 *
 * @param {{ dir: string, file: string }} paths - The store's folder, which is watched, and its file.
 * @param {Store} previous - The store to keep while a read fails.
 * @param {(store: Store) => void} onStore - Receives the store of each read that settled.
 * @param {SourceHost} host - Starts the tasks the source runs its host calls in.
 * @returns {() => void} Stops following.
 */
export type StoreSource = (
  paths: { readonly dir: string; readonly file: string },
  previous: Store,
  onStore: (store: Store) => void,
  host: SourceHost,
) => () => void;

/**
 * The subscriptions that keep a view's store current: the shared copy, the homes until they are known, and then the file.
 *
 * @param {StoreFollow} model - The view's model.
 * @param {FollowReads} reads - What the readings read.
 * @param {StoreSource} source - Follows the store's file.
 * @returns {Sub<StoreFollowMsg>[]} The subscriptions wanted for this model.
 */
export function followSubscriptions(
  model: StoreFollow,
  reads: FollowReads,
  source: StoreSource,
): Sub<StoreFollowMsg>[] {
  const subs: Sub<StoreFollowMsg>[] = [
    reading("store-cache", reads.storeCache, (value): StoreFollowMsg => ({ type: "storeCacheRead", value })),
  ];
  if (model.homes === null) {
    subs.push(reading("store-homes", reads.homes, (homes): StoreFollowMsg => ({ type: "homesRead", homes })));
    return subs;
  }
  const paths = storePaths(storeHome(model.homes.sharedHome, model.homes.appHome));
  subs.push({
    key: `store-file:${paths.file}`,
    kind: "source",
    start: (send, host) => source(paths, model.store, (store) => send({ type: "storeFileRead", store }), host),
  });
  return subs;
}
