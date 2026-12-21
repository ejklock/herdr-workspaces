// The Changes list as a program for the shared loop, and the adapters of its own commands. What it reads from Herdr and from the old
// view it shares the screen with, and the calls its commands make, are handed in; nothing here calls Herdr. The program owns the load
// of the repository: its ten-second tick and its folder watch are subscriptions that stop with the view.
import type { AsyncContext, Element } from "gpui-kit";
import { reading, type Adapters, type Program, type Sub } from "@herdr-ade/view-program";
import { FOLDED_KEY } from "#list/branches.ts";
import { CONFIRMED_KEY } from "#list/confirm.ts";
import { PICKED_KEY } from "#list/menus.ts";
import { coalesce } from "#list/refresh.ts";
import { SPLIT_KEY } from "#list/split.ts";
import type { Colors } from "#list/view-kit.ts";
import { changesAdapters, commandFailed } from "./effects.ts";
import { init, type ChangesCommand, type ChangesModel, type ChangesMsg } from "./model.ts";
import { fieldSource, type ChangesEffects, type KeyPress, type MsgSource, type Seam, type TextField } from "./ports.ts";
import { claimsKey, update } from "./update.ts";
import { view } from "./view.ts";
import type { ChangesHandles, FieldHandles } from "./view/handles.ts";

/** How often the repository is read again whatever happened, in milliseconds. */
const TICK = 10000;

/** How long after the last watch batch the read waits, so a burst of file events costs one read. */
const WATCH_WINDOW = 200;

/** What the old view lends the program, and the rows of the branch name and stash message inputs it keeps above the sections, which it draws. */
export type ChangesSeam = Seam & {
  /** The input rows the old view draws above the sections while one is open; none while both are closed. */
  readonly inputRows: (colors: Colors) => Element | undefined;
};

/** What the program is given: the calls its commands make, the old view it shares the screen with, what it reads from Herdr and how its commit field is made. */
export type ChangesWorld = Omit<ChangesEffects, "field" | "seam"> & {
  readonly seam: ChangesSeam;
  /** The theme's colors, every one as hex. */
  readonly readColors: () => Colors;
  /** Whether Commit with nothing staged stages all without asking. */
  readonly readAlways: () => boolean;
  /** Makes the commit field, once, when the view starts. */
  readonly makeHandles: (cx: AsyncContext) => FieldHandles;
};

/** The program, the adapters of its own commands, and the way the old view's key handler reaches it. */
export type ChangesPanel = {
  readonly program: Program<ChangesModel, ChangesMsg, ChangesCommand, ChangesHandles>;
  readonly adapters: Adapters<ChangesCommand, ChangesMsg>;
  /**
   * Gives the program a key pressed in the list.
   *
   * @param {KeyPress} press - The key and what its chord reads as.
   * @returns {boolean} Whether the program takes the key, so the handler stops it from going on.
   */
  readonly press: (press: KeyPress) => boolean;
};

/** Where a folder watch stands: whether its source stopped, and the watch it waits on. */
type WatchState = { ended: boolean; waiting: ReturnType<Seam["watchFolder"]> | undefined };

/** Waits for each change of the folder in turn, and pokes after each, until the source stops; a failing watch ends it with the failure. */
async function followFolder(world: ChangesWorld, root: string, state: WatchState, poke: () => void): Promise<void> {
  while (!state.ended) {
    const watch = world.seam.watchFolder(root);
    state.waiting = watch;
    await watch;
    if (!state.ended) poke();
  }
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
            if (!state.ended) send({ type: "refreshAsked", place: world.seam.readLocation() });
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
 * The program for one view: its model, the adapters of its commands, which share the view's field and the old view's seam, and the
 * key channel. Make one for each view that starts.
 *
 * @param {ChangesWorld} world - What the program reads, the calls it makes and the handle maker.
 * @returns {ChangesPanel} The program to mount, the adapters to run its commands and the key channel.
 */
export function changesPanel(world: ChangesWorld): ChangesPanel {
  const held: { handles?: ChangesHandles; keys?: ((msg: ChangesMsg) => void) | undefined; claimed: boolean } = {
    claimed: false,
  };
  const field = (): TextField | undefined => held.handles?.field;
  const keys: MsgSource = {
    key: "keys",
    kind: "source",
    start: (send) => {
      held.keys = send;
      return () => {
        held.keys = undefined;
      };
    },
  };
  const oldView: MsgSource = {
    key: "old-view",
    kind: "source",
    start: (send) => {
      world.seam.connect({
        ask: (run) => send({ type: "legacyAsked", run }),
        say: (note) => send({ type: "noted", note }),
      });
      return () => world.seam.connect(undefined);
    },
  };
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
    reading("place", world.seam.readLocation, (place): ChangesMsg => ({ type: "placeRead", place })),
    {
      key: "tick",
      kind: "tick",
      ms: TICK,
      toMsg: (): ChangesMsg => ({ type: "refreshAsked", place: world.seam.readLocation() }),
    },
    fieldSource(field),
    keys,
    oldView,
  ];
  return {
    program: {
      init,
      update: (model, msg) => {
        if (msg.type === "keyPressed") held.claimed = claimsKey(model, msg);
        return update(model, msg);
      },
      view,
      subscriptions: ({ repository, watchLost }) =>
        repository.root !== null && repository.on === null && !watchLost
          ? [...always, folderWatch(world, repository.root)]
          : always,
      handles: (cx) => {
        const handles: ChangesHandles = { ...world.makeHandles(cx), inputRows: world.seam.inputRows };
        held.handles = handles;
        return handles;
      },
    },
    adapters: changesAdapters({ ...world, field }),
    press: (press) => {
      held.claimed = false;
      held.keys?.({ type: "keyPressed", ...press });
      return held.claimed;
    },
  };
}

export { commandFailed };
