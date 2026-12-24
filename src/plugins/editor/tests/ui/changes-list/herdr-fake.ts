// A stand-in for the "herdr" module that the Changes list's tests drive: the shared values, the focus, the panes, the spaces and the
// props are plain fields a test sets, `exec` answers from the test's function, and each folder watch waits until the test wakes
// it. Every call that changes something is recorded in `runs`, `setShares`, `overlays` and `watches`.
type ExecReply = { code: number; stdout: string; stderr: string };
type ExecCall = { command: string; args: string[]; options: unknown };
type Watch = {
  path: string;
  cancelled: boolean;
  wake: (changed: string[]) => void;
  fail: (error: Error) => void;
};
type Space = { id: string; folder: string | null; machine: string | null; active: boolean; tabs: { id: string }[] };

/** What the fake Herdr holds; a test sets the fields it needs and `resetWorld` puts every one back. */
export const world = {
  shared: {} as Record<string, unknown>,
  props: undefined as unknown,
  focused: null as {
    space: string;
    tab: string;
    pane: string | null;
    terminal: string | null;
    cwd: string | null;
  } | null,
  panes: [] as { pane: string; mod?: string; tab: string; cwd: string | null }[],
  spaces: [] as Space[],
  terminals: [] as { address: string; cwd: string | null }[],
  theme: {
    foreground: "#eeeeee",
    background: "#101010",
    dim: "#777777",
    muted: "#999999",
    raised: "#252525",
    hover: "#303030",
    selected: "#353535",
    surface: "#181818",
    border: "#2a2a2a",
    accent: "#4488ff",
    solid: "#2266dd",
    solid_foreground: "#ffffff",
    ansi1: "#ff3333",
    ansi2: "#33ff33",
    blocked: "#ffaa00",
  } as Record<string, string>,
  settings: {} as Record<string, unknown>,
  window: { platform: "linux", visible: true },
  /** The shown layout; none counts every view as on screen. */
  layout: undefined as unknown,
  /** Answers one `exec`; the default answers every command with an empty success. */
  exec: (_call: ExecCall): Promise<ExecReply> | ExecReply => ({ code: 0, stdout: "", stderr: "" }),
  /** Throws from `run` when set. */
  failRun: undefined as Error | undefined,
};

export const execCalls: ExecCall[] = [];
export const runs: { name: string; args: Record<string, unknown> | undefined }[] = [];
export const setShares: { key: string; value: unknown }[] = [];
export const overlays: { spec: Record<string, unknown> }[] = [];
export const watches: Watch[] = [];

/** Puts the fake Herdr back as it was before any test. */
export function resetWorld(): void {
  world.shared = {};
  world.props = undefined;
  world.focused = null;
  world.panes = [];
  world.spaces = [];
  world.terminals = [];
  world.settings = {};
  world.window = { platform: "linux", visible: true };
  world.layout = undefined;
  world.exec = () => ({ code: 0, stdout: "", stderr: "" });
  world.failRun = undefined;
  for (const list of [execCalls, runs, setShares, overlays, watches] as unknown[][]) list.length = 0;
}

export const appHome = (): string => "/app";
export const props = (): unknown => world.props;
export const focused = () => world.focused;
export const panes = () => world.panes;
export const spaces = () => world.spaces;
export const terminals = () => world.terminals;
export const theme = () => world.theme;
export const settings = () => world.settings;
export const window = () => world.window;
export const layout = () => world.layout;
export const shared = (key: string): unknown => world.shared[key];
export const setShared = (key: string, value: unknown): null => {
  setShares.push({ key, value });
  world.shared[key] = value;
  return null;
};
export const run = (name: string, args?: Record<string, unknown>): null => {
  if (world.failRun) throw world.failRun;
  runs.push({ name, args });
  return null;
};
export const exec = async (command: string, args: string[] = [], options?: object): Promise<ExecReply> => {
  const call = { command, args, options };
  execCalls.push(call);
  return world.exec(call);
};
export const hc = async (): Promise<ExecReply> => ({ code: 0, stdout: "", stderr: "" });
export const readTextFile = async (): Promise<string | null> => null;
export const writeTextFile = async (): Promise<null> => null;
export const openOverlay = (spec: Record<string, unknown>): string => {
  overlays.push({ spec });
  return `overlay-${overlays.length}`;
};
export const closeOverlay = (): null => null;
export const nextCommand = (): Promise<string> => new Promise(() => {});

/** A pending watch of a folder: it resolves when the test calls `wake`, rejects when it calls `fail`, or resolves with nothing when it is cancelled. */
export const watchFolder = (path: string) => {
  let wake: (changed: string[]) => void = () => {};
  let fail: (error: Error) => void = () => {};
  const promise = new Promise<string[]>((resolve, reject) => {
    wake = resolve;
    fail = reject;
  });
  const watch: Watch = { path, cancelled: false, wake, fail };
  watches.push(watch);
  return Object.assign(promise, {
    cancel: () => {
      watch.cancelled = true;
      wake([]);
    },
  });
};
