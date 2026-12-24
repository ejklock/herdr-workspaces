// The Changes list as a program for the shared loop, and the adapters of its own commands. What it reads from Herdr, the folder watch
// and the calls its commands make are handed in; nothing here calls Herdr. The program owns the load of the repository: its
// tick and its folder watch are subscriptions that stop with the view.
import type { AsyncContext } from "gpui-kit";
import { reading, type Adapters, type Program, type Sub } from "@herdr-ade/view-program";
import { FOLDED_KEY } from "#list/branches.ts";
import { CONFIRMED_KEY } from "#list/confirm.ts";
import { PICKED_KEY } from "#list/menus.ts";
import { coalesce } from "#list/refresh.ts";
import { SPLIT_KEY } from "#list/split.ts";
import type { Colors } from "#list/view-kit.ts";
import { changesAdapters, commandFailed } from "./effects.ts";
import { init, type ChangesCommand, type ChangesModel, type ChangesMsg } from "./model.ts";
import { fieldsSource, type ChangesEffects, type FolderWatch } from "./ports.ts";
import { update } from "./update.ts";
import { view } from "./view.ts";
import type { ChangesHandles } from "./view/handles.ts";

/**
 * How often the repository is read again whatever happened, in milliseconds: rarely while a watch tells of each change, which
 * then leaves out only what Herdr does not watch (a worktree added or a stash dropped in a terminal), often while none does.
 */
const TICK = { watched: 30_000, alone: 10_000 } as const;

/** How long after the last watch batch the read waits, so a burst of file events costs one read. */
const WATCH_WINDOW = 200;

/** What the program is given: the calls its commands make, what it reads from Herdr, the folder watch and how its fields are made. */
export type ChangesWorld = Omit<ChangesEffects, "ports"> & {
  /** Waits for a change in a folder; the watch ends when its `cancel` is called. */
  readonly watchFolder: (path: string) => FolderWatch;
  /** Whether that watch also tells of the repository's git folder when it lies outside the folder, as a linked worktree's does. */
  readonly watchesGitOutside: () => boolean;
  /** Whether the window is on screen. */
  readonly readShown: () => boolean;
  /** The theme's colors, every one as hex. */
  readonly readColors: () => Colors;
  /** Whether Commit with nothing staged stages all without asking. */
  readonly readAlways: () => boolean;
  /** Makes what the view keeps for its life (its fields, the keyboard's frame, the clipboard), once, when the view starts. */
  readonly makeHandles: (cx: AsyncContext) => ChangesHandles;
};

/** The program and the adapters of its own commands. */
export type ChangesPanel = {
  readonly program: Program<ChangesModel, ChangesMsg, ChangesCommand, ChangesHandles>;
  readonly adapters: Adapters<ChangesCommand, ChangesMsg>;
};

/** Where a folder watch stands: whether its source stopped, and the watch it waits on. */
type WatchState = { ended: boolean; waiting: FolderWatch | undefined };

/** Waits for each change of the folder in turn, and pokes after each, until the source stops; a failing watch ends it with the failure. */
async function followFolder(world: ChangesWorld, root: string, state: WatchState, poke: () => void): Promise<void> {
  while (!state.ended) {
    const watch = world.watchFolder(root);
    state.waiting = watch;
    await watch;
    if (!state.ended) poke();
  }
}

/** The message that asks for a read of where the focus is now, which waits while the window is not on screen. */
const refreshNow = (world: ChangesWorld): ChangesMsg => ({
  type: "refreshAsked",
  place: world.readPlace(),
  shown: world.readShown(),
});

/** Whether the window is on screen, read only while a read is owed: the first draw that finds it back pays it, even one no draw came before while it was away. */
const shownAgain = (world: ChangesWorld): Sub<ChangesMsg> =>
  reading("shown", world.readShown, (shown) => ({ type: "shownRead", shown, place: world.readPlace() }));

/** The tick: the slow one while the watch tells of every change of the repository, so nothing is read twice for one change. */
function tick(world: ChangesWorld, watched: boolean): Sub<ChangesMsg> {
  return {
    key: watched ? "refresh:watched" : "refresh",
    kind: "tick",
    ms: watched ? TICK.watched : TICK.alone,
    toMsg: () => refreshNow(world),
  };
}

/** The folder watch of one repository root: a source that asks for a refresh once the folder was quiet for a moment, and says when the watch failed. */
function folderWatch(world: ChangesWorld, root: string): Sub<ChangesMsg> {
  return {
    key: `watch:${root}`,
    kind: "source",
    start: (send, host) => {
      const state: WatchState = { ended: false, waiting: undefined };
      host.spawn(async (cx) => {
        const poke = coalesce<AsyncContext>(
          (ms, fire) => {
            cx.timer.after(ms, fire);
          },
          () => {
            if (!state.ended) send(refreshNow(world));
          },
          WATCH_WINDOW,
        );
        await followFolder(world, root, state, poke).catch(() => {
          if (!state.ended) send({ type: "watchFailed" });
        });
      });
      return () => {
        state.ended = true;
        state.waiting?.cancel();
      };
    },
  };
}

/**
 * The program for one view: its model, the adapters of its commands, which share the view's handles. Make one for each view that
 * starts.
 *
 * @param {ChangesWorld} world - What the program reads, the calls it makes and the handle maker.
 * @returns {ChangesPanel} The program to mount and the adapters to run its commands.
 */
export function changesPanel(world: ChangesWorld): ChangesPanel {
  const held: { handles?: ChangesHandles } = {};
  const ports = (): ChangesHandles | undefined => held.handles;
  const always: readonly Sub<ChangesMsg>[] = [
    reading("colors", world.readColors, (colors): ChangesMsg => ({ type: "colorsRead", colors })),
    reading(
      "folded",
      () => world.readShared(FOLDED_KEY),
      (value): ChangesMsg => ({ type: "foldedRead", value }),
    ),
    reading("always", world.readAlways, (value): ChangesMsg => ({ type: "alwaysRead", value })),
    reading(
      "confirmed",
      () => world.readShared(CONFIRMED_KEY),
      (value): ChangesMsg => ({ type: "confirmedRead", value }),
    ),
    reading(
      "picked",
      () => world.readShared(PICKED_KEY),
      (value): ChangesMsg => ({ type: "pickedRead", value }),
    ),
    reading(
      "split",
      () => world.readShared(SPLIT_KEY),
      (value): ChangesMsg => ({ type: "splitRead", value }),
    ),
    reading("place", world.readPlace, (place): ChangesMsg => ({ type: "placeRead", place })),
    fieldsSource(ports),
  ];
  return {
    program: {
      init,
      update,
      view,
      subscriptions: ({ repository, watchLost, owed }) => {
        const { root, on, gitInside } = repository;
        const subs = owed ? [...always, shownAgain(world)] : always;
        if (root === null || on !== null || watchLost) return [...subs, tick(world, false)];
        return [...subs, tick(world, gitInside || world.watchesGitOutside()), folderWatch(world, root)];
      },
      handles: (cx) => {
        const handles = world.makeHandles(cx);
        held.handles = handles;
        return handles;
      },
    },
    adapters: changesAdapters({ ...world, ports }),
  };
}

export { commandFailed };
