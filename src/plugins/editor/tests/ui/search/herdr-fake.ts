// A stand-in for the "herdr" module that the search tests drive: the spaces, the focus, the panes and the shared values are plain
// fields a test sets, `exec` and `hc` answer from the test's functions, and every call that changes something is recorded.
type ExecReply = { code: number; stdout: string; stderr: string };
type ExecCall = { command: string; args: string[]; options: unknown };
type Space = { id: string; folder: string; machine: string | null; active: boolean; tabs: { id: string }[] };

/** What the fake Herdr holds; a test sets the fields it needs and `resetWorld` puts every one back. */
export const world = {
  shared: {} as Record<string, unknown>,
  focused: null as { space: string; tab: string; pane: string | null } | null,
  panes: [] as { pane: string; mod?: string; tab: string }[],
  spaces: [] as Space[],
  theme: {
    foreground: "#eeeeee",
    background: "#101010",
    dim: "#777777",
    muted: "#999999",
    raised: "#252525",
    selected: "#353535",
    selection: "#445566",
    solid: "#4488ff",
    solid_foreground: "#ffffff",
    surface: "#181818",
    border: "#2a2a2a",
    accent: "#4499ff",
    hover: "#303030",
  } as Record<string, string>,
  /** Answers one `exec`. */
  exec: (_call: ExecCall): Promise<ExecReply> | ExecReply => ({ code: 0, stdout: "", stderr: "" }),
  /** Answers one `hc`: the machines of `hc machine ls --json`. */
  hc: (_args: string[]): Promise<ExecReply> | ExecReply => ({ code: 0, stdout: '{"machines":[]}', stderr: "" }),
  /** The text of each file by path; a path not listed reads as absent. */
  files: new Map<string, string | null>(),
  /** Throws from `run` when set. */
  failRun: undefined as Error | undefined,
};

export const execCalls: ExecCall[] = [];
export const runs: { name: string; args: Record<string, unknown> | undefined }[] = [];
export const setShares: { key: string; value: unknown }[] = [];
export const writes: { path: string; text: string; expected: string | null }[] = [];

/** Puts the fake Herdr back as it was before any test. */
export function resetWorld(): void {
  world.shared = {};
  world.focused = null;
  world.panes = [];
  world.spaces = [];
  world.exec = () => ({ code: 0, stdout: "", stderr: "" });
  world.hc = () => ({ code: 0, stdout: '{"machines":[]}', stderr: "" });
  world.files = new Map();
  world.failRun = undefined;
  for (const list of [execCalls, runs, setShares, writes] as unknown[][]) list.length = 0;
}

export const appHome = (): string => "/app";
export const props = (): unknown => undefined;
export const focused = () => world.focused;
export const panes = () => world.panes;
export const spaces = () => world.spaces;
export const terminals = (): unknown[] => [];
export const theme = () => world.theme;
export const settings = () => ({});
export const window = () => ({ platform: "linux" });
export const layout = (): unknown => undefined;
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
export const hc = async (args: string[] = []): Promise<ExecReply> => world.hc(args);
export const readTextFile = async (path: string): Promise<string | null> => world.files.get(path) ?? null;
export const writeTextFile = async (path: string, text: string, expected: string | null): Promise<null> => {
  writes.push({ path, text, expected });
  world.files.set(path, text);
  return null;
};
export const openOverlay = (): string => "overlay";
export const closeOverlay = (): null => null;
export const nextCommand = (): Promise<string> => new Promise(() => {});
export const watchFolder = () => Object.assign(new Promise(() => {}), { cancel: () => {} });
