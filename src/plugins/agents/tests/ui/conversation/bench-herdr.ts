// A stand-in for the "herdr" module for the frame-time bench: one terminal, t1, that runs Claude Code in a folder, and
// calls that never answer or answer at once with nothing. The bench resolves "herdr" to this file.
import { CLAUDE_CODE_KEY } from "#adapters/chat-programs.ts";
import { HELPER_VERSION } from "#helper/version.ts";

/** The one terminal the chat shows. */
export const TERMINAL = "t1";

const terminal = {
  address: TERMINAL,
  turn: 3,
  status: "idle",
  program: { name: "Claude Code", key: CLAUDE_CODE_KEY, agent: true },
};

const answered = { code: 0, stdout: "", stderr: "" };

/** Every `hc` call the chat made, in order. */
export const hcCalls: string[][] = [];

/** What an `hc send` waits for before it answers, and what it then answers; undefined while it answers at once. */
const sends: { gate: Promise<void> | undefined; answer: typeof answered } = { gate: undefined, answer: answered };

/**
 * Makes every `hc send` from now on wait, as one to a busy terminal does.
 *
 * @param {typeof answered} [answer] - What the sends answer once let go; success by default.
 * @returns {() => void} Lets the sends that wait, and the ones after, answer.
 */
export function holdSends(answer: typeof answered = answered): () => void {
  let release: () => void = () => undefined;
  sends.gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  sends.answer = answer;
  return () => {
    sends.gate = undefined;
    release();
  };
}

/** What `hc read` answers for the terminal's screen. */
export const screen: { text: string } = { text: "" };

/** A stand-in for the terminal's program: the answer it gives an `hc` call, or undefined to leave the call to the stand-in's own answer. */
export const program: { answers: ((args: string[]) => typeof answered | undefined) | undefined } = {
  answers: undefined,
};

/** `hc get` says the terminal runs in a folder; `read` answers with the screen; a `send` answers once it is let go; anything else gets an empty answer. */
export const hc = async (args: string[]) => {
  hcCalls.push(args);
  const modelled = program.answers?.(args);
  if (modelled !== undefined) return modelled;
  if (args[0] === "read") return { ...answered, stdout: screen.text };
  if (args[0] === "send") {
    const { gate, answer } = sends;
    await gate;
    return gate === undefined ? answered : answer;
  }
  return args[0] === "get"
    ? {
        ...answered,
        stdout: JSON.stringify({
          turn: terminal.turn,
          foreground: { pid: 100, name: "claude", argv: ["claude"], cwd: "/work" },
        }),
      }
    : answered;
};

/** Every program the chat ran on this computer, in order, with its arguments. */
export const execs: { program: string; args: string[] }[] = [];

/** What the reader helper answers when it is asked for a picture's text, with `image <root> <transcript> <from> <to>`. */
export const helper: { image: ((args: string[]) => Promise<typeof answered>) | undefined } = { image: undefined };

/**
 * `wc` says every file is twelve bytes long, `uname` that this computer is a 64-bit Linux, and a picture's text is what
 * the test says the reader helper answers, so no helper is started; anything else gets an empty answer.
 */
export const exec = async (program: string, args: string[] = []) => {
  execs.push({ program, args });
  if (program === "wc") return { code: 0, stdout: "12 file", stderr: "" };
  if (program === "uname") return { ...answered, stdout: "Linux x86_64\n" };
  return args[0] === "image" && helper.image !== undefined ? helper.image(args) : answered;
};
/** How many times the chat read each of the app's lists since the last reset, for a test that bounds those reads. */
export const listReads = { agents: 0, panes: 0, terminals: 0 };

/** Starts the count of the reads of the app's lists again. */
export function resetListReads(): void {
  listReads.agents = 0;
  listReads.panes = 0;
  listReads.terminals = 0;
}

/** The entries of the app's agent list, which a test sets; none by default. */
export const listedAgents: unknown[] = [];
export const agents = () => {
  listReads.agents += 1;
  return [...listedAgents];
};
/** The panes the app lists, which a test sets when a terminal's status must come from a pane and not from the terminal list. */
export const listedPanes: unknown[] = [];
export const panes = () => {
  listReads.panes += 1;
  return listedPanes;
};
let rows = [terminal];

/**
 * Names the terminals the app lists, each the same agent in the same folder as `TERMINAL`.
 *
 * @param {readonly string[]} addresses - The terminals' addresses.
 * @param {string} [status] - What every one of them reports; idle by default.
 * @param {number} [turn] - The turn every one of them is on; a later one has the chat ask about its session again.
 */
export function listTerminals(addresses: readonly string[], status = terminal.status, turn = terminal.turn): void {
  rows = addresses.map((address) => ({ ...terminal, address, status, turn }));
}

export const terminals = () => {
  listReads.terminals += 1;
  return rows;
};

/**
 * The pane and the terminal the app says have the focus, which a test sets and puts back; neither by default. A terminal
 * with no pane is one of the layout or of a window. `reads` counts the times the focus was asked for, which a copy of the
 * chat does once each time it looks at it.
 */
export const focus: { pane: string | undefined; terminal: string | undefined; reads: number } = {
  pane: undefined,
  terminal: undefined,
  reads: 0,
};
export const focused = () => {
  focus.reads += 1;
  if (focus.pane === undefined && focus.terminal === undefined) return null;
  return { pane: focus.pane ?? null, terminal: focus.terminal ?? null };
};
/** The agent programs Herdr knows, which a test sets before it opens a chat; none by default. */
export const knownPrograms: { key: string }[] = [];
export const knownAgents = async () => [...knownPrograms];
/** The options the layout gives the chat, which a test sets; none by default. */
export const layout: { options: Record<string, unknown> } = { options: {} };
export const layoutOptions = () => layout.options;
/** What each copy of the chat that listens for its next command is waiting on. */
const commandWaits: ((command: string) => void)[] = [];
export const nextCommand = () => new Promise<string>((resolve) => commandWaits.push(resolve));

/**
 * Answers every copy that waits for its next command, as Herdr does for the copy it sends one to.
 *
 * @param {string} command - The command's name, such as `focus`.
 */
export function sendCommand(command: string): void {
  for (const answer of commandWaits.splice(0)) answer(command);
}

/**
 * Answers the copy that has waited longest for its next command, as Herdr sends a command to one copy.
 *
 * @param {string} command - The command's name, such as `focus`.
 */
export function sendToOldest(command: string): void {
  commandWaits.shift()?.(command);
}

/** Forgets the copies that wait for their next command, so a command sent later reaches none that already closed. */
export function forgetCommandWaits(): void {
  commandWaits.length = 0;
}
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
/** Every command the chat ran on the app, in order, with its arguments. */
export const runs: { name: string; args: unknown }[] = [];
/** The error the app answers every command with; undefined while it runs them. */
export const refusal: { error: Error | undefined } = { error: undefined };
export const run = (name: string, args?: unknown) => {
  runs.push({ name, args });
  if (refusal.error !== undefined) throw refusal.error;
  return null;
};
/** The values every copy of the chat reads and writes, by key, as Herdr shares them. */
export const sharedValues = new Map<string, unknown>();
/** Every write of a shared value since the last reset, in order. */
export const sharedWrites: { key: string; value: unknown }[] = [];
export const setShared = (key: string, value: unknown) => {
  sharedWrites.push({ key, value });
  sharedValues.set(key, value);
  return null;
};
export const shared = (key: string): unknown => sharedValues.get(key);

/** Forgets the shared values, the writes recorded, the terminal focused and the count of the reads of the focus. */
export function resetShared(): void {
  sharedValues.clear();
  sharedWrites.length = 0;
  focus.terminal = undefined;
  focus.reads = 0;
}
const DEFAULT_SETTINGS = { zoom: 1, font_family: "" };
const DEFAULT_THEME = { foreground: "#e6e6e6", background: "#101010", muted: "#8a8a8a", accent: "#4f8cff" };

/** The app's settings, which a test sets. */
export const appSettings = { ...DEFAULT_SETTINGS };
export const settings = () => ({ ...appSettings });
/** The theme's colors by name, which a test sets. */
export const themeColors: Record<string, string> = { ...DEFAULT_THEME };
export const theme = () => ({ ...themeColors });

/** Puts the app's agent list, its known agent programs, its settings, its theme and its window's place back as they were. */
export function resetAppFacts(): void {
  listedAgents.length = 0;
  knownPrograms.length = 0;
  Object.assign(appSettings, DEFAULT_SETTINGS);
  Object.assign(shownWindow, { visible: true, active: false });
  for (const name of Object.keys(themeColors)) delete themeColors[name];
  Object.assign(themeColors, DEFAULT_THEME);
}
/** Whether the app presents its window, and whether it is the one in front, which a test sets. */
export const shownWindow = { visible: true, active: false };
export const window = () => ({ platform: "linux", ...shownWindow });
/** The spaces the app lists with their tabs, which a test sets; none by default, so every pane counts as on screen. */
export const listedSpaces: { active: boolean; tabs: { id: string; active: boolean }[] }[] = [];
export const spaces = () => listedSpaces;
export const appHome = () => "/home/app";

/** Puts the reader helper's manifest in the app home, as the installer does, so the chat finds a helper to ask. */
export function installHelper(): void {
  const binaries = { "x86_64-unknown-linux-musl": { sha256: "0".repeat(64) } };
  files.set(
    `${appHome()}/helpers/reader-helper/${HELPER_VERSION}/manifest.json`,
    JSON.stringify({ version: HELPER_VERSION, binaries }),
  );
}
