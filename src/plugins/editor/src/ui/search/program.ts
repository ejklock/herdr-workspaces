// The search panel as a program for the shared loop, and the adapters of its own commands. What it reads from Herdr and runs on the
// machine is handed in; nothing here calls Herdr.
import type { AsyncContext } from "gpui-kit";
import { reading, type Adapters, type Program, type SourceSub, type Sub, type TickSub } from "@herdr-ade/view-program";
import { POLL_INTERVAL_MS } from "#search/run.ts";
import { commandFailed, searchAdapters, type SearchEffects } from "./effects.ts";
import {
  DEBOUNCE_MS,
  init,
  type Place,
  type SearchCommand,
  type SearchModel,
  type SearchMsg,
  type Theme,
} from "./model.ts";
import { fieldsSource, type SearchFields } from "./ports.ts";
import { update } from "./update.ts";
import { view } from "./view.ts";
import type { SearchHandles } from "./view/handles.ts";

/** What the panel is given: what it reads from Herdr, the calls its commands make, and how its handles are made. */
export type SearchWorld = SearchEffects & {
  /** The folder to search and its machine, none when the focus and its space have none. */
  readonly readPlace: () => Place | undefined;
  readonly readTheme: () => Theme;
  /** Makes the fields and the frame, once, when the view starts. */
  readonly makeHandles: (cx: AsyncContext) => SearchHandles;
};

/** The program and the adapters of its own commands, which share the view's frame and the search that runs. */
export type SearchPane = {
  readonly program: Program<SearchModel, SearchMsg, SearchCommand, SearchHandles>;
  readonly adapters: Adapters<SearchCommand, SearchMsg>;
};

/** A subscription that does nothing while the view lives and stops the search that runs when the view closes. */
function haltSource(halt: () => Promise<void>): SourceSub<SearchMsg> {
  return {
    key: "run",
    kind: "source",
    start: () => () => {
      void halt();
    },
  };
}

const tick = (key: string, ms: number, msg: SearchMsg): TickSub<SearchMsg> => ({
  key,
  kind: "tick",
  ms,
  toMsg: () => msg,
});

/**
 * The subscriptions wanted for a model: what Herdr holds that the panel shows, the panel's fields, the stop of the running search at
 * close, the quiet after a change (a new key for each change, so each change restarts the wait) and the poll of a running search.
 *
 * @param {SearchWorld} world - What the readings read.
 * @param {() => SearchFields | undefined} fields - The view's fields, once the view made them.
 * @param {() => Promise<void>} halt - Stops the running search.
 * @returns {(model: SearchModel) => readonly Sub<SearchMsg>[]} The subscriptions wanted for a model.
 */
function subscriptionsOf(
  world: SearchWorld,
  fields: () => SearchFields | undefined,
  halt: () => Promise<void>,
): (model: SearchModel) => readonly Sub<SearchMsg>[] {
  return (model) => [
    reading("place", world.readPlace, (place): SearchMsg => ({ type: "placeRead", place })),
    reading("theme", world.readTheme, (theme): SearchMsg => ({ type: "themeRead", theme })),
    fieldsSource(fields),
    haltSource(halt),
    ...(model.waiting
      ? [tick(`quiet:${model.typing}`, DEBOUNCE_MS, { type: "quietElapsed", ticket: model.typing })]
      : []),
    ...(model.searching ? [tick(`poll:${model.generation}`, POLL_INTERVAL_MS, { type: "pollTicked" })] : []),
  ];
}

/**
 * The panel for one view: its program and the adapters of its commands, which share the view's frame and the search that runs.
 * Make one for each view that starts, so two panels never share a search.
 *
 * @param {SearchWorld} world - What the panel reads, the calls it makes and the handle maker.
 * @returns {SearchPane} The program to mount and the adapters to run its commands.
 */
export function searchPane(world: SearchWorld): SearchPane {
  const held: { handles?: SearchHandles } = {};
  const { adapters, halt } = searchAdapters(world, () => held.handles?.frame);
  return {
    program: {
      init,
      update,
      view,
      subscriptions: subscriptionsOf(world, () => held.handles?.fields, halt),
      handles: (cx) => {
        held.handles = world.makeHandles(cx);
        return held.handles;
      },
    },
    adapters,
  };
}

export { commandFailed };
