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
  /** Whether that watch also tells of the repository's git folder when it lies outside the folder. */
  readonly watchesGitOutside: () => boolean;
  /** Whether the window is on screen. */
  readonly readShown: () => boolean;
};

/** The program and the adapters of its own commands. */
export type FileTree = {
  readonly program: Program<FileTreeModel, FileTreeMsg, FileTreeCommand>;
  readonly adapters: Adapters<FileTreeCommand, FileTreeMsg>;
};

/** The message that asks for a refresh, which waits while the window is not on screen. */
const refreshNow = (world: FileTreeWorld, changed: boolean): FileTreeMsg => ({
  type: "refreshAsked",
  shown: world.readShown(),
  changed,
});

/** The tick: the slow one while the watch tells of every change the tree shows. */
const tick = (world: FileTreeWorld, watched: boolean): Sub<FileTreeMsg> => ({
  key: watched ? "refresh:watched" : "refresh",
  kind: "tick",
  ms: watched ? REFRESH_MS.watched : REFRESH_MS.alone,
  toMsg: () => refreshNow(world, false),
});

/**
 * The source that waits for the folder's changes, one after the other, and sends a message for each. A watch that fails ends the
 * source with a message that says which folder. It is released when the source stops.
 *
 * @param {string} root - The folder to watch.
 * @param {FileTreeWorld} world - Starts waiting for a change in a folder, and says whether the window is on screen.
 * @returns {SourceSub<FileTreeMsg>} The subscription to want while the folder is to be watched.
 */
function folderSource(root: string, world: FileTreeWorld): SourceSub<FileTreeMsg> {
  return {
    key: `watch:${root}`,
    kind: "source",
    start: (send, host) => {
      let live = true;
      let waiting: FolderWatch | undefined;
      host.spawn(async () => {
        try {
          while (live) {
            waiting = world.watchFolder(root);
            // oxlint-disable-next-line eslint/no-await-in-loop -- each change is waited for after the last one was sent
            await waiting.wake;
            if (live) send(refreshNow(world, true));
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
  const always: readonly Sub<FileTreeMsg>[] = [
    reading("where", world.readWhere, (where): FileTreeMsg => ({ type: "whereRead", where })),
    reading("look", world.readLook, ({ theme, dark }): FileTreeMsg => ({ type: "lookRead", theme, dark })),
  ];
  // Read only while a refresh is owed: the first draw that finds the window back pays it.
  const shownAgain = reading("shown", world.readShown, (shown): FileTreeMsg => ({ type: "shownRead", shown }));
  return ({ root, on, lostWatch, owed, gitInside }) => {
    const subs = owed ? [...always, shownAgain] : always;
    if (root === undefined || on !== null || lostWatch === root) return [...subs, tick(world, false)];
    return [...subs, tick(world, gitInside || world.watchesGitOutside()), folderSource(root, world)];
  };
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
