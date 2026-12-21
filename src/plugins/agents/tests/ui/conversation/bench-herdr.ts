// A stand-in for the "herdr" module for the frame-time bench: one terminal, t1, that runs Claude Code in a folder, and
// calls that never answer or answer at once with nothing. The bench resolves "herdr" to this file.
import { CLAUDE_CODE_KEY } from "#adapters/chat-programs.ts";

/** The one terminal the chat shows. */
export const TERMINAL = "t1";

const terminal = {
  address: TERMINAL,
  turn: 3,
  status: "idle",
  program: { name: "Claude Code", key: CLAUDE_CODE_KEY, agent: true },
};

const answered = { code: 0, stdout: "", stderr: "" };

/** `hc get` says the terminal runs in a folder; anything else gets an empty answer. */
export const hc = async (args: string[]) =>
  args[0] === "get"
    ? {
        ...answered,
        stdout: JSON.stringify({
          turn: terminal.turn,
          foreground: { pid: 100, name: "claude", argv: ["claude"], cwd: "/work" },
        }),
      }
    : answered;

export const exec = async () => answered;
export const agents = () => [];
export const panes = () => [];
export const terminals = () => [terminal];
export const focused = () => null;
export const knownAgents = async () => [];
export const layoutOptions = () => ({});
export const nextCommand = () => new Promise<string>(() => {});
/** What the host was given to show the person. */
export const notices: unknown[] = [];
export const notify = (notice: unknown) => {
  notices.push(notice);
  return "notice";
};
export const pickFiles = async () => null;
/** What `props()` answers: the terminal the chat pane was opened for, until a test says otherwise. */
export const world: { props: Record<string, unknown> } = { props: { terminal: TERMINAL } };
export const props = () => world.props;
/** The text files the host holds, by path; a write over a file that is not the text the writer read is refused, as Herdr's is. */
export const files = new Map<string, string>();
export const readTextFile = async (path: string) => files.get(path) ?? null;
export const writeTextFile = async (path: string, text: string, expected: string | null) => {
  if ((files.get(path) ?? null) !== expected) throw new Error("the file changed since it was read");
  files.set(path, text);
  return null;
};
export const run = () => null;
export const setShared = () => null;
export const shared = () => undefined;
export const settings = () => ({ zoom: 1, font_family: "" });
export const theme = () => ({ foreground: "#e6e6e6", background: "#101010", muted: "#8a8a8a", accent: "#4f8cff" });
export const window = () => ({ platform: "linux", visible: true });
export const appHome = () => "/home/app";
