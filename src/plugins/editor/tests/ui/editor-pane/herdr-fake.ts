// A stand-in for the "herdr" module that the editor pane's tests drive: the props, the shared values, the focus, the panes and
// the spaces are plain fields a test sets, files live in a map and a write over a file that is no longer what the writer expected
// is refused, `exec` answers from the test's table, and `nextCommand` waits until the test sends one. Every call that changes
// something is recorded.
type ExecReply = { code: number; stdout: string; stderr: string };
type ExecCall = { command: string; args: string[]; options: unknown };

/** What the fake Herdr holds; a test sets the fields it needs and `resetWorld` puts every one back. */
export const world = {
  props: undefined as unknown,
  shared: {} as Record<string, unknown>,
  focused: null as { space: string; tab: string; pane: string | null } | null,
  panes: [] as { pane: string; mod?: string; tab: string }[],
  spaces: [] as { id: string; machine: string | null; tabs: { id: string }[] }[],
  theme: {
    foreground: "#eeeeee",
    background: "#101010",
    dim: "#777777",
    raised: "#252525",
    hover: "#303030",
    surface: "#181818",
    border: "#2a2a2a",
    blocked: "#ffaa00",
    ansi1: "#ff3333",
    ansi2: "#33ff33",
    ansi5: "#cc00cc",
  } as Record<string, string>,
  settings: {} as Record<string, unknown>,
  /** The text of each file by path; a path not listed reads as absent. */
  files: new Map<string, string>(),
  /** Answers one `exec`; the default answers `realpath` and the size probe and succeeds for the rest. */
  exec: undefined as ((call: ExecCall) => Promise<ExecReply> | ExecReply) | undefined,
  /** Rejects every write when set. */
  writeFails: undefined as Error | undefined,
  /** Holds every write until it settles, when set. */
  writeHeld: undefined as Promise<void> | undefined,
  /** Holds every file read until it settles, when set. */
  readHeld: undefined as Promise<void> | undefined,
  /** Throws from the named `run` command when set. */
  failRun: undefined as { name: string; error: Error } | undefined,
  /** The machines `hc machine ls --json` lists. */
  machines: '{"machines":[]}',
};

export const execCalls: ExecCall[] = [];
export const readCalls: { path: string; options: unknown }[] = [];
export const writes: { path: string; text: string; expected: string | null }[] = [];
export const setShares: { key: string; value: unknown }[] = [];
export const runs: { name: string; args: Record<string, unknown> | undefined }[] = [];
export const overlays: unknown[] = [];
export const closedOverlays: string[] = [];

const waiting: ((command: string) => void)[] = [];
const sent: string[] = [];

/** Puts the fake Herdr back as it was before any test. */
export function resetWorld(): void {
  world.props = undefined;
  world.shared = {};
  world.focused = null;
  world.panes = [];
  world.spaces = [];
  world.settings = {};
  world.files = new Map();
  world.exec = undefined;
  world.writeFails = undefined;
  world.writeHeld = undefined;
  world.readHeld = undefined;
  world.failRun = undefined;
  world.machines = '{"machines":[]}';
  for (const list of [
    execCalls,
    readCalls,
    writes,
    setShares,
    runs,
    overlays,
    closedOverlays,
    waiting,
    sent,
  ] as unknown[][])
    list.length = 0;
}

/**
 * Sends a command as Herdr does to the pane the keyboard is in; the pane's wait for it ends.
 *
 * @param {string} command - The command's name: `save`, `overwrite`, `reload` or `fresh`.
 * @returns {void}
 */
export function sendCommand(command: string): void {
  const resolve = waiting.shift();
  if (resolve) resolve(command);
  else sent.push(command);
}

/** How many waits for a command are open: one for each pane that listens. */
export const listeners = (): number => waiting.length;

export const appHome = (): string => "/app";
export const props = (): unknown => world.props;
export const focused = () => world.focused;
export const panes = () => world.panes;
export const spaces = () => world.spaces;
export const terminals = (): unknown[] => [];
export const theme = () => world.theme;
export const settings = () => world.settings;
export const window = () => ({ platform: "linux" });
export const layout = (): unknown => undefined;
export const shared = (key: string): unknown => world.shared[key];
export const setShared = (key: string, value: unknown): null => {
  setShares.push({ key, value });
  world.shared[key] = value;
  return null;
};
export const run = (name: string, args?: Record<string, unknown>): null => {
  if (world.failRun?.name === name) throw world.failRun.error;
  runs.push({ name, args });
  return null;
};
export const exec = async (command: string, args: string[] = [], options?: object): Promise<ExecReply> => {
  const call = { command, args, options };
  execCalls.push(call);
  if (world.exec) return world.exec(call);
  if (command === "realpath") return { code: 0, stdout: `${args[0]}\n`, stderr: "" };
  if (command === "sh" && args[1]?.startsWith("wc -c")) return { code: 0, stdout: "20\n", stderr: "" };
  return { code: 0, stdout: "", stderr: "" };
};
export const hc = async (): Promise<ExecReply> => ({ code: 0, stdout: world.machines, stderr: "" });
export const readTextFile = async (path: string, options?: object): Promise<string | null> => {
  readCalls.push({ path, options });
  await world.readHeld;
  return world.files.get(path) ?? null;
};
export const writeTextFile = async (path: string, text: string, expected: string | null): Promise<null> => {
  await world.writeHeld;
  if (world.writeFails) throw world.writeFails;
  if ((world.files.get(path) ?? null) !== expected) throw new Error(`${path} is no longer what was expected`);
  writes.push({ path, text, expected });
  world.files.set(path, text);
  return null;
};
export const openOverlay = (spec: unknown): string => {
  overlays.push(spec);
  return "overlay";
};
export const closeOverlay = (id: string): null => {
  closedOverlays.push(id);
  return null;
};
export const watchFolder = () => {
  throw new Error("the editor pane watches no folder");
};
export const nextCommand = (): Promise<string> => {
  const next = sent.shift();
  if (next !== undefined) return Promise.resolve(next);
  return new Promise((resolve) => {
    waiting.push(resolve);
  });
};
