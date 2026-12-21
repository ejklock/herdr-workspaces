// The sidebar's host commands, run: a command is a plain object with a `verb`, and each verb is run by one function that
// calls the matching Herdr function. The file also holds the one warning every role passes to the loop, which it writes to
// a log file through the same verbs.

import {
  appHome,
  closeOverlay,
  exec,
  hc,
  nextCommand,
  notify,
  openOverlay,
  pickFolder,
  readTextFile,
  run,
  setAgentOrder,
  setShared,
  watchFolder,
  writeTextFile,
  type ExecResult,
  type FolderWatch,
  type OverlaySpec,
} from "herdr";
import { LogWriter } from "@herdr-ade/kernel";

/** What a notification carries: a title, and optionally a body, a level and an action. */
export type Notice = Parameters<typeof notify>[0];

/** A command the sidebar asks of Herdr or of the user's machine. */
export type HostCommand =
  | { verb: "setShared"; key: string; value: unknown }
  | { verb: "run"; name: string; args?: Record<string, unknown> }
  | { verb: "exec"; command: string; args?: string[]; options?: { cwd?: string; on?: string | null; timeout?: number } }
  | { verb: "hc"; args: string[] }
  | { verb: "notify"; notice: Notice }
  | { verb: "readTextFile"; path: string; on?: string | null }
  | { verb: "writeTextFile"; path: string; text: string; expected: string | null }
  | { verb: "openOverlay"; spec: OverlaySpec }
  | { verb: "closeOverlay"; id: string }
  | { verb: "watchFolder"; path: string }
  | { verb: "pickFolder"; prompt?: string }
  | { verb: "nextCommand" }
  | { verb: "setAgentOrder"; addresses: string[] };

/** What each verb gives back: Herdr's own result, a promise of it where Herdr's function is asynchronous. */
export type HostResults = {
  setShared: null;
  run: null;
  exec: Promise<ExecResult>;
  hc: Promise<ExecResult>;
  notify: string;
  readTextFile: Promise<string | null>;
  writeTextFile: Promise<null>;
  openOverlay: string;
  closeOverlay: null;
  watchFolder: FolderWatch;
  pickFolder: Promise<string | null>;
  nextCommand: Promise<string>;
  setAgentOrder: null;
};

/** One function per verb: it calls the Herdr function of that name with the command's fields. */
const verbs: { [V in HostCommand["verb"]]: (command: Extract<HostCommand, { verb: V }>) => HostResults[V] } = {
  setShared: (c) => setShared(c.key, c.value),
  run: (c) => run(c.name, c.args),
  exec: (c) => exec(c.command, c.args, c.options),
  hc: (c) => hc(c.args),
  notify: (c) => notify(c.notice),
  readTextFile: (c) => readTextFile(c.path, c.on === undefined ? undefined : { on: c.on }),
  writeTextFile: (c) => writeTextFile(c.path, c.text, c.expected),
  openOverlay: (c) => openOverlay(c.spec),
  closeOverlay: (c) => closeOverlay(c.id),
  watchFolder: (c) => watchFolder(c.path),
  pickFolder: (c) => pickFolder(c.prompt === undefined ? undefined : { prompt: c.prompt }),
  nextCommand: () => nextCommand(),
  setAgentOrder: (c) => setAgentOrder(c.addresses),
};

/** The window's warning log, one writer for every role so two warnings never race over the file. */
const warningLog = new LogWriter(
  {
    appHome,
    readTextFile: (path) => runHost({ verb: "readTextFile", path }),
    writeTextFile: (path, text, expected) => runHost({ verb: "writeTextFile", path, text, expected }),
  },
  "workspaces.log",
);

/** The sleep of the view that started last; none until a view has started. */
let viewSleep: ((ms: number) => Promise<unknown>) | undefined;

/**
 * Gives the sleep of the view that started to the warning log and to the window open: a line's deadline and the open's
 * waits go to it, so neither runs a process to wait. Each role passes it to its mount, which calls it with the view's root
 * context, and a later view's sleep replaces the one before.
 *
 * @param {{ sleep: (ms: number) => Promise<void> }} cx - The root context of the view, as far as the log and the open need it.
 * @returns {void} Nothing.
 */
export function startWarningLog(cx: { sleep: (ms: number) => Promise<void> }): void {
  const sleep = (ms: number) => cx.sleep(ms);
  warningLog.useSleep(sleep);
  viewSleep = sleep;
}

/**
 * Waits on the sleep of the view that started last, or on `fallback` when no view has started or that view's sleep throws
 * or rejects, as a closed view's does.
 *
 * @param {number} ms - How long to wait, in milliseconds.
 * @param {(ms: number) => Promise<unknown>} fallback - Waits for the milliseconds it is given without a view.
 * @returns {Promise<unknown>} Settles once the wait is over.
 */
export async function sleepOnView(ms: number, fallback: (ms: number) => Promise<unknown>): Promise<unknown> {
  if (viewSleep === undefined) return fallback(ms);
  try {
    return await viewSleep(ms);
  } catch {
    return fallback(ms);
  }
}

/**
 * The warning a role passes to the loop: one line, `<ISO time> <role>: <message>`, added to the end of the window's
 * `logs/workspaces.log` and led by the role's name so a line says which copy of the sidebar wrote it. The file keeps the last
 * 200 lines. The write runs after the call returns, so the loop's render is not held up; the writer bounds how many warnings
 * wait and how long a line may take (`@herdr-ade/kernel`).
 *
 * @param {string} role - The role's name.
 * @returns {(message: string) => void} Logs one warning line.
 */
export function roleWarning(role: string): (message: string) => void {
  return (message) => warningLog.write(role, message);
}

/**
 * Runs a host command. The Herdr function runs at once, so a command that throws or rejects does so as that function
 * does, and the caller handles it as before.
 *
 * @param {HostCommand} command - The command to run.
 * @returns {HostResults[HostCommand["verb"]]} What Herdr's function for the command's verb gives.
 * @throws {Error} When the command's verb has no function here.
 */
export function runHost<C extends HostCommand>(command: C): HostResults[C["verb"]] {
  if (!Object.hasOwn(verbs, command.verb)) throw new Error(`No host function for the verb "${command.verb}".`);
  // The table pairs each verb with its own command type; the lookup by a generic verb cannot show TypeScript that pairing.
  const verb = verbs[command.verb] as unknown as (command: C) => HostResults[C["verb"]];
  return verb(command);
}
