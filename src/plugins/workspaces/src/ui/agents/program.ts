// The agents list as a program on the shared loop: its model and update, its view, and the readings and tick it wants.
// Herdr is reached only through `AgentsHost`, which the role hands in, so this file imports neither Herdr nor the kit's values.

import { reading, type Program, type SourceHost, type Sub } from "@herdr-ade/view-program";
import type { Store } from "#kernel/store.ts";
import {
  inUse,
  initialModel,
  type Command,
  type Fleet,
  type Layout,
  type Look,
  type Model,
  type Msg,
  type Stored,
} from "#ui/agents/model.ts";
import { update } from "#ui/agents/update.ts";
import { agentsView } from "#ui/agents/view/index.ts";

/** How often the cards' times tick, in milliseconds. */
export const TICK_MS = 1000;

/** What the list reads from Herdr and from the person's storage; each function reads the value now. */
export type AgentsHost = {
  /** The time now, in milliseconds. */
  now(): number;
  /** The ids of the spaces of the project in focus, the shown one first; none while the window shows every space. */
  project(): readonly string[] | undefined;
  look(): Look;
  layout(): Layout;
  /** The shared value that holds the sort. */
  sort(): unknown;
  fleet(): Fleet;
  /** The shared copy of the workspace store, which draws the first frame until the file's store arrives. */
  store(): Store;
  /**
   * Follows the workspace store's file: sends each store it reads to `onStore`, running its host calls in tasks of `source`.
   * Returns what stops it.
   */
  followStore(onStore: (store: Store) => void, source: SourceHost): () => void;
  /** The pins and the stamps kept across restarts. */
  stored(): Stored;
  /** Whether the cards are drawn: the window is in front and the rail is not showing. */
  cardsDrawn(): boolean;
};

/**
 * What keeps the list's workspace store current: the shared copy until a store is known, which draws the first frame, and
 * the source that follows the store's file, whose stores replace it.
 */
function storeSubscriptions(host: AgentsHost, model: Model): readonly Sub<Msg>[] {
  const file: Sub<Msg> = {
    key: "store-file",
    kind: "source",
    start: (send, source) => host.followStore((store) => send({ type: "storeRead", store }), source),
  };
  if (model.store !== undefined) return [file];
  return [reading("store-copy", host.store, (store): Msg => ({ type: "storeRead", store })), file];
}

/** The readings of the list: whether it is in use, and then what it draws from. */
function listReadings(host: AgentsHost, model: Model): readonly Sub<Msg>[] {
  const project = reading("project", host.project, (project): Msg => ({ type: "projectRead", project }));
  return inUse(model) ? [project, ...cardReadings(host, model)] : [project];
}

/** The readings of the cards: the pins and stamps first, and once they are known, everything else the cards draw from. */
function cardReadings(host: AgentsHost, model: Model): readonly Sub<Msg>[] {
  if (!model.loaded)
    return [reading("stored", host.stored, (stored): Msg => ({ type: "storedLoaded", stored, at: host.now() }))];
  return [
    reading("look", host.look, (look): Msg => ({ type: "lookRead", look })),
    reading("layout", host.layout, (layout): Msg => ({ type: "layoutRead", layout })),
    reading("sort", host.sort, (id): Msg => ({ type: "sortRead", id })),
    ...storeSubscriptions(host, model),
    reading("fleet", host.fleet, (fleet): Msg => ({ type: "fleetRead", fleet, at: host.now() })),
    // The cards' times tick each second, but only while the window is in front and the cards (not the rail) are drawn.
    {
      key: "tick",
      kind: "tick",
      ms: TICK_MS,
      toMsg: (): Msg => ({ type: "tick", at: host.now(), drawn: host.cardsDrawn() }),
    },
  ];
}

/** The readings of the menu: what it draws and which choice is current. */
function menuReadings(host: AgentsHost): readonly Sub<Msg>[] {
  return [
    reading("look", host.look, (look): Msg => ({ type: "lookRead", look })),
    reading("layout", host.layout, (layout): Msg => ({ type: "layoutRead", layout })),
    reading("sort", host.sort, (id): Msg => ({ type: "sortRead", id })),
  ];
}

/**
 * The agents list as a program. A copy given `sortMenu` draws the menu of the sort and the card style instead of the list.
 *
 * @param {AgentsHost} host - What the list reads from Herdr and from the person's storage.
 * @returns {Program<Model, Msg, Command>} The program, for `mount`.
 */
export function agentsProgram(host: AgentsHost): Program<Model, Msg, Command> {
  return {
    init: (props) => [initialModel(props), []],
    update,
    view: (model, ctx) => agentsView(model, ctx.dispatch),
    subscriptions: (model) => (model.mode === "menu" ? menuReadings(host) : listReadings(host, model)),
  };
}
