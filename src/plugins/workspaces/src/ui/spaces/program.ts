// The spaces list as a program for the shared loop: its start, its update, its view and what it subscribes to. The host's
// values reach it through the reads it is given; nothing here calls Herdr.

import { reading, type Program, type SourceHost, type Sub } from "@herdr-ade/view-program";
import type { Store } from "#kernel/store.ts";
import { initModel } from "#ui/spaces/init.ts";
import type {
  Command,
  FoldKey,
  LiveFacts,
  MachineLayout,
  Model,
  Msg,
  PaneFacts,
  Seed,
  SpaceFacts,
  StoreHome,
  TerminalFacts,
  Theme,
} from "#ui/spaces/model.ts";
import { update } from "#ui/spaces/update.ts";
import { spacesView } from "#ui/spaces/view/spaces.ts";

/** The host's values the spaces list reads, one function each. */
export type Reads = {
  /** The time now, in milliseconds. */
  readonly now: () => number;
  readonly theme: () => Theme;
  /** Whether the sidebar is the narrow rail. */
  readonly narrow: () => boolean;
  readonly spaces: () => SpaceFacts[];
  readonly panes: () => PaneFacts[];
  readonly terminals: () => TerminalFacts[];
  /** What the chat toggle shared: the [chat pane, terminal] pairs of the terminals parked behind a chat pane. */
  readonly chatPanes: () => unknown;
  readonly layouts: () => MachineLayout[];
  /** The active workspace's id; none under Default. */
  readonly active: () => string | undefined;
  readonly home: () => StoreHome;
  /** The badge colors the shared key holds, by space id. */
  readonly sharedColors: () => Record<string, string>;
  /** The shared flag a window opened for a workspace sets. */
  readonly focusFlag: () => unknown;
  /** The shared request the "New space from folder…" menu item writes. */
  readonly folderRequest: () => unknown;
  /** Whether the window is in front and shows the list. */
  readonly inFront: () => boolean;
  /** Whether the list is on screen: the window is, and its sidebar shows the spaces. */
  readonly seen: () => boolean;
  /** The ids a fold list saved by an earlier run holds. */
  readonly folds: (key: FoldKey) => string[];
  /** The shared copy of the workspace store, which stands for it until the file has been read. */
  readonly storeCache: () => Store;
  /**
   * Follows the workspace store's file: sends each store it reads to `onStore`, running its host calls in tasks of `source`.
   * Returns what stops it.
   */
  readonly followStore: (onStore: (store: Store) => void, source: SourceHost) => () => void;
};

/**
 * How often the clock looks at the host, in milliseconds. Herdr draws the list again when a space, a pane or a machine changes,
 * and that change is looked at at once; the clock is left with what waits for time: often while a new space waits for its git
 * or a new window for its first space, and rarely for the age of a place's git and for a list that is not drawn.
 */
const LIVE_MS = { waiting: 250, atRest: 5000 } as const;

/** How often the list asks for the machine list, in milliseconds. */
const MACHINES_MS = 15000;

/** The seq of a folder request: a request that is no object with a numeric seq counts as none. */
function requestSeq(request: unknown): number {
  if (typeof request !== "object" || request === null || !("seq" in request)) return 0;
  return typeof request.seq === "number" ? request.seq : 0;
}

/** What the host holds at the start, and the folds an earlier run saved. */
function seedOf(reads: Reads): Seed {
  return {
    theme: reads.theme(),
    narrow: reads.narrow(),
    spaces: reads.spaces(),
    panes: reads.panes(),
    terminals: reads.terminals(),
    chatPanes: reads.chatPanes(),
    layouts: reads.layouts(),
    active: reads.active(),
    home: reads.home(),
    sharedColors: reads.sharedColors(),
    focusFlag: reads.focusFlag(),
    // A request left in shared state by an earlier run is not this list's to open.
    handledFolderSeq: requestSeq(reads.folderRequest()),
    foldedMachines: reads.folds("machines.folded"),
    foldedGroups: reads.folds("groups.folded"),
  };
}

/** The host's values the timer looks at. */
function liveOf(reads: Reads): LiveFacts {
  return {
    spaces: reads.spaces(),
    panes: reads.panes(),
    layouts: reads.layouts(),
    inFront: reads.inFront(),
    active: reads.active(),
    focusFlag: reads.focusFlag(),
  };
}

/**
 * What keeps the list's workspace store current: the shared copy until the file has been read once, which draws the first
 * frame, and the source that follows the file, whose stores replace it.
 */
function storeSubscriptions(reads: Reads, model: Model): readonly Sub<Msg>[] {
  const file: Sub<Msg> = {
    key: "store-file",
    kind: "source",
    start: (send, source) => reads.followStore((store) => send({ type: "storeFollowed", store, read: true }), source),
  };
  if (model.storeRead) return [file];
  return [
    reading("store-copy", reads.storeCache, (store): Msg => ({ type: "storeFollowed", store, read: false })),
    file,
  ];
}

/** The message of one look at the host. */
const lookNow = (reads: Reads): Msg => ({ type: "tick", now: reads.now(), live: liveOf(reads) });

/** Whether something waits for time to pass: a space that is not drawn yet, or a window that has to choose its first space. */
const waits = (model: Model): boolean =>
  Boolean(model.focusFlag) || model.spaces.some((space) => !model.shown.has(space.id));

/** The clock's look, often while something waits and rarely at rest. */
const lookTick = (reads: Reads, waiting: boolean): Sub<Msg> => ({
  key: waiting ? "live:waiting" : "live",
  kind: "tick",
  ms: waiting ? LIVE_MS.waiting : LIVE_MS.atRest,
  toMsg: () => lookNow(reads),
});

/** The subscriptions of the list that do not depend on its model. A pane is read before its space, so a new space is looked at where its pane is. */
function subscriptionsOf(reads: Reads): readonly Sub<Msg>[] {
  return [
    reading("theme", reads.theme, (theme): Msg => ({ type: "themeRead", theme })),
    reading("narrow", reads.narrow, (narrow): Msg => ({ type: "narrowRead", narrow })),
    reading("panes", reads.panes, (panes): Msg => ({ type: "panesRead", panes })),
    reading("spaces", reads.spaces, (spaces): Msg => ({ type: "spacesRead", spaces })),
    reading("terminals", reads.terminals, (terminals): Msg => ({ type: "terminalsRead", terminals })),
    reading("chat-panes", reads.chatPanes, (chatPanes): Msg => ({ type: "chatPanesRead", chatPanes })),
    reading("layouts", reads.layouts, (layouts): Msg => ({ type: "layoutsRead", layouts })),
    reading("active", reads.active, (active): Msg => ({ type: "activeRead", active })),
    reading("home", reads.home, (home): Msg => ({ type: "homeRead", home })),
    reading("colors", reads.sharedColors, (colors): Msg => ({ type: "colorsRead", colors })),
    reading("focus-flag", reads.focusFlag, (flag): Msg => ({ type: "focusFlagRead", flag })),
    reading("folder-request", reads.folderRequest, (request): Msg => ({ type: "folderRequestRead", request })),
    // The first draw, and each that finds the window in front again, looks at everything.
    reading("front", reads.inFront, () => lookNow(reads)),
    {
      key: "machines",
      kind: "tick",
      ms: MACHINES_MS,
      toMsg: (): Msg => ({ type: "machinesRefreshAsked", seen: reads.seen() }),
    },
  ];
}

/**
 * The spaces list as a program.
 *
 * @param {Reads} reads - The host's values it reads.
 * @returns {Program<Model, Msg, Command>} The program the mod's entry mounts.
 */
export function spacesProgram(reads: Reads): Program<Model, Msg, Command> {
  const subscriptions = subscriptionsOf(reads);
  // Read only while the machine list is owed: the first draw that finds the list on screen again asks for it.
  const seenAgain = reading("seen", reads.seen, (seen): Msg => ({ type: "machinesRefreshAsked", seen }));
  return {
    init: () => initModel(seedOf(reads)),
    update,
    view: (model, ctx) => spacesView(model, ctx.dispatch),
    subscriptions: (model) => [
      ...subscriptions,
      ...storeSubscriptions(reads, model),
      lookTick(reads, waits(model)),
      ...(model.machinesOwed ? [seenAgain] : []),
    ],
  };
}
