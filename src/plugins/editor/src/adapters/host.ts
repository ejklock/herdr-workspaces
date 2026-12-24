// The editor's host commands, run: a command is a plain object with a `verb`, and each verb is run by one function that
// calls the matching Herdr function. Every view of the editor asks Herdr for state and for work through `runHost`.

import {
  appHome,
  closeOverlay,
  exec,
  focused,
  hc,
  layout,
  nextCommand,
  openOverlay,
  panes,
  props,
  readTextFile,
  run,
  setShared,
  settings,
  shared,
  spaces,
  terminals,
  theme,
  watchFolder,
  window,
  writeTextFile,
  type FolderWatch,
  type OverlaySpec,
} from "herdr";
import type { Exec, ExecOptions, ExecResult } from "@herdr-ade/kernel";

/** A request the editor makes of Herdr or of the user's machine; reads of Herdr's state are verbs too. */
export type HostCommand =
  | { verb: "appHome" }
  | { verb: "props" }
  | { verb: "focused" }
  | { verb: "panes" }
  | { verb: "spaces" }
  | { verb: "terminals" }
  | { verb: "theme" }
  | { verb: "settings" }
  | { verb: "window" }
  | { verb: "layout" }
  | { verb: "shared"; key: string }
  | { verb: "setShared"; key: string; value: unknown }
  | { verb: "run"; name: string; args?: Record<string, unknown> | undefined }
  | { verb: "exec"; command: string; args?: string[] | undefined; options?: ExecOptions | undefined }
  | { verb: "hc"; args: string[] }
  | { verb: "readTextFile"; path: string; on?: string | null | undefined }
  | { verb: "writeTextFile"; path: string; text: string; expected: string | null }
  | { verb: "openOverlay"; spec: OverlaySpec }
  | { verb: "closeOverlay"; id: string }
  | { verb: "watchFolder"; path: string }
  | { verb: "nextCommand" };

/** What each verb gives back: Herdr's own result, a promise of it where Herdr's function is asynchronous. */
export type HostResults = {
  appHome: string;
  props: ReturnType<typeof props>;
  focused: ReturnType<typeof focused>;
  panes: ReturnType<typeof panes>;
  spaces: ReturnType<typeof spaces>;
  terminals: ReturnType<typeof terminals>;
  theme: Record<string, string>;
  settings: Record<string, unknown>;
  window: ReturnType<typeof window>;
  layout: unknown;
  shared: unknown;
  setShared: null;
  run: null;
  exec: Promise<ExecResult>;
  hc: Promise<ExecResult>;
  readTextFile: Promise<string | null>;
  writeTextFile: Promise<null>;
  openOverlay: string;
  closeOverlay: null;
  watchFolder: FolderWatch;
  nextCommand: Promise<string>;
};

/** One function per verb: it calls the Herdr function of that name with the command's fields. */
const verbs: { [V in HostCommand["verb"]]: (command: Extract<HostCommand, { verb: V }>) => HostResults[V] } = {
  appHome: () => appHome(),
  props: () => props(),
  focused: () => focused(),
  panes: () => panes(),
  spaces: () => spaces(),
  terminals: () => terminals(),
  theme: () => theme(),
  settings: () => settings(),
  window: () => window(),
  layout: () => layout(),
  shared: (c) => shared(c.key),
  setShared: (c) => setShared(c.key, c.value),
  run: (c) => run(c.name, c.args),
  exec: (c) => exec(c.command, c.args, c.options),
  hc: (c) => hc(c.args),
  readTextFile: (c) => readTextFile(c.path, c.on === undefined ? undefined : { on: c.on }),
  writeTextFile: (c) => writeTextFile(c.path, c.text, c.expected),
  openOverlay: (c) => openOverlay(c.spec),
  closeOverlay: (c) => closeOverlay(c.id),
  watchFolder: (c) => watchFolder(c.path),
  nextCommand: () => nextCommand(),
};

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

/** Runs a program on the host, as Herdr's `exec`; the form the editor's logic modules take as their `Exec`. */
export const hostExec: Exec = (command, args, options) => runHost({ verb: "exec", command, args, options });

/**
 * Reads a text file through the host, as Herdr's `readTextFile`; the form the editor's logic modules take as a dependency.
 *
 * @param {string} path - The file to read.
 * @param {{ on?: string | null }} [options] - The machine to read from; this computer when absent.
 * @returns {Promise<string | null>} The file's text, or null when it does not exist.
 */
export const hostReadTextFile = (path: string, options?: { on?: string | null }): Promise<string | null> =>
  runHost({ verb: "readTextFile", path, on: options?.on });

/**
 * Writes a text file through the host, as Herdr's `writeTextFile`; the form the editor's logic modules take as a dependency.
 *
 * @param {string} path - The file to write.
 * @param {string} text - The text to write.
 * @param {string | null} expected - The text the file must still hold; null creates a new file.
 * @returns {Promise<null>} Settles once written; rejects when the file no longer holds `expected`.
 */
export const hostWriteTextFile = (path: string, text: string, expected: string | null): Promise<null> =>
  runHost({ verb: "writeTextFile", path, text, expected });
