// The sources that follow the workspace store's file: other windows and mods write it, so after each read a source waits
// for the folder to change and reads again. Every host call of a source runs in a task the view owns, so the follow ends
// with its key or with the view; the calls go through the host interpreter.
import { appHome, shared } from "herdr";
import type { SourceHost } from "@herdr-ade/view-program";
import { runHost } from "#adapters/host.ts";
import type { HostResults } from "#adapters/host.ts";
import {
  ensureStoreDir,
  readStoreOnce,
  serializeStore,
  storeFromShared,
  storeHome,
  storePaths,
  type Store,
} from "#kernel/store.ts";
import { STORE_CACHE_KEY } from "#ui/switcher/keys.ts";
import type { StoreSource } from "#ui/store-follow/program.ts";

/** What a follow starts from, worked out inside its task: the store's folder and file, the store to keep while a read fails, and who is told of each store read. */
type Following = {
  readonly paths: { readonly dir: string; readonly file: string };
  readonly previous: Store;
  readonly onStore: (store: Store) => void;
};

/**
 * Runs a follow in one task of the view: makes the store's folder, then reads the file, hands over the store of each read
 * that settled (a file found, valid or not, or absent; a read that rejects keeps the last store and the follow waits on
 * the folder), and waits for the folder to change. A read that rejects does not fail the task; a folder watch that rejects does.
 *
 * @param {SourceHost} host - Starts the task the view owns.
 * @param {() => Following} begin - Gives what the follow starts from; it runs inside the task.
 * @returns {() => void} Stops following: ends the wait on the folder and lets the loop finish.
 */
function follow(host: SourceHost, begin: () => Following): () => void {
  let stopped = false;
  let watching: HostResults["watchFolder"] | null = null;
  host.spawn(async () => {
    const { paths, previous, onStore } = begin();
    await ensureStoreDir((command, args) => runHost({ verb: "exec", command, args }), paths.dir).catch(() => undefined);
    let store: Store = previous;
    while (!stopped) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- each read waits for the folder to change after the last one
      const read = await readStoreOnce((path) => runHost({ verb: "readTextFile", path }), paths.file, store);
      if (stopped) return;
      store = read.store;
      if (read.read) onStore(store);
      watching = runHost({ verb: "watchFolder", path: paths.dir });
      // oxlint-disable-next-line eslint/no-await-in-loop -- the wait is the loop's pace
      await watching;
    }
  });
  return () => {
    stopped = true;
    watching?.cancel();
  };
}

/**
 * Follows the store's file at the paths a program already knows.
 *
 * @param {{ dir: string, file: string }} paths - The store's folder, which is watched, and its file.
 * @param {Store} previous - The store to keep while a read fails.
 * @param {(store: Store) => void} onStore - Receives the store of each read that settled.
 * @param {SourceHost} host - Starts the task the view owns.
 * @returns {() => void} Stops following.
 */
export const followStoreFile: StoreSource = (paths, previous, onStore, host) =>
  follow(host, () => ({ paths, previous, onStore }));

/**
 * Follows the file of the store this window uses: the folder comes from the shared `workspaces.home` or this window's own
 * app home. Each store read replaces what `onStore` was given before, and refreshes the shared copy when it differs, so
 * the first frame of a window opened later draws it.
 *
 * @param {(store: Store) => void} onStore - Receives the store of each read that settled.
 * @param {SourceHost} host - Starts the task the view owns.
 * @returns {() => void} Stops following.
 */
export function followWorkspaceStore(onStore: (store: Store) => void, host: SourceHost): () => void {
  return follow(host, () => ({
    paths: storePaths(storeHome(shared("workspaces.home"), appHome())),
    previous: storeFromShared(shared(STORE_CACHE_KEY)),
    onStore: (store) => {
      if (serializeStore(store) !== serializeStore(storeFromShared(shared(STORE_CACHE_KEY)))) {
        runHost({ verb: "setShared", key: STORE_CACHE_KEY, value: store });
      }
      onStore(store);
    },
  }));
}
