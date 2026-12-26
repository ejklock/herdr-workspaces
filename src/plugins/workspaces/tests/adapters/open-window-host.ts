// A scripted host for the window open's waits: it records every program run, and every probe of the window's socket answers
// "not running" until the given number of probes, then "running", so the open waits once for each probe that failed after
// the launch.
export type Exec = { command: string; args: string[] };

export const USER_HOME = "/users/me";
export const APP_HOME = "/users/me/.config/herdr-app";

/** The command that opens the window of workspace `base` from the main home. */
export const openBase = {
  type: "openWindow" as const,
  id: "base",
  userHome: USER_HOME,
  appHome: APP_HOME,
  mainHome: APP_HOME,
};

/**
 * @param {number} refusals - How many probes of the socket fail before one succeeds.
 * @returns {{ run: never, execs: Exec[] }} The host interpreter to pass to the open and the programs it ran.
 */
export function hostWaitingFor(refusals: number) {
  const execs: Exec[] = [];
  let probes = 0;
  const run = (command: { verb: string } & Record<string, unknown>) => {
    switch (command.verb) {
      case "exec": {
        const call = { command: command.command as string, args: (command.args as string[]) ?? [] };
        execs.push(call);
        const refused = call.command === "/bin/sh" && ++probes <= refusals;
        return Promise.resolve({ code: refused ? 1 : 0, stdout: "", stderr: "" });
      }
      case "readTextFile":
        return Promise.resolve(null);
      case "writeTextFile":
        return Promise.resolve(null);
      case "shared":
        return undefined;
      case "panes":
        return [];
      case "notify":
        return "n1";
      default:
        throw new Error(`unexpected verb ${command.verb}`);
    }
  };
  return { run: run as never, execs };
}
