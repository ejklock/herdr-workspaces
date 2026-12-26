// Opens a workspace, or one space of it, in its own Herdr window: a separate Herdr process whose app home is a folder of its
// own, holding a mirror of this home's mods and settings, and sharing this home's workspace store. `planOpen` decides the
// steps; this runs them through the host interpreter and reports the one that failed.
import { CHAT_PANES_SHARED, LAST_FILES_SHARED } from "@herdr-ade/kernel";
import { runHost } from "#adapters/host.ts";
import {
  OPTIONAL_WINDOW_SOURCES,
  runOpen,
  windowHome,
  windowShared,
  type OpenStart,
  type OpenStep,
} from "#kernel/window.ts";
import type { OpenWindowCommand } from "#ui/window/command.ts";
import {
  STEP_LABELS,
  TITLE,
  alreadyRunning,
  failure,
  notCopied,
  planOpen,
  stepProgram,
  type PlannedStep,
} from "#ui/window/plan.ts";

/** The host interpreter, which a test replaces with a scripted one. */
type Host = typeof runHost;

// The window homes whose open is in progress: a second request for one of them does nothing until its new window answers on
// its socket (or a deadline passes) or its open fails.
const opening = new Set<string>();

/** The mod folders installed in the main home, a linked one included, as paths relative to it; throws when they cannot be listed. */
async function installedMods(host: Host, mainHome: string): Promise<string[]> {
  const args = ["-L", `${mainHome}/mods`, "-mindepth", "1", "-maxdepth", "1", "-type", "d", "!", "-name", ".*"];
  const listing = await host({ verb: "exec", command: "/usr/bin/find", args });
  if (listing.code !== 0) throw new Error(failure("Listing the installed mods", listing.stderr));
  const root = `${mainHome}/`;
  return listing.stdout.split("\n").flatMap((path) => (path.startsWith(root) ? [path.slice(root.length)] : []));
}

/** The mod folders and the optional sources the main home holds, as the relative paths `planOpen` takes. */
async function presentSources(host: Host, mainHome: string): Promise<string[]> {
  const mods = await installedMods(host, mainHome);
  const found = await Promise.all(
    OPTIONAL_WINDOW_SOURCES.map(async (path) =>
      (await host({ verb: "exec", command: "/bin/test", args: ["-e", `${mainHome}/${path}`] })).code === 0
        ? path
        : undefined,
    ),
  );
  return [...mods, ...found.filter((path) => path !== undefined)];
}

// A live Herdr answers on its socket; nc exits 0 once it connected, whatever the stale file a crash left behind.
const isRunning = async (host: Host, socket: string): Promise<boolean> =>
  (await host({ verb: "exec", command: "/bin/sh", args: ["-c", 'exec /usr/bin/nc -w 2 -U "$0" </dev/null', socket] }))
    .code === 0;

/** Writes the window's shared state: its existing file's keys, the window's own, the welcome state of the main home, and what this window knows. */
async function writeShared(host: Host, step: Extract<OpenStep, { kind: "shared" }>): Promise<void> {
  const text = await host({ verb: "readTextFile", path: step.path });
  // The main home's file only lends the welcome state; one that cannot be read must not fail the open.
  const mainText = await host({ verb: "readTextFile", path: `${step.mainHome}/shared.json` }).catch(() => undefined);
  const known = {
    chats: host({ verb: "shared", key: CHAT_PANES_SHARED }),
    files: host({ verb: "shared", key: LAST_FILES_SHARED }),
    panes: host({ verb: "panes" }).map(({ pane }) => pane),
  };
  const state = windowShared(text, step.id, step.mainHome, mainText, { space: step.space, known });
  await host({
    verb: "writeTextFile",
    path: step.path,
    text: `${JSON.stringify(state, null, 2)}\n`,
    expected: text,
  });
}

/** Runs one planned step; gives the reason it failed, or undefined. */
async function runStep(host: Host, step: PlannedStep): Promise<string | undefined> {
  if (step.kind === "shared") {
    await writeShared(host, step);
    return undefined;
  }
  const { command, args } = stepProgram(step);
  const result = await host({ verb: "exec", command, args });
  return result.code === 0 ? undefined : result.stderr || `exit code ${result.code}`;
}

/** What an error says: its message, else the error itself. */
function reasonOf(error: unknown): string {
  const message = typeof error === "object" && error !== null && "message" in error ? error.message : undefined;
  return String(message ?? error);
}

/**
 * Runs the steps one after the other; gives the first failure, or undefined. A source the window can open without that
 * did not copy whole is told to the person, and the steps go on.
 */
async function runSteps(host: Host, steps: readonly PlannedStep[]): Promise<string | undefined> {
  for (const step of steps) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each step needs the one before it done
    const reason = await runStep(host, step).catch(reasonOf);
    if (reason === undefined) continue;
    if (step.kind !== "mirror" || step.spare === undefined) return failure(STEP_LABELS[step.kind], reason);
    host({ verb: "notify", notice: notCopied(step.spare, reason) });
  }
  return undefined;
}

/**
 * Runs the plan: gives { error } naming the step that failed, { launched: true } with the window's socket once the
 * window was started, or {} when nothing was started (already open here or elsewhere, or no window folder for the id).
 */
async function startOpen(host: Host, command: OpenWindowCommand): Promise<OpenStart & { socket?: string }> {
  try {
    const plan = planOpen({
      userHome: command.userHome,
      mainHome: command.mainHome,
      id: command.id,
      space: command.space,
      appHome: command.appHome,
      present: await presentSources(host, command.mainHome),
    });
    if (plan.kind === "refused") {
      host({ verb: "notify", notice: plan.notice });
      return {};
    }
    if (await isRunning(host, plan.socket)) {
      host({ verb: "notify", notice: alreadyRunning(command.space) });
      return {};
    }
    const error = await runSteps(host, plan.steps);
    return error === undefined ? { launched: true, socket: plan.socket } : { error };
  } catch (error) {
    return { error: failure("Opening the window", reasonOf(error)) };
  }
}

/** Waits for the milliseconds it is given. */
type Sleep = (ms: number) => Promise<unknown>;

/**
 * The open's wait: the sleep it was given, or a `/bin/sleep` process when it has none or the one it has throws or rejects.
 *
 * @param {Host} host - The host interpreter, which runs the process.
 * @param {Sleep | undefined} sleep - The sleep of the view running the open.
 * @returns {Sleep} Waits for the milliseconds it is given.
 */
function waitWith(host: Host, sleep: Sleep | undefined): Sleep {
  const onProcess: Sleep = (ms) => host({ verb: "exec", command: "/bin/sleep", args: [String(ms / 1000)] });
  if (sleep === undefined) return onProcess;
  return async (ms) => {
    try {
      return await sleep(ms);
    } catch {
      return onProcess(ms);
    }
  };
}

/**
 * Opens the workspace, or the space the command names, in a new Herdr window, or says so when that window is already open. A failed step stops the open and
 * shows as a notification naming the step and its error. The window's home stays held in `opening` until the new Herdr
 * answers on its socket or the deadline passes, or until a failure frees it.
 *
 * @param {OpenWindowCommand} command - The workspace to open and the homes the open starts from.
 * @param {Host} [host] - The host interpreter.
 * @param {(ms: number) => Promise<unknown>} [sleep] - The sleep of the view running the open, which the open's waits go to; with none, a `/bin/sleep` process does the waiting.
 * @returns {Promise<void>} Resolves once the open has ended, having notified when it did not open.
 */
export async function openWorkspaceWindow(
  command: OpenWindowCommand,
  host: Host = runHost,
  sleep?: Sleep,
): Promise<void> {
  let socket = "";
  const result = await runOpen({
    opening,
    key: windowHome(command.userHome, command.id, command.space),
    start: async () => {
      const started = await startOpen(host, command);
      socket = started.socket ?? socket;
      return started;
    },
    probe: () => isRunning(host, socket),
    sleep: waitWith(host, sleep),
    now: Date.now,
  });
  if (result.error !== undefined)
    host({ verb: "notify", notice: { title: TITLE, body: result.error, level: "error" } });
}
