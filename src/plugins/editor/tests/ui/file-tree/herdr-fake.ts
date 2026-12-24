// A stand-in for the "herdr" module that the file tree's tests drive: the focus, the panes, the spaces, the settings and the
// editor's claims are plain fields a test sets, `exec` answers from the test's table, and each folder watch waits until the
// test wakes it. Every call that changes something is recorded in `runs` and `watches`.
type ExecReply = { code: number; stdout: string; stderr: string };
type ExecCall = { command: string; args: string[]; options: unknown };
type Watch = { path: string; cancelled: boolean; wake: (changed: string[]) => void };

/** What the fake Herdr holds; a test sets the fields it needs and `resetWorld` puts every one back. */
export const world = {
  focused: null as {
    space: string;
    tab: string;
    pane: string | null;
    terminal: string | null;
    cwd: string | null;
  } | null,
  panes: [] as { pane: string; mod?: string; tab: string; cwd: string | null }[],
  spaces: [] as {
    id?: string;
    active: boolean;
    folder: string | null;
    machine: string | null;
    tabs?: { id: string }[];
  }[],
  terminals: [] as { address: string; cwd: string | null }[],
  /** The [chat pane, terminal] pairs the chat toggle shares. */
  chatPanes: undefined as [string, string][] | undefined,
  /** What the editor recorded about which of its panes shows which file, whatever key it is read under. */
  claims: undefined as Record<string, { token: string; path: string }> | undefined,
  theme: {
    foreground: "#eeeeee",
    background: "#101010",
    dim: "#777777",
    hover: "#303030",
    border: "#2a2a2a",
    ansi1: "#ff3333",
    ansi2: "#33ff33",
    blocked: "#ffaa00",
  } as Record<string, string>,
  settings: { dark: true } as Record<string, unknown>,
  window: { platform: "linux", visible: true },
  /** The shown layout; none counts every view as on screen. */
  layout: undefined as unknown,
  /** Answers one `exec`; the default answers every command with an empty success. */
  exec: (_call: ExecCall): Promise<ExecReply> | ExecReply => ({ code: 0, stdout: "", stderr: "" }),
  /** Throws from `run` when set. */
  failRun: undefined as Error | undefined,
  /** Throws from `watchFolder` when set. */
  failWatch: undefined as Error | undefined,
};

export const execCalls: ExecCall[] = [];
export const runs: { name: string; args: Record<string, unknown> | undefined }[] = [];
export const watches: Watch[] = [];

/** Puts the fake Herdr back as it was before any test. */
export function resetWorld(): void {
  world.focused = null;
  world.panes = [];
  world.spaces = [];
  world.terminals = [];
  world.chatPanes = undefined;
  world.claims = undefined;
  world.settings = { dark: true };
  world.window = { platform: "linux", visible: true };
  world.layout = undefined;
  world.exec = () => ({ code: 0, stdout: "", stderr: "" });
  world.failRun = undefined;
  world.failWatch = undefined;
  for (const list of [execCalls, runs, watches] as unknown[][]) list.length = 0;
}

export const appHome = (): string => "/app";
export const props = (): unknown => undefined;
export const focused = () => world.focused;
export const panes = () => world.panes;
export const spaces = () => world.spaces;
export const terminals = () => world.terminals;
export const theme = () => world.theme;
export const settings = () => world.settings;
export const window = () => world.window;
export const layout = () => world.layout;
export const shared = (key: string): unknown => (key === "chat.panes" ? world.chatPanes : world.claims);
export const setShared = (): null => null;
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
export const openOverlay = (): string => "overlay";
export const closeOverlay = (): null => null;
export const nextCommand = (): Promise<string> => new Promise(() => {});

/** A pending watch of a folder: it resolves when the test calls `wake`, or with nothing when it is cancelled. */
export const watchFolder = (path: string) => {
  if (world.failWatch) throw world.failWatch;
  let wake: (changed: string[]) => void = () => {};
  const promise = new Promise<string[]>((resolve) => {
    wake = resolve;
  });
  const watch: Watch = { path, cancelled: false, wake };
  watches.push(watch);
  return Object.assign(promise, {
    cancel: () => {
      watch.cancelled = true;
      wake([]);
    },
  });
};
