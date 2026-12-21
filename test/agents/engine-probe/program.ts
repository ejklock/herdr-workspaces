// The one program both view loops run: a list of agent cards, the same size as the sidebar's agents list, with a pure `update`.
// The loops differ only in how they run it: the plain loop calls `update` and runs each command as a function, the Effect loop
// runs each command as an Effect and the tick as a Stream.

export type Status = "working" | "idle" | "blocked" | "done";

export type Agent = {
  readonly id: string;
  readonly title: string;
  readonly status: Status;
};

export type Model = {
  readonly agents: readonly Agent[];
  readonly pinned: readonly string[];
  readonly focused: string | null;
  /** Seconds since the list opened: the one value the timer changes, shown in the working card's status line. */
  readonly seconds: number;
};

export type Msg =
  | { readonly type: "tick" }
  | { readonly type: "pin"; readonly id: string }
  | { readonly type: "focus"; readonly id: string }
  | { readonly type: "focused"; readonly id: string };

export type Cmd =
  | { readonly type: "store-pins"; readonly pinned: readonly string[] }
  | { readonly type: "focus"; readonly id: string };

/** The shared store key the pins live under. */
export const PINS_KEY = "engine-probe.pins";

/** How many cards the list holds: about the sidebar's agents list on a busy day. */
export const CARD_COUNT = 12;

const STATUSES: readonly Status[] = ["working", "idle", "blocked", "done"];
/** The card whose status line shows the timer's seconds. */
export const TICKING_CARD = "agent-3";

/**
 * Builds the opening model: twelve agents with fixed titles and a cycle of statuses.
 *
 * @param {readonly string[]} pinned - The ids stored as pinned.
 * @returns {Model} The model before any message.
 */
export function initialModel(pinned: readonly string[]): Model {
  const agents: Agent[] = [];
  for (let index = 1; index <= CARD_COUNT; index += 1) {
    const status = index === 3 ? "working" : (STATUSES[index % STATUSES.length] ?? "idle");
    agents.push({ id: `agent-${index}`, title: `Agent ${index} in workspace ${Math.ceil(index / 3)}`, status });
  }
  return { agents, pinned, focused: null, seconds: 0 };
}

/**
 * The model after one message, and the commands it asks for. Pure: the same input gives the same output.
 *
 * @param {Model} model - The model before the message.
 * @param {Msg} msg - What happened.
 * @returns {readonly [Model, readonly Cmd[]]} The next model and the commands to run.
 */
export function update(model: Model, msg: Msg): readonly [Model, readonly Cmd[]] {
  switch (msg.type) {
    case "tick":
      return [{ ...model, seconds: model.seconds + 1 }, []];
    case "pin": {
      const pinned = model.pinned.includes(msg.id)
        ? model.pinned.filter((id) => id !== msg.id)
        : [...model.pinned, msg.id];
      return [{ ...model, pinned }, [{ type: "store-pins", pinned }]];
    }
    case "focus":
      return [model, [{ type: "focus", id: msg.id }]];
    case "focused":
      return [{ ...model, focused: msg.id }, []];
    default: {
      const unreachable: never = msg;
      return unreachable;
    }
  }
}
