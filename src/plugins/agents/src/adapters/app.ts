// The app as the root program reaches it: the wait before the chat's content enters, the agent programs Herdr knows and
// the machines that run on this computer, each ending in a message however it went. No adapter throws. It imports nothing
// from Herdr or the kit, so a node test runs it against a computer that is all fakes.
import { localMachines } from "@herdr-ade/kernel";
import { ENTER_DELAY_MS } from "@herdr-ade/look";
import type { Adapters } from "@herdr-ade/view-program";
import type { AppCommand, AppMsg, Msg } from "#ui/conversation/model.ts";

/** What the app's commands reach outside the program through, and the wait of the entrance. */
export type AppDeps = {
  readonly sleep: (ms: number) => Promise<void>;
  /** The agent programs in Herdr's program table. */
  readonly knownAgents: () => Promise<readonly { readonly key: string }[]>;
  readonly hc: (args: string[]) => Promise<{ readonly code: number; readonly stdout: string }>;
  /** Keeps the machines that run on this computer where what is outside the program reads them. */
  readonly keepLocal: (local: ReadonlySet<string>) => void;
};

const toApp = (msg: AppMsg): Msg => ({ type: "appEvent", msg });

/**
 * Makes the adapters of the app's commands. The wait answers even when it fails; a program table that cannot be read
 * names no program; a listing that cannot be run, fails or is not one names no machine of this computer. The machines are
 * kept before they are answered.
 *
 * @param {AppDeps} deps - The wait, Herdr's program table and `hc`, and where the machines of this computer are kept.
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
      const local = localMachines(listing);
      deps.keepLocal(local);
      return toApp({ type: "machines", local: [...local] });
    },
  };
}
