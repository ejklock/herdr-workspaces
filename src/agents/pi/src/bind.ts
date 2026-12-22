// Which session file a terminal's Pi writes to. Pi rewrites its process title, so its foreground argv is only `pi`: the
// flags it was started with survive only in the argv of the process herdr-core started, and only when that process is
// the Pi in the foreground. Only `--session <path>` names the file; the flags are read with Pi's own grammar. Pure: it
// runs nothing.

/** The foreground process of a terminal as Herdr describes it; only its pid and its working folder are read. */
export type PiForeground = { pid?: number; cwd?: string | null } | null;

/** The process herdr-core started in the terminal: its pid (null when Herdr names none) and its whole argv. */
export type PiLaunch = { pid: number | null; argv: readonly string[] } | null;

/** What Herdr says of a terminal that a Pi binding reads. */
export type PiTerminal = { foreground: PiForeground; launch?: PiLaunch };

/** The session file Pi writes to and its id (the file's name); or why that cannot be told. */
export type PiBinding =
  | { kind: "bound"; sessionId: string; transcript: string }
  | { kind: "cant-tell"; reason: string };

/** A file of the bound session file's folder, by its absolute path, and when it was last written. */
export type PiListedFile = { path: string; modifiedMs: number };

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FOLDER_NAME = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/;
const CONTROL_CHARACTER = /\p{Cc}/u;
const PI_PROGRAM = /(^|\/)pi$/;

/** Pi's flags that take the next argument as their value whatever it is, even another flag (Pi 0.73 `parseArgs`). */
const TAKES_VALUE = [
  "--mode",
  "--provider",
  "--model",
  "--api-key",
  "--system-prompt",
  "--append-system-prompt",
  "--session",
  "--fork",
  "--session-dir",
  "--models",
  "--tools",
  "-t",
  "--thinking",
  "--export",
  "--extension",
  "-e",
  "--skill",
  "--prompt-template",
  "--theme",
];

/** Pi's flags that take no value; any other `--name` takes the next argument when it is a plain word. */
const TAKES_NOTHING = [
  "--help",
  "-h",
  "--version",
  "-v",
  "--continue",
  "-c",
  "--resume",
  "-r",
  "--no-session",
  "--no-tools",
  "-nt",
  "--no-builtin-tools",
  "-nbt",
  "--no-extensions",
  "-ne",
  "--no-skills",
  "-ns",
  "--no-prompt-templates",
  "-np",
  "--no-themes",
  "--no-context-files",
  "-nc",
  "--verbose",
  "--offline",
];

const cantTell = (reason: string): PiBinding => ({ kind: "cant-tell", reason });

const NOT_STARTED = cantTell(
  "Herdr did not start this Pi itself (it was typed into a shell), so the flags it was started with are not known",
);
const NO_SESSION_FLAG = cantTell(
  "Pi was not started with --session <file>, so which session it writes to cannot be told",
);
const NO_SESSION = cantTell("Pi was started with --no-session, so it writes no session file");

/** What Pi's flags say of its session file. */
type SessionFlags = { session: string | undefined; noSession: boolean; fork: boolean };

const isTextList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

/** Whether Pi takes the argument after a flag as the flag's value. */
type TakesNext = (next: string) => boolean;

const always: TakesNext = () => true;
const never: TakesNext = () => false;
const plainWord: TakesNext = (next) => !next.startsWith("-") && !next.startsWith("@");
const printedMessage: TakesNext = (next) => !next.startsWith("@") && (!next.startsWith("-") || next.startsWith("---"));

/** Pi's flags with how each takes a value; an unknown `--name` takes a plain word, an unknown `-x` nothing. */
const FLAG_RULES: ReadonlyMap<string, TakesNext> = new Map([
  ...TAKES_VALUE.map((flag) => [flag, always] as const),
  ...TAKES_NOTHING.map((flag) => [flag, never] as const),
  ["--print", printedMessage],
  ["-p", printedMessage],
  ["--list-models", plainWord],
]);

/**
 * How many arguments after a flag Pi takes as its value, as Pi's own parser does.
 *
 * @param {string} flag - The argument read.
 * @param {string | undefined} next - The argument after it, if any.
 * @returns {number} 1 when Pi takes the next argument as the flag's value, else 0.
 */
function valueCount(flag: string, next: string | undefined): number {
  if (next === undefined) return 0;
  const rule = FLAG_RULES.get(flag) ?? (flag.startsWith("--") && !flag.includes("=") ? plainWord : never);
  return rule(next) ? 1 : 0;
}

/**
 * Reads the session flags of Pi's arguments the way Pi does: the last `--session <value>` wins, `--` ends nothing, and a
 * flag that takes a value takes the next argument even when it is `--session`.
 *
 * @param {readonly string[]} args - Pi's arguments, its name left out.
 * @returns {SessionFlags} The session value, and whether `--no-session` or `--fork` was given.
 */
function sessionFlagsOf(args: readonly string[]): SessionFlags {
  const flags: SessionFlags = { session: undefined, noSession: false, fork: false };
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index] ?? "";
    const taken = valueCount(flag, args[index + 1]);
    if (flag === "--no-session") flags.noSession = true;
    if (taken === 1 && flag === "--session") flags.session = args[index + 1];
    if (taken === 1 && flag === "--fork") flags.fork = true;
    index += taken;
  }
  return flags;
}

/**
 * Where a session file sits for the reader helper, which follows only `<root>/<folder>/<uuid>.jsonl`.
 *
 * @param {string} path - An absolute path.
 * @returns {{ root: string; sessionId: string } | undefined} The root and the file's id; undefined for a path with a
 *   control character, an empty, `.` or `..` segment, or another layout.
 */
function layoutOf(path: string): { root: string; sessionId: string } | undefined {
  if (CONTROL_CHARACTER.test(path)) return undefined;
  const parts = path.split("/").slice(1);
  if (parts.length < 3 || parts.some((part) => part === "" || part === "." || part === "..")) return undefined;
  const folder = parts.at(-2) ?? "";
  const stem = (parts.at(-1) ?? "").replace(/\.jsonl$/, "");
  if (!FOLDER_NAME.test(folder) || !SESSION_ID.test(stem) || parts.at(-1) !== `${stem}.jsonl`) return undefined;
  return { root: `/${parts.slice(0, -2).join("/")}`, sessionId: stem };
}

/**
 * The argv herdr-core started the terminal's Pi with, when the foreground is that very Pi.
 *
 * @param {PiTerminal} terminal - What Herdr says of the terminal.
 * @returns {readonly string[] | undefined} The argv; undefined when Herdr started another program (a shell Pi was typed
 *   into), names no argv, or names a pid that is not the foreground's.
 */
function launchArgvOf({ foreground, launch }: PiTerminal): readonly string[] | undefined {
  if (launch === null || launch === undefined || !isTextList(launch.argv)) return undefined;
  if (!PI_PROGRAM.test(launch.argv[0] ?? "")) return undefined;
  const shown = foreground?.pid;
  if (typeof launch.pid === "number" && typeof shown === "number" && launch.pid !== shown) return undefined;
  return launch.argv;
}

/**
 * The absolute path of the session value, resolved the way Pi resolves it.
 *
 * @param {string} given - The value of `--session`.
 * @param {PiForeground} foreground - The foreground, whose folder a relative path is read from.
 * @returns {string | PiBinding} The path; or why it cannot be told (an id Pi looks up itself, an unknown folder).
 */
function pathOf(given: string, foreground: PiForeground): string | PiBinding {
  if (!given.includes("/") && !given.includes("\\") && !given.endsWith(".jsonl"))
    return cantTell(`Pi's session ${given} is an id Pi looks up itself, so which file it names cannot be told`);
  if (given.startsWith("/")) return given;
  const folder = foreground?.cwd;
  if (typeof folder !== "string" || !folder.startsWith("/"))
    return cantTell(`Pi's session file ${given} is relative and the folder Pi works in is not known`);
  return `${folder.replace(/\/+$/, "")}/${given}`;
}

/**
 * Binds a terminal's Pi to the session file its launch argv names.
 *
 * @param {PiTerminal} terminal - The terminal's foreground process and the process herdr-core started in it.
 * @returns {PiBinding} The file, when `--session` names one the reader helper can follow; otherwise why not.
 */
export function bindPiTerminal(terminal: PiTerminal): PiBinding {
  const argv = launchArgvOf(terminal);
  if (argv === undefined) return NOT_STARTED;
  const flags = sessionFlagsOf(argv.slice(1));
  if (flags.noSession) return NO_SESSION;
  if (flags.session === undefined || flags.fork) return NO_SESSION_FLAG;
  const path = pathOf(flags.session, terminal.foreground);
  if (typeof path !== "string") return path;
  const layout = layoutOf(path);
  if (layout === undefined)
    return cantTell(
      `Pi's session file ${flags.session} is not one the reader can follow: it follows <folder>/<uuid>.jsonl below a folder`,
    );
  return { kind: "bound", sessionId: layout.sessionId, transcript: path };
}

const folderOf = (path: string): string => path.slice(0, path.lastIndexOf("/"));

/**
 * Whether a Pi bound by its launch file still writes to it. Pi's `/new`, `/resume`, `/fork`, `/clone` and `/import`
 * move it to another file without changing its argv or saying so, so a session file newer than the bound one in the
 * same folder means the bound file can no longer be trusted; a parallel Pi in that folder raises the same doubt.
 *
 * @param {PiBinding} binding - The binding told from the launch argv.
 * @param {readonly PiListedFile[]} listing - The files of the bound file's folder, by absolute path; a file of another
 *   folder is left out.
 * @param {number} boundAtMs - When the binding was made: what newer means while the bound file is not written yet.
 * @returns {PiBinding} The binding as it was; a can't-tell when a newer `.jsonl` file is in the bound file's folder.
 */
export function stillOnLaunchFile(binding: PiBinding, listing: readonly PiListedFile[], boundAtMs: number): PiBinding {
  if (binding.kind !== "bound") return binding;
  const folder = folderOf(binding.transcript);
  const own = listing.find((file) => file.path === binding.transcript);
  const since = own === undefined ? boundAtMs : own.modifiedMs;
  const newer = listing.find(
    (file) =>
      file.path !== binding.transcript &&
      file.path.endsWith(".jsonl") &&
      folderOf(file.path) === folder &&
      file.modifiedMs > since,
  );
  if (newer === undefined) return binding;
  return cantTell(
    `Pi moved to another conversation: ${newer.path} is newer than the file it was started with, ${binding.transcript}`,
  );
}

/**
 * @param {string} transcript - A Pi session file's absolute path.
 * @returns {string | undefined} The folder the reader helper follows the file below; undefined for a file it refuses.
 */
export function piSessionRootOf(transcript: string): string | undefined {
  return transcript.startsWith("/") ? layoutOf(transcript)?.root : undefined;
}
