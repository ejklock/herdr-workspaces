// A stand-in for the "herdr" module: each function records what it was asked and answers like Herdr does.
export const calls: { verb: string; args: unknown[] }[] = [];

const record = (verb: string, args: unknown[]): void => {
  calls.push({ verb, args });
};

export const appHome = (): string => {
  record("appHome", []);
  return "/app";
};
export const props = (): { role: string } => {
  record("props", []);
  return { role: "menu" };
};
export const focused = (): { space: string; tab: string; pane: string } => {
  record("focused", []);
  return { space: "s1", tab: "t1", pane: "p1" };
};
export const panes = (): { pane: string }[] => {
  record("panes", []);
  return [{ pane: "p1" }];
};
export const spaces = (): { id: string }[] => {
  record("spaces", []);
  return [{ id: "s1" }];
};
export const terminals = (): { address: string }[] => {
  record("terminals", []);
  return [{ address: "7" }];
};
export const theme = (): Record<string, string> => {
  record("theme", []);
  return { foreground: "#ffffff" };
};
export const settings = (): Record<string, unknown> => {
  record("settings", []);
  return { dark: true };
};
export const window = (): { platform: string } => {
  record("window", []);
  return { platform: "linux" };
};
export const layout = (): unknown => {
  record("layout", []);
  return { id: "root" };
};
export const shared = (key: string): unknown => {
  record("shared", [key]);
  return key === "absent" ? undefined : { key };
};
export const setShared = (key: string, value: unknown): null => {
  record("setShared", [key, value]);
  return null;
};
export const run = (name: string, args?: Record<string, unknown>): null => {
  record("run", [name, args]);
  return null;
};
export const exec = async (command: string, args?: string[], options?: object) => {
  record("exec", [command, args, options]);
  if (command === "/bin/unstartable") throw new Error("not installed");
  return { code: 0, stdout: "out", stderr: "" };
};
export const hc = async (args: string[]) => {
  record("hc", [args]);
  return { code: 0, stdout: "[]", stderr: "" };
};
export const readTextFile = async (path: string, options?: object): Promise<string | null> => {
  record("readTextFile", [path, options]);
  return path === "/absent" ? null : "text";
};
export const writeTextFile = async (path: string, text: string, expected: string | null): Promise<null> => {
  record("writeTextFile", [path, text, expected]);
  if (expected === "stale") throw new Error("stale snapshot");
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
export const watchFolder = (path: string): Promise<string[]> => {
  record("watchFolder", [path]);
  return Promise.resolve(["/changed"]);
};
export const nextCommand = async (): Promise<string> => {
  record("nextCommand", []);
  return "find";
};
