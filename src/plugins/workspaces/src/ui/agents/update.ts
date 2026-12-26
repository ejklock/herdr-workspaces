// What each message does to the agents list: what Herdr holds is taken in and the rows worked out again, and what the
// person does (a pin, a fold, a hover, a click) changes the model and asks the host for its commands.
// Pure: it imports no Herdr and no kit, so it runs under Node.

import { elapsedText } from "#kernel/card.ts";
import { derive, everyAgent, hold, kidAgents, prunePins, track, type Inputs } from "#ui/agents/listing.ts";
import { SORTS, inUse, type Command, type Model, type Msg, type SortId } from "#ui/agents/model.ts";

type Step = readonly [Model, readonly Command[]];

/** The popup the sort button opens: this role again, drawing its menu. */
const SORT_MENU = {
  mod: "workspaces",
  kind: "popup",
  width: 200,
  height: 220,
  props: { role: "agents", sortMenu: true },
} as const;

/** The popup the "+" of the agents opens: Herdr's own menu of what a new tab runs, the one the tab bar's "+" opens. */
const NEW_MENU = { mod: "new-menu", kind: "popup", width: 250, height: 512, props: {} } as const;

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
    project: model.project,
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

/** What a copy that is not in use has read, which is nothing: what it kept would be old by the time it is used again. */
const UNREAD = {
  loaded: false,
  fleet: undefined,
  store: undefined,
  pins: [],
  changed: {},
  held: undefined,
  hovered: undefined,
  derived: undefined,
  order: undefined,
} as const satisfies Partial<Model>;

/** Takes in the project in focus: another project lists its agents; a copy that comes into or goes out of use starts unread. */
function takeProject(model: Model, project: readonly string[] | undefined): Step {
  const next = { ...model, project };
  return inUse(next) === inUse(model) ? rederive(next) : [{ ...next, ...UNREAD }, []];
}

/**
 * Whether a card's time reads another at `at` than as last drawn: "4m" stays for a minute, and drawing the list again has
 * Herdr paint its whole window.
 */
function timesMoved({ derived, changed, now }: Model, at: number): boolean {
  return (derived?.list ?? []).some(({ address }) => {
    const since = changed[address]?.at;
    return elapsedText(since, now) !== elapsedText(since, at);
  });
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

/** What each message does to the model: one step per message. */
type Steps = { readonly [K in Msg["type"]]: (model: Model, msg: Extract<Msg, { type: K }>) => Step };

const stay = (model: Model): Step => [model, []];

const handlers: Steps = {
  storedLoaded: (model, { stored, at }) =>
    stay({ ...model, loaded: true, now: at, pins: stored.pins, changed: stored.changed }),
  projectRead: (model, { project }) => takeProject(model, project),
  lookRead: (model, { look }) => stay({ ...model, look }),
  layoutRead: (model, { layout }) => stay({ ...model, layout }),
  sortRead: (model, { id }) => {
    const sort = sortOf(id);
    return sort === model.sort ? stay(model) : rederive({ ...model, sort });
  },
  storeRead: (model, { store }) => rederive({ ...model, store }),
  fleetRead: takeFleet,
  tick: (model, { at, drawn }) => stay(drawn && timesMoved(model, at) ? { ...model, now: at } : model),
  hover: (model, { address, on }) => {
    if ((model.hovered === address) === on) return stay(model);
    return stay({ ...model, hovered: on ? address : undefined });
  },
  toggleFold: (model, { key }) => stay({ ...model, folded: toggled(model.folded, key) }),
  togglePin: (model, { address }) => togglePin(model, address),
  focusAgent: (model, { pane }) => [endHover(model), [{ type: "focusPane", pane }]],
  focusPane: (model, { pane }) => [model, [{ type: "focusPane", pane }]],
  peek: (model, { terminal }) => [model, [{ type: "peekTerminal", terminal }]],
  // The chat toggle acts on the focused pane, so the agent's pane takes the focus first and the toggle follows.
  showChat: (model, { pane, inChat }) => [
    endHover(model),
    [{ type: "focusPane", pane }, ...(inChat ? [] : [{ type: "toggleChat" } as const])],
  ],
  showTerminal: (model, { pane, inChat }) => [
    endHover(model),
    [{ type: "focusPane", pane }, ...(inChat ? [{ type: "toggleChat" } as const] : [])],
  ],
  openSortMenu: (model) => [model, [{ type: "openOverlay", spec: SORT_MENU }]],
  newAgent: (model) => [model, [{ type: "openOverlay", spec: NEW_MENU }]],
  toggleSidebar: (model) => [model, [{ type: "toggleSidebar" }]],
  pickSort: (model, { id }) => [model, [{ type: "setShared", key: SORT_KEY, value: id }, ...closeMenu(model)]],
  openLookSettings: (model) => [model, [...closeMenu(model), { type: "openSettings", section: "look" }]],
  commandFailed: stay,
};

/**
 * The model after one message and the commands it asks for. A message that changes nothing gives back the same model.
 *
 * @param {Model} model - The model before the message.
 * @param {Msg} msg - What happened.
 * @returns {Step} The model after it, and the commands to run once it is drawn.
 */
export function update(model: Model, msg: Msg): Step {
  // The readings of one draw come one after another, so some may still reach a copy the project just put out of use.
  if (!inUse(model) && msg.type !== "projectRead") return stay(model);
  // The table pairs each message type with its own handler; the lookup by a generic type cannot show TypeScript that pairing.
  const handler = handlers[msg.type] as (model: Model, msg: Msg) => Step;
  return handler(model, msg);
}
