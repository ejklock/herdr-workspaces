// The workspace popup as a program for the shared view loop: what it reads from Herdr as subscriptions, then the program.
// The loop looks at each reading when the view is drawn and sends a message only when the value changed. The subscriptions
// that keep a view's store current are here too, for the header chip, which follows the store the same way.
import { reading, type Program, type SourceHost, type Sub } from "@herdr-ade/view-program";
import { storeHome, storePaths, type Store } from "#kernel/store.ts";
import { init, type SwitcherCommand, type SwitcherModel, type SwitcherMsg } from "./model.ts";
import type { FollowReads, StoreFollow, StoreFollowMsg } from "./store-follow.ts";
import { update } from "./update.ts";
import { view } from "./view.ts";
import type { Theme } from "./workspace-look.ts";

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

/** The values the popup reads from Herdr, each a plain value. */
export type SwitcherReads = FollowReads & {
  readonly theme: () => Theme;
  /** What the shared state holds for the active workspace. */
  readonly activeId: () => unknown;
  /** What the shared state holds for the open-in-new-window request. */
  readonly openRequest: () => unknown;
};

/**
 * The popup's subscriptions.
 *
 * @param {SwitcherReads} reads - What the readings read.
 * @param {StoreSource} source - Follows the store's file.
 * @returns {(model: SwitcherModel) => readonly Sub<SwitcherMsg>[]} The subscriptions wanted for a model.
 */
function subscriptionsOf(
  reads: SwitcherReads,
  source: StoreSource,
): (model: SwitcherModel) => readonly Sub<SwitcherMsg>[] {
  return (model) => [
    reading("theme", reads.theme, (theme): SwitcherMsg => ({ type: "themeRead", theme })),
    reading("active", reads.activeId, (id): SwitcherMsg => ({ type: "activeRead", id })),
    reading("open-request", reads.openRequest, (request): SwitcherMsg => ({ type: "openRequestRead", request })),
    ...followSubscriptions(model, reads, source),
  ];
}

/**
 * The popup's program.
 *
 * @param {SwitcherReads} reads - What its readings read from Herdr.
 * @param {StoreSource} source - Follows the store's file.
 * @returns {Program<SwitcherModel, SwitcherMsg, SwitcherCommand>} The program to mount.
 */
export function switcherProgram(
  reads: SwitcherReads,
  source: StoreSource,
): Program<SwitcherModel, SwitcherMsg, SwitcherCommand> {
  return { init, update, view, subscriptions: subscriptionsOf(reads, source) };
}
