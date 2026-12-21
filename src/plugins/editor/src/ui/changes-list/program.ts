// The Changes list below its header as a program for the shared loop, and the adapters of its own commands. What it reads from Herdr and
// the list that hosts it, and the calls its commands make, are handed in; nothing here calls Herdr.
import type { AsyncContext, Element } from "gpui-kit";
import { reading, type Adapters, type Program, type Sub } from "@herdr-ade/view-program";
import { FOLDED_KEY } from "#list/branches.ts";
import { CONFIRMED_KEY } from "#list/confirm.ts";
import { PICKED_KEY } from "#list/menus.ts";
import { SPLIT_KEY } from "#list/split.ts";
import type { Colors } from "#list/view-kit.ts";
import { changesAdapters, commandFailed } from "./effects.ts";
import { init, type ChangesCommand, type ChangesModel, type ChangesMsg } from "./model.ts";
import { fieldSource, type ChangesEffects, type KeyPress, type MsgSource, type Seam, type TextField } from "./ports.ts";
import { claimsKey, update } from "./update.ts";
import { view } from "./view.ts";
import type { ChangesHandles, FieldHandles } from "./view/handles.ts";

/** What the list lends the program, and the rows of the branch name and stash message inputs it keeps above the sections, which it draws. */
export type ChangesSeam = Seam & {
  /** The input rows the list draws above the sections while one is open; none while both are closed. */
  readonly inputRows: (colors: Colors) => Element | undefined;
};

/** What the program is given: the calls its commands make, the list that hosts it, what it reads from Herdr and how its commit field is made. */
export type ChangesWorld = Omit<ChangesEffects, "field" | "seam"> & {
  readonly seam: ChangesSeam;
  /** The theme's colors, every one as hex. */
  readonly readColors: () => Colors;
  /** Whether Commit with nothing staged stages all without asking. */
  readonly readAlways: () => boolean;
  /** Makes the commit field, once, when the view starts. */
  readonly makeHandles: (cx: AsyncContext) => FieldHandles;
};

/** The program, the adapters of its own commands, and the way the hosting list's key handler reaches it. */
export type ChangesPanel = {
  readonly program: Program<ChangesModel, ChangesMsg, ChangesCommand, ChangesHandles>;
  readonly adapters: Adapters<ChangesCommand, ChangesMsg>;
  /**
   * Gives the program a key pressed in the list.
   *
   * @param {KeyPress} press - The key and what its chord reads as.
   * @returns {boolean} Whether the column takes the key, so the handler stops it from going on.
   */
  readonly press: (press: KeyPress) => boolean;
};

/**
 * The column for one view: its program, the adapters of its commands, which share the view's field and the list's seam, and the
 * key channel. Make one for each view that starts.
 *
 * @param {ChangesWorld} world - What the column reads, the calls it makes and the handle maker.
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
  const subscriptions: readonly Sub<ChangesMsg>[] = [
    reading("snapshot", world.seam.readSnapshot, (snapshot): ChangesMsg => ({ type: "snapshotRead", snapshot })),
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
    fieldSource(field),
    keys,
  ];
  return {
    program: {
      init,
      update: (model, msg) => {
        if (msg.type === "keyPressed") held.claimed = claimsKey(model, msg);
        return update(model, msg);
      },
      view,
      subscriptions: () => subscriptions,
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
