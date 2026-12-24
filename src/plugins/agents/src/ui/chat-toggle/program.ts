// The chat toggle as a program for the shared loop: it hears the commands sent to the mod, looks at the pane list, and runs
// each toggle as a source of its own. A run is a source and not a command since the loop holds commands while a draw is owed,
// and Herdr may draw a block of no size late or never: a source starts at the press either way.
import type { Program, SourceHost, Sub } from "@herdr-ade/view-program";
import { initialModel, type ToggleCommand, type ToggleModel, type ToggleMsg, type ToggleRun } from "./model.ts";
import { update } from "./update.ts";
import { view } from "./view.ts";

/** How often the pane list is looked at while a toggle runs or an intent may wait, each of which changes it at any moment. */
const WATCH_MS = 100;

/**
 * How often the pane list is looked at the rest of the time, to forget closed chat panes and to share the pane headers' chat
 * buttons. A look reads every pane and key binding, which takes Herdr 0.1.21 about a millisecond with five panes, and no
 * event of Herdr stands for it: a block of no size may be drawn late or never.
 */
const REST_MS = 500;

type Send = (msg: ToggleMsg) => void;

/** What the toggle reads and runs outside itself. */
export type ToggleWorld = {
  /** Sends each command the mod is sent, until its task ends. */
  readonly hear: (send: Send, host: SourceHost) => void;
  /** Reads what a look at the pane list needs. */
  readonly look: () => ToggleMsg;
  /** Reads what a look at the intents left needs. */
  readonly lookAtIntents: () => ToggleMsg;
  /** Runs the steps of one toggle, sending its progress, its end and a look at the panes it left, until its task ends. */
  readonly run: (run: ToggleRun, send: Send, host: SourceHost) => void;
};

/** What a source gives the loop when all it has to end are the tasks it spawned, which the loop cancels. */
const nothingElse = (): void => undefined;

/** The subscriptions wanted for a state: the commands, the looks, and one source for each toggle that runs. */
const subscriptionsOf =
  (world: ToggleWorld) =>
  ({ repairDue, runs }: ToggleModel): readonly Sub<ToggleMsg>[] => [
    {
      key: "commands",
      kind: "source",
      start: (send, host) => {
        world.hear(send, host);
        return nothingElse;
      },
    },
    repairDue || runs.length > 0
      ? { key: "looks.often", kind: "tick", ms: WATCH_MS, toMsg: world.look }
      : { key: "looks", kind: "tick", ms: REST_MS, toMsg: world.look },
    ...(repairDue ? [{ key: "intents", kind: "tick", ms: WATCH_MS, toMsg: world.lookAtIntents } as const] : []),
    ...runs.map((run): Sub<ToggleMsg> => ({
      key: `run:${run.id}`,
      kind: "source",
      start: (send, host) => {
        world.run(run, send, host);
        return nothingElse;
      },
    })),
  ];

/**
 * The chat toggle's program.
 *
 * @param {ToggleWorld} world - What it reads and runs outside itself.
 * @returns {Program<ToggleModel, ToggleMsg, ToggleCommand>} The program to mount.
 */
export const chatToggle = (world: ToggleWorld): Program<ToggleModel, ToggleMsg, ToggleCommand> => ({
  init: () => [initialModel, []],
  update,
  view,
  subscriptions: subscriptionsOf(world),
});
