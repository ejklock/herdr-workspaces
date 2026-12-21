// A stand-in for the "herdr" module that a test drives by hand: the panes, spaces, window and focus Herdr reports, the shared
// values copies write to each other, the commands the host sends the mod, and the machine's `exec`. `world` is the one state;
// each test starts from `resetWorld()`.
import type { Socket } from "./fake-chrome.ts";

export type StubPane = { pane: string; tab: string; mod: string };
export type StubSpace = { active: boolean; tabs: { id: string; active: boolean }[] };
export type StubExec = (
  command: string,
  args?: string[],
  options?: object,
) => Promise<{ code: number; stdout: string; stderr: string }>;

type Waiting = { resolve: (command: string) => void; reject: (error: Error) => void };

/** What Herdr reports and what the mod did to it. */
export type World = {
  appHome: string;
  checking: boolean;
  props: Record<string, unknown> | undefined;
  panes: StubPane[];
  spaces: StubSpace[];
  window: { visible: boolean; platform: string } | null;
  focused: { pane: string | null } | null;
  theme: Record<string, string>;
  shared: Map<string, unknown>;
  /** The text files the mod wrote through `writeTextFile`, by path. */
  files: Map<string, string>;
  /** What `writeTextFile` throws instead of writing, when a test sets it. */
  writeError: Error | undefined;
  /** How many times the mod called `writeTextFile`, whether it wrote or threw. */
  writeAttempts: number;
  /** Each `setShared` call, in order. */
  sharedWrites: { key: string; value: unknown }[];
  exec: StubExec;
  connect: (url: string) => Promise<Socket>;
  /** The commands the host has not yet handed to `nextCommand`. */
  hostCommands: string[];
  waiting: Waiting[];
  /** How many times `nextCommand` was asked. */
  commandReads: number;
};

const DEFAULT_THEME = { background: "#000000", foreground: "#ffffff", accent: "#4488ff", border: "#222222" };

const refuse = (): never => {
  throw new Error("the stand-in machine was not given a fake to run");
};

/** The state, replaced in place so every importer sees the same object. */
export const world: World = {
  appHome: "/nonexistent-app-home",
  checking: false,
  props: undefined,
  panes: [],
  spaces: [],
  window: null,
  focused: null,
  theme: DEFAULT_THEME,
  shared: new Map(),
  files: new Map(),
  writeError: undefined,
  writeAttempts: 0,
  sharedWrites: [],
  exec: refuse,
  connect: refuse,
  hostCommands: [],
  waiting: [],
  commandReads: 0,
};

/** Puts the world back to a visible window with one open browser pane `p1` in an active tab. */
export function resetWorld(appHome: string): void {
  world.appHome = appHome;
  world.checking = false;
  world.props = undefined;
  world.panes = [{ pane: "p1", tab: "t1", mod: "browser" }];
  world.spaces = [{ active: true, tabs: [{ id: "t1", active: true }] }];
  world.window = { visible: true, platform: "linux" };
  world.focused = null;
  world.theme = DEFAULT_THEME;
  world.shared = new Map();
  world.files = new Map();
  world.writeError = undefined;
  world.writeAttempts = 0;
  world.sharedWrites = [];
  world.exec = refuse;
  world.connect = refuse;
  world.hostCommands = [];
  world.waiting = [];
  world.commandReads = 0;
}

/** Sends the mod a host command, as Herdr does for the `focus` key. */
export function sendHostCommand(command: string): void {
  const waiting = world.waiting.shift();
  if (waiting === undefined) world.hostCommands.push(command);
  else waiting.resolve(command);
}

/** Ends the command stream, as the host does when the view is closed. */
export function endHostCommands(): void {
  for (const waiting of world.waiting.splice(0)) waiting.reject(new Error("the command stream closed"));
}

export const appHome = (): string => world.appHome;
export const checking = (): boolean => world.checking;
export const exec: StubExec = (command, args, options) => world.exec(command, args, options);
export const focused = (): World["focused"] => world.focused;
export const panes = (): StubPane[] => world.panes;
export const props = (): Record<string, unknown> | undefined => world.props;
export const spaces = (): StubSpace[] => world.spaces;
export const theme = (): Record<string, string> => world.theme;
export const window = (): World["window"] => world.window;
export const shared = (key: string): unknown => world.shared.get(key);

export const readTextFile = async (path: string): Promise<string | null> => world.files.get(path) ?? null;

export const writeTextFile = async (path: string, text: string, expected: string | null): Promise<null> => {
  world.writeAttempts += 1;
  if (world.writeError !== undefined) throw world.writeError;
  if ((world.files.get(path) ?? null) !== expected) throw new Error("the file changed since it was read");
  world.files.set(path, text);
  return null;
};

export const setShared = (key: string, value: unknown): null => {
  world.shared.set(key, value);
  world.sharedWrites.push({ key, value });
  return null;
};

export const nextCommand = (): Promise<string> => {
  world.commandReads += 1;
  const next = world.hostCommands.shift();
  if (next !== undefined) return Promise.resolve(next);
  return new Promise((resolve, reject) => world.waiting.push({ resolve, reject }));
};
