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
export const window = () => ({ platform: state.platform });
export const updates = () => ({ app: { ready: state.updateReady } });
export const agents = () => state.agents;
export const terminals = () => state.terminals;
export const panes = () => state.panes;
export const spaces = () => state.spaces;
export const run = (name: string, args?: Record<string, unknown>): null => {
  record("run", [name, args]);
  return null;
};
export const exec = async (command: string, args?: string[]) => {
  record("exec", [command, args]);
  return { code: state.exitCode, stdout: "", stderr: "" };
};
export const notify = (notice: object): string => {
  record("notify", [notice]);
  return "n1";
};
export const readTextFile = async (path: string): Promise<string | null> => {
  record("readTextFile", [path]);
  return state.files[path] ?? null;
};
export const writeTextFile = async (path: string, text: string, expected: string | null): Promise<null> => {
  record("writeTextFile", [path, text, expected]);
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
  return { code: 0, stdout: "[]", stderr: "" };
};
export const pickFolder = async (): Promise<string | null> => null;
export const nextCommand = async (): Promise<string> => "";
export const setAgentOrder = (addresses: string[]): null => {
  record("setAgentOrder", [addresses]);
  return null;
};

/** A folder watch that stays pending until it is cancelled, as Herdr's does while nothing changes. */
export const watchFolder = (path: string) => {
  record("watchFolder", [path]);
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
