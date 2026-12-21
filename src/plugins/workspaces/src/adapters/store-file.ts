// The one writer of the workspace store file. Every change to the store, from a dialog, the menu or the spaces list, is read from
// the file, applied and written back here, through the host's file verbs, so that no role writes the file its own way.
import { appHome, shared, spaces } from "herdr";
import { runHost } from "#adapters/host.ts";
import { ensureStoreDir, storeHome, storePaths, updateStore, type Outcome, type Store } from "#kernel/store.ts";
import {
  applyDialogChange,
  type ChangeStoreCommand,
  type StoreRefusedMsg,
  type StoreWrittenMsg,
} from "#ui/name-dialog/index.ts";
import { ACTIVE_KEY } from "#ui/switcher/keys.ts";

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** The store file this window uses, and the folder it lives in. */
export const storeFile = (): { dir: string; file: string } =>
  storePaths(storeHome(shared("workspaces.home"), appHome()));

/**
 * Applies a change to the store file: reads the file, makes the changed store and writes it back only if no other window changed
 * the file meanwhile, trying again on the fresh content when one did.
 *
 * @param {string} file - The store file.
 * @param {(store: Store) => Outcome} change - The change to make to the store the file holds.
 * @returns {Promise<Outcome>} The written store, or the reason the change was refused or could not be written.
 */
export function changeStoreFile(file: string, change: (store: Store) => Outcome): Promise<Outcome> {
  return updateStore(
    {
      read: (path) => runHost({ verb: "readTextFile", path }),
      write: (path, text, expected) => runHost({ verb: "writeTextFile", path, text, expected }),
    },
    file,
    change,
  );
}

/**
 * Applies the change a dialog asked for to the store file: makes the folder, then changes the file. What the host holds that the
 * change reads (the active workspace and the spaces Herdr lists) is read once the folder exists, as the write starts.
 *
 * @param {ChangeStoreCommand} command - The change to write.
 * @returns {Promise<StoreWrittenMsg | StoreRefusedMsg>} The change as written, with the id of the workspace it made; or the
 *   reason it was refused or could not be written. Never rejects.
 */
export async function changeStoreForDialog(command: ChangeStoreCommand): Promise<StoreWrittenMsg | StoreRefusedMsg> {
  try {
    const { dir, file } = storeFile();
    const made = await ensureStoreDir((cmd, args) => runHost({ verb: "exec", command: cmd, args }), dir);
    if (made.error) return { type: "storeRefused", error: `Could not save: ${made.error}` };
    const active = shared(ACTIVE_KEY);
    const world = { active: typeof active === "string" ? active : null, spaces: spaces() };
    let created: string | undefined;
    const result = await changeStoreFile(file, (store) => {
      const applied = applyDialogChange(store, command.change, world);
      created = applied.created;
      return applied.outcome;
    });
    if ("error" in result) return { type: "storeRefused", error: result.error };
    return { type: "storeWritten", change: command.change, created };
  } catch (error) {
    return { type: "storeRefused", error: `Could not save: ${messageOf(error)}` };
  }
}
