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

/** How many lines the warning log keeps: the newest ones. */
export const LOG_LINES = 200;

/** How many warnings may wait to be written, the one being written included; the newest beyond are dropped. */
export const LOG_PENDING = 8;

/** How many seconds a line may take to reach the log file, every read and write of it and its retry together, before it is dropped. */
export const LOG_STEP_SECONDS = 5;

/** What a step of the log gives when the line's deadline ran out first. */
const TIMED_OUT = Symbol("the log line timed out");

/** Where the warnings go, under the window's app home. */
const logPath = (): string => `${appHome()}/logs/workspaces.log`;

/**
 * Starts the deadline of one line: a promise that gives `TIMED_OUT` once `LOG_STEP_SECONDS` have passed. The mod's runtime
 * has no timers, so the deadline is a `/bin/sleep` run through the host, as the window open's does; it is started once per
 * line and every step of that line, the retry included, races against it. When that program cannot be started the line simply
 * has no deadline, and the promise never settles.
 *
 * @returns {Promise<typeof TIMED_OUT>} Settles with `TIMED_OUT` when the line's seconds run out; never rejects.
 */
function startLineDeadline(): Promise<typeof TIMED_OUT> {
  return runHost({
    verb: "exec",
    command: "/bin/sleep",
    args: [String(LOG_STEP_SECONDS)],
  }).then(
    () => TIMED_OUT,
    () => new Promise<never>(() => {}),
  );
}

/**
 * Gives what a step of the log gives, or `TIMED_OUT` when the line's deadline runs out first. The deadline belongs to the
 * whole line, not to this step, so a read, a write and a retry of one line spend the same seconds. A step that never settles
 * stays pending: it cannot be cancelled.
 *
 * @param {Promise<T>} step - The host call to wait for.
 * @param {Promise<typeof TIMED_OUT>} deadline - The deadline of the line the step belongs to.
 * @returns {Promise<T | typeof TIMED_OUT>} What the step gave, or `TIMED_OUT`; rejects as the step does.
 */
function withinLimit<T>(step: Promise<T>, deadline: Promise<typeof TIMED_OUT>): Promise<T | typeof TIMED_OUT> {
  return Promise.race([step, deadline]);
}

/**
 * Adds one line to the log. The file is read and written back whole with the text read as the snapshot to write over, so a
 * write that another window made stale rejects; it is tried again once from a fresh read, and the line is dropped when that
 * rejects too, when the file cannot be read, or when the line's one deadline of `LOG_STEP_SECONDS`, shared by every read and
 * write of it, runs out.
 *
 * @param {string} line - The line to add.
 * @returns {Promise<void>} Settles when the line is written or dropped; never rejects.
 */
async function appendLine(line: string): Promise<void> {
  const deadline = startLineDeadline();
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const path = logPath();
      // oxlint-disable-next-line eslint/no-await-in-loop -- the retry starts from a fresh read
      const before = await withinLimit(runHost({ verb: "readTextFile", path }), deadline);
      if (before === TIMED_OUT) return;
      const kept = before === null ? [] : before.split("\n").filter((entry) => entry !== "");
      const text = `${[...kept, line].slice(-LOG_LINES).join("\n")}\n`;
      // oxlint-disable-next-line eslint/no-await-in-loop -- the write goes over the snapshot just read
      await withinLimit(runHost({ verb: "writeTextFile", path, text, expected: before }), deadline);
      return;
    } catch {
      // A stale snapshot is tried once more; a warning that cannot be written has nowhere else to go.
    }
  }
}

/** The line being written; the next warning waits for it, so two warnings in a row do not race over the file. */
let writing: Promise<void> = Promise.resolve();

/** The warnings given and not yet written or dropped. */
let pending = 0;

/**
 * The warning a role passes to the loop: one line, `<ISO time> <role>: <message>`, added to the end of the window's
 * `logs/workspaces.log` and led by the role's name so a line says which copy of the sidebar wrote it. The file keeps the last
 * `LOG_LINES` lines. The write runs after the call returns, one at a time on one chain, so the loop's render is not held up;
 * at most `LOG_PENDING` warnings wait on it, and a newer one is dropped, so a host that stops answering cannot grow the queue.
 *
 * @param {string} role - The role's name.
 * @returns {(message: string) => void} Logs one warning line.
 */
export function roleWarning(role: string): (message: string) => void {
  return (message) => {
    if (pending >= LOG_PENDING) return;
    pending += 1;
    const line = `${new Date().toISOString()} ${role}: ${message.replaceAll("\n", " ")}`;
    writing = writing
      .then(() => appendLine(line))
      .finally(() => {
        pending -= 1;
      });
  };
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
