// Reads the store a new space is made against, for every role that makes one.
import { runHost } from "#adapters/host.ts";
import { settledStore, type Store } from "#kernel/store.ts";

/**
 * The store to make a new space from: the one already followed when it holds workspaces, else what the file holds.
 *
 * @param {Store} store - The store already followed.
 * @param {string} path - The store file.
 * @returns {Promise<Store>} The store to use; the followed one when the file cannot be read.
 */
export const settleStore = (store: Store, path: string): Promise<Store> =>
  settledStore(store, (file) => runHost({ verb: "readTextFile", path: file }), path).catch(() => store);
