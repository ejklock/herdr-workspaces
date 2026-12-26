// The chat toggle as its program reaches Herdr: the commands sent to the mod, what a look reads, the run of a toggle and
// the writes a look asks for. It imports nothing from Herdr or the kit.
import type { Adapters } from "@herdr-ade/view-program";
import type { HcRun } from "#bind/bind.ts";
import { layoutArgs, linksOnMachine } from "#chat/layout-links.ts";
import { PANE_BUTTONS_SHARED, paneButtons, type ButtonPane } from "#chat/pane-buttons.ts";
import type { FocusRow, PaneRow } from "#chat/pane-swap.ts";
import type { MachineState } from "#chat/toggle-intent.ts";
import { commandWaitLine, errorLine, linkedLine } from "#chat/toggle-log.ts";
import { tooltipOf, type Binding } from "#chat/tooltip.ts";
import type { SeenPanes, ToggleCommand, ToggleMsg } from "#ui/chat-toggle/model.ts";
import type { ToggleWorld } from "#ui/chat-toggle/program.ts";
import { hasChatAdapter } from "./chat-programs.ts";
import { ToggleMemory, type MemoryHost } from "./toggle-memory.ts";
import { runToggle, type RunnerHost } from "./toggle-runner.ts";

/** How long the toggle waits after the wait for a command failed, before it waits again. */
const COMMAND_RETRY_MS = 1000;

/** What the toggle takes from Herdr. */
export type ToggleHost = Pick<MemoryHost, "storage" | "shared" | "setShared"> & {
  readonly panes: () => readonly (PaneRow & ButtonPane)[];
  readonly focused: () => FocusRow | null | undefined;
  /** The address of every terminal that exists. */
  readonly terminals: () => readonly string[];
  readonly machines: () => readonly MachineState[];
  /** The key bindings, which a button's tooltip names. */
  readonly keys: () => readonly Binding[];
  /** Runs `hc`, which reads the layout the core of a machine holds. */
  readonly hc: HcRun;
  readonly nextCommand: () => Promise<string>;
  readonly run: (command: string, args: Record<string, unknown>) => unknown;
  readonly notify: (note: { title: string; body: string; level: "warning" }) => unknown;
  /** Adds one line to the toggle's log. */
  readonly log: (line: string) => void;
};

/** What the program is given and what runs its commands. */
export type ToggleAdapters = {
  readonly world: ToggleWorld;
  readonly adapters: Adapters<ToggleCommand, ToggleMsg>;
};

/**
 * Tells the person that the toggle hit an error.
 *
 * @param {ToggleHost["notify"]} notify - Shows a notification.
 * @param {unknown} error - What was thrown.
 * @param {string} then - The sentence that says what happens next.
 */
function reportFailure(notify: ToggleHost["notify"], error: unknown, then: string): void {
  const reason = (error instanceof Error ? error.message : String(error)).trim();
  try {
    notify({
      title: "The chat toggle hit an error",
      body: `${/[.!?]$/.test(reason) ? reason : `${reason}.`} ${then}`,
      level: "warning",
    });
  } catch {
    // Nothing is left to tell when the notification itself fails.
  }
}

/** What follows an error that ended one press. */
const NEXT_WORKS = "The next press still works.";

/**
 * Waits for the commands sent to the mod and hands each one on. An error of the wait is told once for each run of failures;
 * a failing wait would otherwise fail again at once, for ever.
 */
async function hearCommands(
  { nextCommand, log, notify }: ToggleHost,
  heard: (command: string) => void,
  sleep: (ms: number) => Promise<void>,
): Promise<never> {
  let waitFailing = false;
  for (;;) {
    let command: string;
    try {
      // oxlint-disable-next-line eslint/no-await-in-loop -- one command at a time, in the order sent
      command = await nextCommand();
      waitFailing = false;
    } catch (error) {
      if (!waitFailing) {
        log(commandWaitLine(error));
        reportFailure(notify, error, "Presses are not heard until it recovers; it tries again every second.");
      }
      waitFailing = true;
      // oxlint-disable-next-line eslint/no-await-in-loop -- the wait before the next try
      await sleep(COMMAND_RETRY_MS);
      continue;
    }
    heard(command);
  }
}

/**
 * The toggle's side of Herdr for one instance of its block, with the memory that instance keeps.
 *
 * @param {ToggleHost} host - What the toggle takes from Herdr.
 * @returns {ToggleAdapters} What the program is given and what runs its commands.
 */
export function toggleAdapters(host: ToggleHost): ToggleAdapters {
  const memory = new ToggleMemory({ ...host, say: host.log });
  const seen = (): SeenPanes => ({ panes: host.panes(), chats: memory.chats() });
  const focus = (): FocusRow | undefined => host.focused() ?? undefined;
  const say = (toggle: number | undefined, line: string): void =>
    host.log(toggle === undefined ? line : `#${toggle} ${line}`);
  const runner: RunnerHost = {
    panes: host.panes,
    focus,
    run: (command, args) => void host.run(command, args),
    stopped: (body) => void host.notify({ title: "The chat toggle stopped", body, level: "warning" }),
    failed: (error) => reportFailure(host.notify, error, NEXT_WORKS),
    say,
    memory,
    splits: { last: undefined },
  };

  /** The pane headers' chat buttons; every mod redraws on a shared value's change, so undefined when they are shared already. */
  const changedButtons = (panes: readonly ButtonPane[]): ReturnType<typeof paneButtons> | undefined => {
    const bound = host.keys();
    const buttons = paneButtons(panes, memory.chats(), hasChatAdapter, (label) => tooltipOf(bound, label));
    return JSON.stringify(host.shared(PANE_BUTTONS_SHARED) ?? {}) === JSON.stringify(buttons) ? undefined : buttons;
  };

  const look = (): ToggleMsg => {
    const panes = host.panes();
    return {
      type: "looked",
      seen: { panes, chats: memory.chats() },
      buttons: changedButtons(panes),
      unsaved: memory.unsaved(),
      placed: memory.leftPlaced(panes),
      machines: host.machines(),
      now: Date.now(),
    };
  };

  /** Reads what a machine's layout says of some chat panes; a layout that could not be read is logged and tells of none. */
  const readLinks = async (machine: string | null, panes: readonly string[]): Promise<ToggleMsg> => {
    try {
      const { code, stdout, stderr } = await host.hc(layoutArgs(machine));
      if (code !== 0) throw new Error(stderr.trim() || `hc ended with ${code}`);
      return { type: "linksRead", links: linksOnMachine(stdout, machine, panes) };
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      memory.failed(`the layout of ${machine ?? "this computer"} was not read: ${why}`);
      return { type: "linksRead", links: new Map() };
    }
  };

  return {
    world: {
      hear: (send, { spawn }) =>
        void spawn((cx) =>
          hearCommands(
            host,
            (command) => {
              try {
                send({ type: "heard", command, focus: focus(), seen: seen(), now: Date.now() });
              } catch (error) {
                host.log(errorLine(error));
                reportFailure(host.notify, error, NEXT_WORKS);
              }
            },
            (ms) => cx.sleep(ms),
          ),
        ),
      look,
      lookAtIntents: () => {
        const now = Date.now();
        return {
          type: "intentsLooked",
          seen: seen(),
          pending: memory.pending(now),
          terminals: host.terminals(),
          machines: host.machines(),
          now,
        };
      },
      run: (run, send, { spawn }) =>
        void spawn(async (cx) => {
          const { intentsLeft } = await runToggle(runner, run, {
            id: run.id,
            sleep: (ms) => cx.sleep(ms),
            progressed: () => send({ type: "progressed", id: run.id, now: Date.now() }),
          });
          send({ type: "ended", id: run.id, intentsLeft });
          // The header of the pane the toggle left takes its button now, not at the next look of a list at rest.
          send(look());
        }),
    },
    adapters: {
      "chats.forget": ({ panes }) => memory.forget(panes),
      "links.read": ({ machine, panes }) => readLinks(machine, panes),
      "chats.link": ({ pairs }) => {
        memory.link(pairs);
        for (const [pane, terminal] of pairs) host.log(linkedLine(pane, terminal));
      },
      "buttons.share": ({ buttons }) => void host.setShared(PANE_BUTTONS_SHARED, buttons),
      "intents.drop": ({ terminals }) => memory.dropIntents(terminals),
      "intents.settle": ({ done }) => memory.settle(done, Date.now()),
      "failure.log": ({ why }) => memory.failed(why),
    },
  };
}
