// The source that follows the workspace store's file: other windows and mods write it, so after each read it waits for the
// folder to change and reads again. It is the one adapter of the store; the host calls go through the host interpreter.
import { runHost } from "#adapters/host.ts";
import type { HostResults } from "#adapters/host.ts";
import { ensureStoreDir, readStoreOnce, type Store } from "#kernel/store.ts";
import type { StoreSource } from "./store-follow.ts";

/**
 * Follows the store's file: makes its folder, then reads the file, hands over the store of each read that settled (a file
 * found, valid or not, or absent; a read that rejects keeps the last store and the loop waits on the folder), and waits
 * for the folder to change.
 *
 * @param {{ dir: string, file: string }} paths - The store's folder, which is watched, and its file.
 * @param {Store} previous - The store to keep while a read fails.
 * @param {(store: Store) => void} onStore - Receives the store of each read that settled.
 * @returns {() => void} Stops following: ends the wait on the folder and lets the loop finish.
 */
export const followStoreFile: StoreSource = (paths, previous, onStore) => {
  let stopped = false;
  let watching: HostResults["watchFolder"] | null = null;
  const follow = async (): Promise<void> => {
    await ensureStoreDir((command, args) => runHost({ verb: "exec", command, args }), paths.dir).catch(() => undefined);
    let store: Store = previous;
    for (;;) {
      if (stopped) return;
      // oxlint-disable-next-line eslint/no-await-in-loop -- each read waits for the folder to change after the last one
      const read = await readStoreOnce((path) => runHost({ verb: "readTextFile", path }), paths.file, store);
      if (stopped) return;
      store = read.store;
      if (read.read) onStore(store);
      watching = runHost({ verb: "watchFolder", path: paths.dir });
      // oxlint-disable-next-line eslint/no-await-in-loop -- the wait is the loop's pace
      await watching;
    }
  };
  void follow();
  return () => {
    stopped = true;
    watching?.cancel();
  };
};
