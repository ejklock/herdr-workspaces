// The browser pane as a program for the shared loop, and the adapters of the commands that act on its own handles. What the
// pane reads from Herdr and the sources that carry the browser and the copy's footprint in are handed in; nothing here calls Herdr.
import { reading, type Program, type SourceSub, type Sub } from "@herdr-ade/view-program";
import type { AsyncContext } from "gpui-kit";
import { handleAdapters } from "./effects.ts";
import { handlesSource } from "./handles.ts";
import {
  BEAT_MS,
  RESIZE_QUIET_MS,
  STAMP_CHECK_MS,
  VISIBILITY_POLL_MS,
  type BrowserCommand,
  type BrowserModel,
  type BrowserMsg,
  type HostSnapshot,
  type Launch,
  type Theme,
} from "./model.ts";
import { start, update } from "./update.ts";
import { view } from "./view.ts";
import { NO_HANDLES, type BrowserHandles } from "./view/handles.ts";

/** What the browser session is started with: whether the pane is on screen and the page it was opened on. */
export type BrowserStart = {
  readonly visible: boolean;
  readonly url: string | undefined;
};

/** What the program is given: what it reads, the sources that run beside it, and how the view's handles are made. */
export type BrowserWorld = {
  /** Who this copy is and what Herdr reports now; read once, when the view starts. */
  readonly launch: () => Launch;
  /** What Herdr reports about the panes, the window and the copies' shared values, now. */
  readonly host: () => HostSnapshot;
  /** Epoch milliseconds. */
  readonly now: () => number;
  readonly theme: () => Theme;
  /** Makes the page area's focus target and the address bar, once, when the view starts. */
  readonly makeHandles: (cx: AsyncContext, url: string | undefined) => BrowserHandles;
  /** The browser session: it reports its states and runs from the first look until the view ends. */
  readonly browser: (start: BrowserStart) => SourceSub<BrowserMsg>;
  /** The copy's footprint in Herdr's shared state, which is removed when the view ends. */
  readonly footprint: SourceSub<BrowserMsg>;
  /** The commands the host sends the mod, such as the one that asks for the keyboard. */
  readonly hostCommands: SourceSub<BrowserMsg>;
};

/** The program, and the adapters of the commands only it has; the role adds the host's own. */
export type BrowserParts = {
  readonly program: Program<BrowserModel, BrowserMsg, BrowserCommand, BrowserHandles>;
  readonly adapters: ReturnType<typeof handleAdapters>;
};

/**
 * The subscriptions wanted for a model. A host that is only checking the mod gets the theme alone. Otherwise: what Herdr
 * reports every half second, the stamp every second, the beat every minute, and, while a size change waits, one quiet period
 * keyed by that change, so a newer change starts its own.
 *
 * @param {BrowserWorld} world - What the readings read and the sources.
 * @param {(model: BrowserModel) => BrowserStart} started - What the browser session starts with, for the model it starts under.
 * @param {() => BrowserHandles | undefined} handles - The view's handles, once it made them.
 * @returns {(model: BrowserModel) => readonly Sub<BrowserMsg>[]} The subscriptions wanted for a model.
 */
function subscriptionsOf(
  world: BrowserWorld,
  started: (model: BrowserModel) => BrowserStart,
  handles: () => BrowserHandles | undefined,
): (model: BrowserModel) => readonly Sub<BrowserMsg>[] {
  const hostRead = (): BrowserMsg => ({ type: "hostRead", host: world.host(), now: world.now() });
  return (model) => [
    reading("theme", world.theme, (theme): BrowserMsg => ({ type: "themeRead", theme })),
    ...(model.checking
      ? []
      : [
          world.footprint,
          world.browser(started(model)),
          world.hostCommands,
          handlesSource("handles", handles, {
            submitted: (text): BrowserMsg => ({ type: "addressSubmitted", text }),
            focused: (focused): BrowserMsg => ({ type: "addressFocusChanged", focused }),
          }),
          { key: "visibility", kind: "tick", ms: VISIBILITY_POLL_MS, toMsg: hostRead } as const,
          {
            key: "stamp",
            kind: "tick",
            ms: STAMP_CHECK_MS,
            toMsg: (): BrowserMsg => ({ type: "stampTicked", now: world.now() }),
          } as const,
          {
            key: "beat",
            kind: "tick",
            ms: BEAT_MS,
            toMsg: (): BrowserMsg => ({ type: "beatTicked", host: world.host(), now: world.now() }),
          } as const,
          ...(model.resize.waiting === undefined
            ? []
            : [
                {
                  key: `resize-${model.resize.request}`,
                  kind: "tick",
                  ms: RESIZE_QUIET_MS,
                  toMsg: (): BrowserMsg => ({ type: "resizeWaited", request: model.resize.request }),
                } as const,
              ]),
        ]),
  ];
}

/**
 * The browser pane for one view: its program and the adapters of the commands that act on its handles. Make one for each view
 * that starts, so two copies never share a handle.
 *
 * @param {BrowserWorld} world - What the program reads, the sources beside it and the handle maker.
 * @returns {BrowserParts} The program to mount and the adapters to run its own commands.
 */
export function browserProgram(world: BrowserWorld): BrowserParts {
  const held: { launch?: Launch; handles?: BrowserHandles } = {};
  const handles = (): BrowserHandles | undefined => held.handles;
  return {
    program: {
      init: () => {
        held.launch = world.launch();
        return start(held.launch);
      },
      update,
      view: (model, ctx) => view(model, ctx),
      subscriptions: subscriptionsOf(world, (model) => ({ visible: model.visible, url: held.launch?.url }), handles),
      handles: (cx) => {
        held.handles = held.launch?.checking === false ? world.makeHandles(cx, held.launch.url) : NO_HANDLES;
        return held.handles;
      },
    },
    adapters: handleAdapters(handles),
  };
}
