// The diff pane as a program for the shared loop, and the adapters of its own commands. What it reads from Herdr and runs on the
// machine is handed in; nothing here calls Herdr.
import type { AsyncContext } from "gpui-kit";
import { reading, type Adapters, type Program, type SourceSub, type Sub } from "@herdr-ade/view-program";
import type { ViewTarget } from "#changes/rows.ts";
import { diffPaneAdapters, commandFailed, type DiffPaneEffects } from "./effects.ts";
import {
  RELOAD_MS,
  init,
  watchRootOf,
  type DiffPaneCommand,
  type DiffPaneModel,
  type DiffPaneMsg,
  type Theme,
} from "./model.ts";
import type { ScrollPort } from "./scroll.ts";
import { update } from "./update.ts";
import { view } from "./view.ts";
import type { DiffPaneHandles } from "./view/handles.ts";

/** A watch of one folder that is waiting for a change: `wake` settles when something in the folder changed, `cancel` releases the watch. */
export type FolderWatch = {
  readonly wake: PromiseLike<unknown>;
  readonly cancel: () => void;
};

/** What the pane is given: what it reads from Herdr, the calls its commands make, and how its handles are made. */
export type DiffPaneWorld = DiffPaneEffects & {
  /** The file to show: the entry of the focused space in the shared slot, else the one in the props. */
  readonly readTarget: () => ViewTarget | undefined;
  /** Whether the person wants long lines wrapped. */
  readonly readWrap: () => boolean;
  readonly readTheme: () => Theme;
  /** The font family of the pane's text. */
  readonly readFont: () => string;
  /** Starts waiting for a change in a folder. */
  readonly watchFolder: (root: string) => FolderWatch;
  /** Whether the window is on screen. */
  readonly readShown: () => boolean;
  /** Makes the scroll handle and its port, once, when the view starts. */
  readonly makeHandles: (cx: AsyncContext) => DiffPaneHandles;
};

/** The program and the adapters of its own commands, which share the view's scroll port. */
export type DiffPane = {
  readonly program: Program<DiffPaneModel, DiffPaneMsg, DiffPaneCommand, DiffPaneHandles>;
  readonly adapters: Adapters<DiffPaneCommand, DiffPaneMsg>;
};

/**
 * The source that waits for the folder's changes, one after the other, and sends a message for each. A watch that fails ends the
 * source with a message that says which folder. It is released when the source stops.
 *
 * @param {string} root - The folder to watch.
 * @param {DiffPaneWorld} world - Starts waiting for a change in a folder, and says whether the window is on screen.
 * @returns {SourceSub<DiffPaneMsg>} The subscription to want while the folder is to be watched.
 */
function folderSource(root: string, world: DiffPaneWorld): SourceSub<DiffPaneMsg> {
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
            await waiting.wake;
            if (live) send({ type: "folderChanged", shown: world.readShown() });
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
 * The subscriptions wanted for a model: what Herdr holds that the pane shows, the folder watch of a file in the working tree,
 * and the tick that reads a file on another machine again.
 *
 * @param {DiffPaneWorld} world - What the readings read and the watch waits on.
 * @returns {(model: DiffPaneModel) => readonly Sub<DiffPaneMsg>[]} The subscriptions wanted for a model.
 */
function subscriptionsOf(world: DiffPaneWorld): (model: DiffPaneModel) => readonly Sub<DiffPaneMsg>[] {
  return (model) => {
    const root = watchRootOf(model.target);
    return [
      reading("target", world.readTarget, (target): DiffPaneMsg => ({ type: "targetRead", target })),
      reading("wrap", world.readWrap, (wrap): DiffPaneMsg => ({ type: "wrapRead", wrap })),
      reading("theme", world.readTheme, (theme): DiffPaneMsg => ({ type: "themeRead", theme })),
      reading("font", world.readFont, (font): DiffPaneMsg => ({ type: "fontRead", font })),
      // Read only while a read is owed: the first draw that finds the window back pays it.
      ...(model.owed
        ? [reading("shown", world.readShown, (shown): DiffPaneMsg => ({ type: "shownRead", shown }))]
        : []),
      ...(root !== undefined && model.lostWatch !== root ? [folderSource(root, world)] : []),
      ...(model.target?.on != null
        ? [
            {
              key: "reload",
              kind: "tick",
              ms: RELOAD_MS,
              toMsg: (): DiffPaneMsg => ({ type: "reloadTicked", shown: world.readShown() }),
            } as const,
          ]
        : []),
    ];
  };
}

/**
 * The pane for one view: its program and the adapters of its commands, which share the view's scroll port and the
 * repositories it has found a HEAD in. Make one for each view that starts, so two panes never share a list.
 *
 * @param {DiffPaneWorld} world - What the pane reads, the calls it makes and the handle maker.
 * @returns {DiffPane} The program to mount and the adapters to run its commands.
 */
export function diffPane(world: DiffPaneWorld): DiffPane {
  const held: { handles?: DiffPaneHandles } = {};
  const scroll = (): ScrollPort | undefined => held.handles?.scroll;
  return {
    program: {
      init,
      update,
      view,
      subscriptions: subscriptionsOf(world),
      handles: (cx) => {
        held.handles = world.makeHandles(cx);
        return held.handles;
      },
    },
    adapters: diffPaneAdapters(world, scroll),
  };
}

export { commandFailed };
