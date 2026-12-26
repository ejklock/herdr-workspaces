// A stand-in for the "herdr" module for the toggle's virtual-clock test: every call goes to the host the test runs now.
/** What the stand-in, and the stand-in for `localStorage`, need of a host. */
export type Herdr = {
  readonly notes: string[];
  readonly shared: Map<string, unknown>;
  readonly sharedWrites: string[];
  readonly stored: Map<string, string>;
  log: string | null;
  focused(): unknown;
  hc(args: string[]): Promise<unknown>;
  machines(): unknown;
  nextCommand(): Promise<string>;
  panes(): unknown;
  run(command: string, args: Record<string, unknown>): void;
  terminals(): unknown;
  write(name: string, value: string): void;
};

/** The host the calls go to; the latest one made. */
export const wired: { host: Herdr | undefined } = { host: undefined };

/**
 * The host the calls go to.
 *
 * @returns {Herdr} The latest host made.
 * @throws {Error} When no host has been made.
 */
export function host(): Herdr {
  if (wired.host === undefined) throw new Error("no virtual host is running");
  return wired.host;
}

export const appHome = (): string => "/h";
export const focused = (): unknown => host().focused();
export const hc = (args: string[]): Promise<unknown> => host().hc(args);
export const keys = (): readonly unknown[] => [];
export const machines = (): unknown => host().machines();
export const nextCommand = (): Promise<string> => host().nextCommand();
export const notify = (note: { body: string }): void => {
  host().notes.push(note.body);
};
export const panes = (): unknown => host().panes();
export const terminals = (): unknown => host().terminals();
export const run = (command: string, args: Record<string, unknown>): void => host().run(command, args);
export const shared = (name: string): unknown => host().shared.get(name);
export const setShared = (name: string, value: unknown): void => {
  host().shared.set(name, value);
  host().sharedWrites.push(name);
};
export const readTextFile = async (): Promise<string | null> => host().log;
export const writeTextFile = async (_path: string, text: string): Promise<void> => {
  host().log = text;
};
