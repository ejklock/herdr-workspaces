// The app as the root program reaches it: the wait before the chat's content enters, the agent programs Herdr knows and
// the machines that run on this computer, each ending in a message however it went, and the way back to the terminal,
// whose refusal alone is thrown, for the loop to write to the log. It imports nothing from Herdr or the kit, so a node
// test runs it against a computer that is all fakes.
import { localMachines } from "@herdr-ade/kernel";
import { ENTER_DELAY_MS } from "@herdr-ade/look";
import type { Adapters } from "@herdr-ade/view-program";
import { backCommand } from "#chat/pane-swap.ts";
import type { AppCommand, AppMsg, Msg } from "#ui/conversation/model.ts";

/** What the app's commands reach outside the program through, and the wait of the entrance. */
export type AppDeps = {
  readonly sleep: (ms: number) => Promise<void>;
  /** The agent programs in Herdr's program table. */
  readonly knownAgents: () => Promise<readonly { readonly key: string }[]>;
  readonly hc: (args: string[]) => Promise<{ readonly code: number; readonly stdout: string; readonly stderr: string }>;
  /** Keeps the machines that run on this computer where what is outside the program reads them. */
  readonly keepLocal: (local: ReadonlySet<string>) => void;
  /** Asks for the draw whose reading of the app takes the machines just kept. */
  readonly askDraw: () => void;
  /** Runs a command of the app by its name; it throws when the app refuses it. */
  readonly run: (name: string) => unknown;
};

const toApp = (msg: AppMsg): Msg => ({ type: "appEvent", msg });

/**
 * Makes the adapters of the app's commands. The wait answers even when it fails; a program table that cannot be read
 * names no program; a listing that cannot be run, fails or is not one names no machine of this computer. The machines are
 * kept, then one draw is asked, and the answer carries none of them: the reading of the app at a draw is what takes them.
 * The way back is the command `backCommand` in `chat/pane-swap.ts` builds and the chat toggle reads with
 * `backTerminalOf`: the toggle closes the chat pane, so nothing is answered.
 *
 * @param {AppDeps} deps - The wait, Herdr's program table and `hc`, where the machines of this computer are kept, the
 *   ask for a draw and the app's commands.
 * @returns {Adapters<AppCommand, Msg>} One adapter for each command of the app.
 */
export function appAdapters(deps: AppDeps): Adapters<AppCommand, Msg> {
  return {
    "app.enter": async () => {
      try {
        await deps.sleep(ENTER_DELAY_MS);
      } catch {
        // A wait that fails ends the entrance too: the content is never left drawn at its start.
      }
      return toApp({ type: "entered" });
    },
    "app.programs": async () => {
      try {
        return toApp({ type: "programs", keys: (await deps.knownAgents()).map((program) => program.key) });
      } catch {
        return toApp({ type: "programs", keys: [] });
      }
    },
    "app.machines": async () => {
      let listing = "";
      try {
        const answer = await deps.hc(["machine", "ls", "--json"]);
        if (answer.code === 0) listing = answer.stdout;
      } catch {
        // A listing that cannot be run names no machine, as one that fails.
      }
      deps.keepLocal(localMachines(listing));
      try {
        deps.askDraw();
      } catch {
        // A chat that cannot be asked takes the machines at its next draw.
      }
      return toApp({ type: "machines" });
    },
    "app.markSeen": async ({ terminal, turn }) => {
      const { code, stderr } = await deps.hc(["label", terminal, `herdr.seen=${turn}`]);
      if (code !== 0) throw new Error(`hc label ended with ${code}: ${stderr.trim()}`);
    },
    "app.backToTerminal": ({ terminal }) => {
      deps.run(backCommand(terminal));
    },
  };
}
