// A stand-in for the "herdr" module that holds the host's state, so a role can be mounted whole: what the role reads comes
// from `state`, and every call that writes or acts is recorded in `calls` and, for a shared value, kept in `state.shared`.
import { THEME } from "./rig.ts";

export const calls: { verb: string; args: unknown[] }[] = [];

export const state = {
  shared: {} as Record<string, unknown>,
  files: {} as Record<string, string | null>,
  layout: undefined as unknown,
  platform: "linux",
  updateReady: null as string | null,
  agents: [] as object[],
  terminals: [] as object[],
  panes: [] as object[],
  spaces: [] as object[],
  /** The exit code of every program the host runs. */
  exitCode: 0,
  /** The machines Herdr lists. */
  machines: [] as object[],
  /** Whether the window is in front. */
  windowActive: false,
  /** What running a program gives, when a test scripts it; the default is the exit code above and no output. */
  execAnswer: null as null | ((command: string, args: string[], options: object | undefined) => unknown),
  /** What `hc` gives, when a test scripts it. */
  hcAnswer: null as null | ((args: string[]) => unknown),
  /** The key commands the host hands out, one per wait; with none left a wait never ends, as when nobody presses the key. */
  keyCommands: [] as string[],
  /** What the folder picker answers. */
  pickedFolder: null as string | null,
  /** Whether reading a file rejects. */
  readFails: false,
  /** How many of the next file reads never settle, as when the host does not answer. */
  readHangs: 0,
  /** How many of the next file writes never settle. */
  writeHangs: 0,
  /** Holds every file read until it settles, so a test can close a view while a read is in flight. */
  readGate: null as null | Promise<void>,
  /** Whether `/bin/sleep` waits until a test lets it go (`sleeps`), instead of ending at once. */
  holdSleeps: false,
  /** The waits `/bin/sleep` is holding, oldest first; calling one ends that wait. */
  sleeps: [] as (() => void)[],
  /** Whether a write rejects when the text it expects is not what the file holds, as Herdr's does for a stale snapshot. */
  checkExpected: false,
  /** Runs after each file read, so a test can change the file as another window would. */
  afterRead: null as null | ((path: string) => void),
  /** Whether watching a folder rejects. */
  watchFails: false,
  watchers: [] as { path: string; cancelled: boolean; wake: (paths: string[]) => void }[],
};

/** Puts the stand-in back as it was at the start. */
export function reset(): void {
  calls.length = 0;
  state.shared = {};
  state.files = {};
  state.layout = undefined;
  state.platform = "linux";
  state.updateReady = null;
  state.agents = [];
  state.terminals = [];
  state.panes = [];
  state.spaces = [];
  state.exitCode = 0;
  state.machines = [];
  state.windowActive = false;
  state.execAnswer = null;
  state.hcAnswer = null;
  state.pickedFolder = null;
  state.keyCommands = [];
  state.readFails = false;
  state.readHangs = 0;
  state.writeHangs = 0;
  state.readGate = null;
  state.holdSleeps = false;
  state.sleeps = [];
  state.checkExpected = false;
  state.afterRead = null;
  state.watchFails = false;
  state.watchers = [];
}

const record = (verb: string, args: unknown[]): void => {
  calls.push({ verb, args });
};

export const theme = () => THEME;
export const shared = (key: string): unknown => state.shared[key];
export const setShared = (key: string, value: unknown): null => {
  record("setShared", [key, value]);
  state.shared[key] = value;
  return null;
};
export const home = () => "/users/me";
export const appHome = () => "/users/me/.config/herdr-app";
export const layout = () => state.layout;
export const window = () => ({ platform: state.platform, active: state.windowActive });
export const machines = () => state.machines;
export const updates = () => ({ app: { ready: state.updateReady } });
export const agents = () => state.agents;
export const terminals = () => state.terminals;
export const panes = () => state.panes;
export const spaces = () => state.spaces;
export const run = (name: string, args?: Record<string, unknown>): null => {
  record("run", [name, args]);
  return null;
};
export const exec = async (command: string, args?: string[], options?: object) => {
  record("exec", options === undefined ? [command, args] : [command, args, options]);
  if (state.holdSleeps && command === "/bin/sleep")
    return new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
      state.sleeps.push(() => resolve({ code: 0, stdout: "", stderr: "" }));
    });
  if (state.execAnswer !== null) return state.execAnswer(command, args ?? [], options);
  return { code: state.exitCode, stdout: "", stderr: "" };
};
export const notify = (notice: object): string => {
  record("notify", [notice]);
  return "n1";
};
export const readTextFile = async (path: string): Promise<string | null> => {
  record("readTextFile", [path]);
  if (state.readHangs > 0) {
    state.readHangs -= 1;
    return new Promise<string | null>(() => {});
  }
  if (state.readGate !== null) await state.readGate;
  if (state.readFails) throw new Error("cannot read");
  const text = state.files[path] ?? null;
  state.afterRead?.(path);
  return text;
};
export const writeTextFile = async (path: string, text: string, expected: string | null): Promise<null> => {
  record("writeTextFile", [path, text, expected]);
  if (state.writeHangs > 0) {
    state.writeHangs -= 1;
    return new Promise<null>(() => {});
  }
  if (state.checkExpected && expected !== (state.files[path] ?? null))
    throw new Error("the file changed since it was read");
  state.files[path] = text;
  return null;
};
export const openOverlay = (spec: object): string => {
  record("openOverlay", [spec]);
  return "o1";
};
export const closeOverlay = (id: string): null => {
  record("closeOverlay", [id]);
  return null;
};
// The rest of what the host interpreter imports; none of these roles calls them.
export const hc = async (args: string[]) => {
  record("hc", [args]);
  if (state.hcAnswer !== null) return state.hcAnswer(args);
  return { code: 0, stdout: "[]", stderr: "" };
};
export const pickFolder = async (): Promise<string | null> => state.pickedFolder;
export const nextCommand = (): Promise<string> => {
  const next = state.keyCommands.shift();
  return next === undefined ? new Promise<string>(() => {}) : Promise.resolve(next);
};
export const setAgentOrder = (addresses: string[]): null => {
  record("setAgentOrder", [addresses]);
  return null;
};

/** A folder watch that stays pending until it is cancelled, as Herdr's does while nothing changes. */
export const watchFolder = (path: string) => {
  record("watchFolder", [path]);
  if (state.watchFails) return Object.assign(Promise.reject<string[]>(new Error("cannot watch")), { cancel: () => {} });
  const watcher = { path, cancelled: false, wake: (_paths: string[]): void => {} };
  state.watchers.push(watcher);
  const watching = new Promise<string[]>((resolve) => {
    watcher.wake = resolve;
  });
  return Object.assign(watching, {
    cancel: () => {
      watcher.cancelled = true;
      watcher.wake([]);
    },
  });
};

/** A file in the watched folder changed: the pending watch answers. */
export function folderChanged(): void {
  state.watchers.at(-1)?.wake(["/changed"]);
}
