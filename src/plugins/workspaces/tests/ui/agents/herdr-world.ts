// A stand-in for the "herdr" module that holds a world a test sets up (the agents, the shared values, the files) and records
// what the role asked of it. The role test resolves "herdr" to this file.

type Call = { name: string; args: unknown[] };

export const world = {
  agents: [] as unknown[],
  terminals: [] as Record<string, unknown>[],
  panes: [] as unknown[],
  spaces: [] as unknown[],
  shared: {} as Record<string, unknown>,
  props: {} as Record<string, unknown>,
  files: {} as Record<string, string>,
  layoutOptions: {} as Record<string, unknown>,
  windowVisible: true,
  calls: [] as Call[],
  /** The folder watches that are open, each answered by `wake` or ended by `cancel`. */
  watchers: [] as { cancelled: boolean; wake: (paths: string[]) => void }[],
};

export function reset(): void {
  world.agents = [];
  world.terminals = [];
  world.panes = [];
  world.spaces = [];
  world.shared = {};
  world.props = {};
  world.files = {};
  world.layoutOptions = {};
  world.windowVisible = true;
  world.calls = [];
  world.watchers = [];
}

const record = (name: string, args: unknown[]): null => {
  world.calls.push({ name, args });
  return null;
};

export const agents = () => world.agents;
export const terminals = () => world.terminals;
export const panes = () => world.panes;
export const spaces = () => world.spaces;
export const focused = () => null;
export const theme = () => ({ foreground: "#ffffff", dim: "#777777" });
export const settings = () => ({ font_family: "" });
export const shared = (key: string) => world.shared[key];
export const setShared = (key: string, value: unknown) => record("setShared", [key, value]);
export const props = () => world.props;
export const window = () => ({ platform: "linux", visible: world.windowVisible });
export const layout = () => ({ id: "root", children: [{ id: "sidebar", size: { px: 268 } }] });
export const layoutOptions = () => world.layoutOptions;
export const run = (name: string, args?: Record<string, unknown>) => record("run", [name, args]);
export const openOverlay = (spec: unknown) => {
  record("openOverlay", [spec]);
  return "overlay";
};
export const closeOverlay = (id: string) => record("closeOverlay", [id]);
export const setAgentOrder = (addresses: string[]) => record("setAgentOrder", [addresses]);
export const appHome = () => "/home/app";
export const readTextFile = async (path: string) => {
  record("readTextFile", [path]);
  return world.files[path] ?? null;
};
export const writeTextFile = async () => null;
export const exec = async (command: string, args?: string[]) => {
  record("exec", [command, args]);
  return { code: 0, stdout: "", stderr: "" };
};
export const hc = async () => ({ code: 0, stdout: "", stderr: "" });
export const notify = () => "notice";
export const pickFolder = async () => null;
export const nextCommand = async () => "";
/** A folder watch that stays pending until a test wakes it, or it is cancelled. */
export const watchFolder = () => {
  const watcher = { cancelled: false, wake: (_paths: string[]): void => {} };
  world.watchers.push(watcher);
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
