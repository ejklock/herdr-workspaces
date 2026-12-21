// The file tree as a program for the shared loop, and the adapters of its own commands. What it reads from Herdr and runs on the
// machine is handed in; nothing here calls Herdr.
import { reading, type Adapters, type Program, type SourceSub, type Sub } from "@herdr-ade/view-program";
import { fileTreeAdapters, commandFailed, type FileTreeEffects } from "./effects.ts";
import {
  REFRESH_MS,
  init,
  type FileTreeCommand,
  type FileTreeModel,
  type FileTreeMsg,
  type Theme,
  type Where,
} from "./model.ts";
import { update } from "./update.ts";
import { view } from "./view.ts";

/** A watch of one folder that is waiting for a change: `wake` settles when something in the folder changed, `cancel` releases the watch. */
export type FolderWatch = {
  readonly wake: PromiseLike<unknown>;
  readonly cancel: () => void;
};

/** What the tree is given: what it reads from Herdr and the calls its commands make. */
export type FileTreeWorld = FileTreeEffects & {
  /** What decides which folder the tree shows: the focus and the active space. */
  readonly readWhere: () => Where;
  /** The app's theme colors and whether the app is dark. */
  readonly readLook: () => { readonly theme: Theme; readonly dark: boolean };
  /** Starts waiting for a change in a folder. */
  readonly watchFolder: (root: string) => FolderWatch;
};

/** The program and the adapters of its own commands. */
export type FileTree = {
  readonly program: Program<FileTreeModel, FileTreeMsg, FileTreeCommand>;
  readonly adapters: Adapters<FileTreeCommand, FileTreeMsg>;
};

/**
 * The source that waits for the folder's changes, one after the other, and sends a message for each. A watch that fails ends the
 * source with a message that says which folder. It is released when the source stops.
 *
 * @param {string} root - The folder to watch.
 * @param {FileTreeWorld["watchFolder"]} watchFolder - Starts waiting for a change in a folder.
 * @returns {SourceSub<FileTreeMsg>} The subscription to want while the folder is to be watched.
 */
function folderSource(root: string, watchFolder: FileTreeWorld["watchFolder"]): SourceSub<FileTreeMsg> {
  return {
    key: `watch:${root}`,
    kind: "source",
    start: (send, host) => {
      let live = true;
      let waiting: FolderWatch | undefined;
      host.spawn(async () => {
        try {
          while (live) {
            waiting = watchFolder(root);
            // oxlint-disable-next-line eslint/no-await-in-loop -- each change is waited for after the last one was sent
            await waiting.wake;
            if (live) send({ type: "folderChanged" });
          }
        } catch {
          if (live) send({ type: "watchLost", root });
        }
      });
      return () => {
        live = false;
        waiting?.cancel();
      };
    },
  };
}

/**
 * The subscriptions wanted for a model: what Herdr holds that the tree shows, the tick that lists the folders again, and the
 * watch of a folder on this computer, which lists them again as soon as something in it changes.
 *
 * @param {FileTreeWorld} world - What the readings read and the watch waits on.
 * @returns {(model: FileTreeModel) => readonly Sub<FileTreeMsg>[]} The subscriptions wanted for a model.
 */
function subscriptionsOf(world: FileTreeWorld): (model: FileTreeModel) => readonly Sub<FileTreeMsg>[] {
  return (model) => [
    reading("where", world.readWhere, (where): FileTreeMsg => ({ type: "whereRead", where })),
    reading("look", world.readLook, ({ theme, dark }): FileTreeMsg => ({ type: "lookRead", theme, dark })),
    { key: "refresh", kind: "tick", ms: REFRESH_MS, toMsg: (): FileTreeMsg => ({ type: "refreshTicked" }) },
    ...(model.root !== undefined && model.on === null && model.lostWatch !== model.root
      ? [folderSource(model.root, world.watchFolder)]
      : []),
  ];
}

/**
 * The tree: its program and the adapters of its commands.
 *
 * @param {FileTreeWorld} world - What the tree reads and the calls it makes.
 * @returns {FileTree} The program to mount and the adapters to run its commands.
 */
export function fileTree(world: FileTreeWorld): FileTree {
  return {
    program: { init, update, view, subscriptions: subscriptionsOf(world) },
    adapters: fileTreeAdapters(world),
  };
}

export { commandFailed };
