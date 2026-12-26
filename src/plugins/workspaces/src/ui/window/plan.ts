// Opening a workspace in its own Herdr window, planned: which steps run, what each one runs, what to tell the person when
// nothing is opened and when a step failed. Pure: it imports no Herdr, and the adapter in `adapters/open-window.ts` runs what it plans.
import { openPlan, windowHome, type OpenStep } from "#kernel/window.ts";

/** A notification: a title, a body and how loud it is. */
export type Notice = { readonly title: string; readonly body: string; readonly level: "info" | "error" };

/** The title of the notification that names the step that failed. */
export const TITLE = "Could not open the window";

/** What a window shows, as the notifications call it. */
const shownIn = (space: string | undefined): string => (space === undefined ? "workspace" : "project");

/**
 * What the person is told when the window already answers on its socket.
 *
 * @param {string | undefined} space - The space the window is for; none for a workspace's.
 * @returns {Notice} The notification.
 */
export const alreadyRunning = (space: string | undefined): Notice => ({
  title: `This ${shownIn(space)} is already open`,
  body: "Its window is running; switch to it from the Dock or Mission Control.",
  level: "info",
});

/** A step of the open that runs: every step but the check that the window is not running. */
export type PlannedStep = Exclude<OpenStep, { kind: "running" }>;

/** A step of the open that is run as a program of the machine. */
export type ProgramStep = Exclude<PlannedStep, { kind: "shared" }>;

/**
 * What the person is told when a source the window can open without did not copy whole.
 *
 * @param {string} spare - What the source is called.
 * @param {string} reason - Why the copy failed.
 * @returns {Notice} The notification.
 */
export const notCopied = (spare: string, reason: string): Notice => ({
  title: `The window opens without all of ${spare}`,
  body: reason.trim() || "no details",
  level: "error",
});

/** What each step is called in the notification that names the one that failed. */
export const STEP_LABELS: Readonly<Record<PlannedStep["kind"], string>> = {
  folders: "Making the window's folders",
  removeFolders: "Removing the earlier editor mod folders",
  remove: "Removing the earlier layout file",
  mirror: "Copying the mods and settings",
  shared: "Writing the window's state",
  launch: "Starting Herdr",
};

/**
 * What a failed step says: its name, and the reason it gave.
 *
 * @param {string} step - What the step is called.
 * @param {unknown} detail - The reason; a blank one reads as "no details".
 * @returns {string} The text of the notification.
 */
export const failure = (step: string, detail: unknown): string => `${step}: ${String(detail).trim() || "no details"}`;

/**
 * The program a step runs. A folder is mirrored with its deletions (a file gone from a mod goes from the copy too; a mod
 * uninstalled from the main home stays in the window's) and symlinks followed, since a mod, keys.json and settings.json
 * are often links. A folder's own hidden folders stay out: the browser writes and deletes its frames in one while a page moves,
 * which fails the copy, and a linked checkout holds its history in another.
 *
 * @param {ProgramStep} step - A step that runs a program.
 * @returns {{ command: string, args: string[] }} The program and its arguments.
 */
export function stepProgram(step: ProgramStep): { command: string; args: string[] } {
  switch (step.kind) {
    case "folders":
      return { command: "/bin/mkdir", args: ["-p", ...step.paths] };
    case "mirror":
      return step.dir
        ? {
            command: "/usr/bin/rsync",
            args: ["-aL", "--delete", "--exclude=/.*/", `${step.from}/`, `${step.to}/`],
          }
        : { command: "/bin/cp", args: ["-f", step.from, step.to] };
    case "remove":
      return { command: "/bin/rm", args: ["-f", step.path] };
    case "removeFolders":
      return { command: "/bin/rm", args: ["-rf", ...step.paths] };
    case "launch":
      return { command: step.command, args: step.args };
  }
}

/** What the plan of an open comes to: nothing to open (and what to tell the person), or the steps to run. */
export type OpenWindowPlan =
  | { readonly kind: "refused"; readonly notice: Notice }
  | {
      readonly kind: "steps";
      /** The socket the window's Herdr answers on; a live one means the window is already open. */
      readonly socket: string;
      /** The steps after the check of the socket, in the order they run. */
      readonly steps: readonly PlannedStep[];
    };

/**
 * Plans the open of a workspace's window, or of a space's.
 *
 * @param {{ userHome: string, mainHome: string, id: string | null | undefined, space?: string, appHome: string, present: readonly string[] }} request -
 *   The user's home, the home that holds the store, the workspace (none for Default), the space the window is for (none for the whole workspace),
 *   this window's app home and the mod folders and optional sources found in the main home.
 * @returns {OpenWindowPlan} The steps; or a notice when the id names no window folder or the folder is this window's own.
 */
export function planOpen(request: {
  readonly userHome: string;
  readonly mainHome: string;
  readonly id: string | null | undefined;
  readonly space?: string | undefined;
  readonly appHome: string;
  readonly present: readonly string[];
}): OpenWindowPlan {
  const plan = openPlan(request);
  if (plan === undefined) {
    const own = windowHome(request.userHome, request.id, request.space) === request.appHome;
    return {
      kind: "refused",
      notice: own
        ? {
            title: `This ${shownIn(request.space)} is already open here`,
            body: "This window is its own.",
            level: "info",
          }
        : { title: TITLE, body: `The ${shownIn(request.space)} id cannot name a window folder.`, level: "error" },
    };
  }
  // The plan opens with the check that the window is not running, which gives the socket the open waits on afterwards.
  const [running, ...steps] = plan as [Extract<OpenStep, { kind: "running" }>, ...PlannedStep[]];
  return { kind: "steps", socket: running.socket, steps };
}
