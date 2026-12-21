// What each message does to the agents list: what Herdr holds is taken in and the rows worked out again, and what the
// person does (a pin, a fold, a hover, a click) changes the model and asks the host for its commands.
// Pure: it imports no Herdr and no kit, so it runs under Node.

import { derive, everyAgent, hold, kidAgents, prunePins, track, type Inputs } from "#ui/agents/listing.ts";
import { SORTS, type Command, type Model, type Msg, type SortId } from "#ui/agents/model.ts";

type Step = readonly [Model, readonly Command[]];

/** The popup the sort button opens: this role again, drawing its menu. */
const SORT_MENU = {
  mod: "workspaces",
  kind: "popup",
  width: 200,
  height: 220,
  props: { role: "agents", sortMenu: true },
} as const;

/** The key of the shared value the sort is kept under. */
export const SORT_KEY = "agents.sort";

/** The menu closes with its overlay, when it runs in one. */
function closeMenu(model: Model): readonly Command[] {
  return model.overlay === undefined ? [] : [{ type: "closeOverlay", id: model.overlay }];
}

function sortOf(id: unknown): SortId {
  return SORTS.find((s) => s.id === id)?.id ?? SORTS[0].id;
}

/** The inputs the rows are worked out from, when the list has read what they need. */
function inputsOf(model: Model): Inputs | undefined {
  if (model.fleet === undefined || model.store === undefined) return undefined;
  return {
    fleet: model.fleet,
    store: model.store,
    sort: model.sort,
    pins: model.pins,
    changed: model.changed,
    held: model.held,
  };
}

/**
 * Works the rows out again and, when the order Herdr navigates the agents in changed, asks to send it.
 *
 * @param {Model} model - The model whose inputs changed.
 * @param {readonly Command[]} commands - The commands the change already asks for.
 * @returns {Step} The model with its rows, and the commands.
 */
function rederive(model: Model, commands: readonly Command[] = []): Step {
  const inputs = inputsOf(model);
  if (inputs === undefined) return [model, commands];
  const derived = derive(inputs);
  const addresses = derived.list.map((a) => a.address);
  const sameOrder =
    model.order !== undefined &&
    model.order.length === addresses.length &&
    model.order.every((address, i) => address === addresses[i]);
  if (sameOrder) return [{ ...model, derived }, commands];
  return [{ ...model, derived, order: addresses }, [...commands, { type: "setAgentOrder", addresses }]];
}

/**
 * Takes in what Herdr lists: stamps the agents whose state changed, notes the agent being looked at, drops the pins of
 * agents that ended, and works the rows out.
 */
function takeFleet(model: Model, msg: Extract<Msg, { type: "fleetRead" }>): Step {
  const { every, listed } = everyAgent(msg.fleet);
  const stamped = track(model.changed, [...every, ...kidAgents(msg.fleet.terminals, listed)], msg.at);
  const pins = prunePins(model.pins, msg.fleet.terminals);
  const commands: Command[] = [];
  if (stamped.dirty) commands.push({ type: "saveChanged", changed: stamped.changed });
  if (pins !== model.pins) commands.push({ type: "savePins", pins });
  const next: Model = {
    ...model,
    now: msg.at,
    fleet: msg.fleet,
    changed: stamped.changed,
    pins,
    held: hold(model.held, every),
  };
  return rederive(next, commands);
}

function toggled(set: ReadonlySet<string>, key: string): Set<string> {
  const next = new Set(set);
  if (!next.delete(key)) next.add(key);
  return next;
}

/** Ends the hover over a card, after an action or a click: the card may move, hide or change under the pointer, and no hover-out comes. */
function endHover(model: Model): Model {
  return model.hovered === undefined ? model : { ...model, hovered: undefined };
}

function togglePin(model: Model, address: string): Step {
  const pins = model.pins.includes(address) ? model.pins.filter((p) => p !== address) : [...model.pins, address];
  return rederive(endHover({ ...model, pins }), [{ type: "savePins", pins }]);
}

/**
 * The model after one message and the commands it asks for. A message that changes nothing gives back the same model.
 *
 * @param {Model} model - The model before the message.
 * @param {Msg} msg - What happened.
 * @returns {Step} The model after it, and the commands to run once it is drawn.
 */
export function update(model: Model, msg: Msg): Step {
  switch (msg.type) {
    case "storedLoaded":
      return [{ ...model, loaded: true, now: msg.at, pins: msg.stored.pins, changed: msg.stored.changed }, []];
    case "lookRead":
      return [{ ...model, look: msg.look }, []];
    case "layoutRead":
      return [{ ...model, layout: msg.layout }, []];
    case "sortRead": {
      const sort = sortOf(msg.id);
      return sort === model.sort ? [model, []] : rederive({ ...model, sort });
    }
    case "storeRead":
      return rederive({ ...model, store: msg.store });
    case "fleetRead":
      return takeFleet(model, msg);
    case "tick":
      return msg.drawn ? [{ ...model, now: msg.at }, []] : [model, []];
    case "hover": {
      if (msg.on) return model.hovered === msg.address ? [model, []] : [{ ...model, hovered: msg.address }, []];
      return model.hovered === msg.address ? [{ ...model, hovered: undefined }, []] : [model, []];
    }
    case "toggleFold":
      return [{ ...model, folded: toggled(model.folded, msg.key) }, []];
    case "togglePin":
      return togglePin(model, msg.address);
    case "focusAgent":
      return [endHover(model), [{ type: "focusPane", pane: msg.pane }]];
    case "focusPane":
      return [model, [{ type: "focusPane", pane: msg.pane }]];
    case "peek":
      return [model, [{ type: "peekTerminal", terminal: msg.terminal }]];
    // The chat toggle acts on the focused pane, so the agent's pane takes the focus first and the toggle follows.
    case "showChat":
      return [
        endHover(model),
        [{ type: "focusPane", pane: msg.pane }, ...(msg.inChat ? [] : [{ type: "toggleChat" } as const])],
      ];
    case "showTerminal":
      return [
        endHover(model),
        [{ type: "focusPane", pane: msg.pane }, ...(msg.inChat ? [{ type: "toggleChat" } as const] : [])],
      ];
    case "openSortMenu":
      return [model, [{ type: "openOverlay", spec: SORT_MENU }]];
    case "toggleSidebar":
      return [model, [{ type: "toggleSidebar" }]];
    case "pickSort":
      return [model, [{ type: "setShared", key: SORT_KEY, value: msg.id }, ...closeMenu(model)]];
    case "openLookSettings":
      return [model, [...closeMenu(model), { type: "openSettings", section: "look" }]];
    case "commandFailed":
      return [model, []];
    default: {
      const unreachable: never = msg;
      return unreachable;
    }
  }
}
