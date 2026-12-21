// What the sidebar's other files still import from the workspace switcher: the live workspace store a view follows, the
// dialog that edits a workspace, and the active-workspace key and the icon and color of a workspace. The popup itself is the
// program in ui/switcher, and the header's and the popup's shared pieces live there too.

import { appHome, exec, openOverlay, readTextFile, setShared, shared, watchFolder } from "herdr";
import {
  ensureStoreDir,
  readStoreOnce,
  serializeStore,
  storeFromShared,
  storeHome,
  storePaths,
} from "#kernel/store.ts";
import { STORE_CACHE_KEY } from "#ui/switcher/keys.ts";
import { workspaceDialogSpec } from "#ui/switcher/workspace-look.ts";

export { ACTIVE_KEY } from "#ui/switcher/keys.ts";
export { iconPath, workspaceColor } from "#ui/switcher/workspace-look.ts";

/**
 * Keeps `view.store` current while the view lives: other windows and mods write the file.
 * The first frame draws the last store read (held in shared state); every file read then replaces it,
 * and refreshes the shared copy only when it differs, so followers do not re-render each other.
 * `view.storeRead` turns true once a file read has settled, whether the file was found or absent; a read that rejects
 * leaves the last store in place and the loop waits on the folder and reads again.
 */
export function followWorkspaceStore(view, cx) {
  view.store = storeFromShared(shared(STORE_CACHE_KEY));
  const { dir, file } = storePaths(storeHome(shared("workspaces.home"), appHome()));
  cx.spawn(async (cx) => {
    await ensureStoreDir(exec, dir).catch(() => undefined);
    for (;;) {
      const { store, read } = await readStoreOnce(readTextFile, file, view.store);
      view.store = store;
      if (read) {
        if (serializeStore(view.store) !== serializeStore(storeFromShared(shared(STORE_CACHE_KEY))))
          setShared(STORE_CACHE_KEY, view.store);
        view.storeRead = true;
      }
      cx.notify();
      await watchFolder(dir);
    }
  });
}

export function openWorkspaceDialog(workspace) {
  openOverlay(workspaceDialogSpec(workspace));
}
