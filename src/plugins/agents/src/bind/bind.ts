// Binds a Herdr terminal running Claude Code to its session and transcript, asking the reader helper on the terminal's
// own machine, which answers only when the process's own session file and its start time agree.
import { isClaudeCode, type Foreground } from "@herdr-ade/agent-claude-code";
import type { HelperRun, HelperRunner, HelperRunners, HelperTarget, MachineSystem } from "@herdr-ade/agent-port";
import { isWindowsAbsolutePath } from "#helper/runner.ts";

/**
 * The process herdr-core started in a terminal: its pid (null when Herdr names none) and its whole argv. It differs from
 * the foreground when the program was typed into a shell herdr-core started, and its argv keeps the flags of a program
 * that rewrites its own process title.
 */
export type Launch = { pid: number | null; argv: string[] };

/**
 * A Herdr terminal to bind: where its helper runs, what runs in its foreground, how many turns it has finished and,
 * when Herdr names it, the process herdr-core started in it.
 */
export type BindableTerminal = HelperTarget & { foreground: Foreground; turn: number; launch?: Launch };

/**
 * What the terminal's agent is in: its session and the file its conversation is written to; or why that is not known.
 * A can't-tell that carries a `sessionId` knows the session but not yet a transcript: the agent has not written it.
 * A bound session's `askedAt` is the time, by its binder's clock, the reading it comes from was asked for, which an
 * answer given again from memory keeps; absent for a harness whose adapter does not say. Claude Code's says it.
 */
export type Binding =
  | { kind: "bound"; agent: "claude-code"; sessionId: string; transcript: string; askedAt?: number }
  | OtherHarnessBinding
  | { kind: "cant-tell"; reason: string; sessionId?: string };

/** The session of a harness other than Claude Code, which its own adapter binds; Claude Code's member stays its own. */
export type OtherHarnessBinding = {
  kind: "bound";
  agent: "pi";
  sessionId: string;
  transcript: string;
  askedAt?: number;
};

/** How long one ask may take once the helper is installed on a slow or distant machine. */
const ASK_TIMEOUT_MS = 5000;

/** Linux's largest process id is 4194303 (2^22 - 1), and macOS's is smaller. */
const PID_LIMIT = 4_194_304;

/** A Windows process id is a 32-bit number. */
const WINDOWS_PID_MAX = 4_294_967_295;

const CANT_TELL_ANSWER = "can't tell";
const NO_TRANSCRIPT_YET_PREFIX = "no transcript yet ";
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONTROL_CHARACTER = /\p{Cc}/u;

const cantTell = (reason: string): Binding => ({ kind: "cant-tell", reason });

const isWholePid = (pid: number): boolean => Number.isInteger(pid) && pid >= 1 && pid <= WINDOWS_PID_MAX;

/** How long a temporary failure is answered again from memory before the helper is asked once more. */
const RETRY_AFTER_MS = 10_000;

/**
 * How long a session is answered again from memory on the same pid and turn. Claude Code can move to another session
 * in the same process without a turn ending (`/resume`, a fork, `/clear` while a background command keeps the agent
 * working), so a kept session is asked about again after this long.
 */
const SESSION_KEPT_MS = 20_000;

/**
 * How long the helper's own "can't tell" is answered again from memory on the same pid and turn. Claude Code writes its
 * session file only after the first message, so a terminal that could not be told apart at the start can be told later
 * in the same turn; this is shorter than the chat's 10 s ask while it shows "can't tell", so each of those asks reaches
 * the helper.
 */
const CANT_TELL_KEPT_MS = 5_000;

/**
 * An answer, and how long it is answered again from memory: 20 seconds for a session, 5 seconds for the helper's own
 * "can't tell", not at all for a session with no transcript yet.
 */
type Answer = { binding: Binding; keptForMs: number };

/**
 * The terminal's remembered answer and what it was asked for. `retryAt` is undefined while the ask runs, then the
 * time from which the ask is made again.
 */
type Remembered = { pid: number; turn: number; binding: Promise<Binding>; retryAt: number | undefined };

const temporary = (reason: string): Answer => ({ binding: cantTell(reason), keptForMs: RETRY_AFTER_MS });

/**
 * The first line of a helper's complaint.
 *
 * @param {string} stderr - What the helper wrote to its standard error.
 * @returns {string} The complaint after a colon and a space, or the empty string when there is none.
 */
const complaintOf = (stderr: string): string => {
  const first = stderr.trim().split("\n")[0] ?? "";
  return first === "" ? "" : `: ${first}`;
};

/**
 * Whether a path is absolute, holds no control character and names the session's own `<id>.jsonl`, written the way the
 * machine's system writes paths: from a slash, with slashes, on a Unix machine or one whose system is not known; from a
 * drive, with backslashes, on a Windows machine.
 */
const isTranscriptOf = (sessionId: string, path: string, system: MachineSystem | undefined): boolean => {
  if (CONTROL_CHARACTER.test(path)) return false;
  if (system === "windows") return isWindowsAbsolutePath(path) && path.endsWith(`\\${sessionId}.jsonl`);
  return path.startsWith("/") && path.endsWith(`/${sessionId}.jsonl`);
};

/**
 * The binding a helper's `bind` answer states.
 *
 * @param {string} stdout - The two lines the helper printed: the session id, then the transcript's path.
 * @param {MachineSystem | undefined} system - The system of the machine the helper ran on, when it is known.
 * @returns {Answer} Bound when the answer is exactly those two lines and they agree, kept 20 s; can't tell, kept 5 s,
 *   when the helper says so; can't tell with the session id, asked again at the next ask, when the helper says that
 *   session has no transcript yet; any other answer is a temporary can't tell that says why.
 */
function answerOf(stdout: string, system: MachineSystem | undefined): Answer {
  const lines = (stdout.endsWith("\n") ? stdout.slice(0, -1) : stdout).split("\n");
  if (lines.length === 1 && lines[0] === CANT_TELL_ANSWER) {
    return {
      binding: cantTell("the helper could not tell which session the terminal is in"),
      keptForMs: CANT_TELL_KEPT_MS,
    };
  }
  const [first] = lines;
  if (lines.length === 1 && first?.startsWith(NO_TRANSCRIPT_YET_PREFIX) === true)
    return noTranscriptYetOf(first.slice(NO_TRANSCRIPT_YET_PREFIX.length));
  return boundOf(lines, system);
}

/**
 * The binding a helper's two-line answer states.
 *
 * @param {string[]} lines - The answer's lines: the session id, then the transcript's path.
 * @param {MachineSystem | undefined} system - The system of the machine the helper ran on, when it is known.
 * @returns {Answer} Bound, kept 20 s, when there are exactly those two lines and they agree; otherwise a temporary
 *   can't tell that says the answer was malformed.
 */
function boundOf(lines: string[], system: MachineSystem | undefined): Answer {
  const [sessionId, transcript] = lines;
  if (
    lines.length !== 2 ||
    sessionId === undefined ||
    transcript === undefined ||
    !SESSION_ID.test(sessionId) ||
    !isTranscriptOf(sessionId, transcript, system)
  ) {
    return temporary("the helper's answer was not a session id and the path of its transcript");
  }
  return { binding: { kind: "bound", agent: "claude-code", sessionId, transcript }, keptForMs: SESSION_KEPT_MS };
}

/**
 * The can't-tell a helper's "no transcript yet" answer states. The session has no transcript until its first message
 * is written, so the answer is not kept: the next ask goes to the helper again.
 *
 * @param {string} sessionId - What followed the answer's words.
 * @returns {Answer} Can't tell with the session id when it is a UUID; otherwise a temporary can't tell that says the
 *   answer was malformed.
 */
function noTranscriptYetOf(sessionId: string): Answer {
  if (!SESSION_ID.test(sessionId))
    return temporary("the helper's answer was not a session id and the path of its transcript");
  return { binding: { kind: "cant-tell", reason: "the conversation has no transcript yet", sessionId }, keptForMs: 0 };
}

/**
 * What a helper run says about the terminal's session.
 *
 * @param {HelperRun} run - The runner's answer.
 * @param {MachineSystem | undefined} system - The system of the machine the helper ran on, when it is known.
 * @returns {Answer} The answer the run's output states; a run that did not happen or did not succeed is a temporary
 *   can't tell, since the machine may answer next time.
 */
function answerOfRun(run: HelperRun, system: MachineSystem | undefined): Answer {
  if (run.kind !== "ran") return temporary(run.message);
  if (run.code !== 0) return temporary(`the reader helper exited with code ${run.code}${complaintOf(run.stderr)}`);
  return answerOf(run.stdout, system);
}

/** Runs `hc` with the arguments; may reject when it cannot run. */
export type HcRun = (args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>;

/** What `hc get` says about a terminal, or why it could not. */
export type Described =
  | { kind: "described"; foreground: Foreground; turn: number; launch?: Launch }
  | { kind: "failed"; reason: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The foreground process of an `hc get --json` answer; null when it names none or not one a binder can use. */
function foregroundOf(value: unknown): Foreground {
  if (!isRecord(value)) return null;
  const { pid, name, argv, cwd } = value;
  if (
    typeof pid !== "number" ||
    typeof name !== "string" ||
    !Array.isArray(argv) ||
    !argv.every((item) => typeof item === "string")
  )
    return null;
  const found = { pid, name, argv: argv.map(String) };
  return typeof cwd === "string" || cwd === null ? { ...found, cwd } : found;
}

/** The process herdr-core started, from an `hc get --json` answer; undefined when the answer names no argv. */
function launchOf(answer: Record<string, unknown>): Launch | undefined {
  const { pid, argv } = answer;
  if (!Array.isArray(argv) || !argv.every((item) => typeof item === "string")) return undefined;
  return { pid: typeof pid === "number" ? pid : null, argv: argv.map(String) };
}

/**
 * Asks Herdr about a terminal with `hc get <terminal> --json`: the foreground process a binder needs, the turns the
 * terminal has finished and the process herdr-core started in it.
 *
 * @param {HcRun} hc - Runs `hc`.
 * @param {string} terminal - Herdr's id of the terminal.
 * @param {number} turn - The turn to give when the answer names none.
 * @returns {Promise<Described>} The foreground process (null when `hc` names none a binder can use), the turn and the
 *   started process (left out when `hc` names no argv for it); or
 *   why `hc` could not say (it could not run, exited with a failure, or answered something that is not a terminal).
 *   Never rejects.
 */
export async function describeTerminal(hc: HcRun, terminal: string, turn: number): Promise<Described> {
  let run: { code: number; stdout: string; stderr: string };
  try {
    run = await hc(["get", terminal, "--json"]);
  } catch (error) {
    return { kind: "failed", reason: error instanceof Error ? error.message : String(error) };
  }
  if (run.code !== 0)
    return { kind: "failed", reason: run.stderr.trim().split("\n")[0] || `hc exited with code ${run.code}` };
  let parsed: unknown;
  try {
    parsed = JSON.parse(run.stdout);
  } catch {
    return { kind: "failed", reason: "its answer is not JSON" };
  }
  if (!isRecord(parsed)) return { kind: "failed", reason: "its answer is not a terminal" };
  const answered = parsed["turn"];
  const launch = launchOf(parsed);
  return {
    kind: "described",
    foreground: foregroundOf(parsed["foreground"]),
    turn: typeof answered === "number" && Number.isInteger(answered) ? answered : turn,
    ...(launch === undefined ? {} : { launch }),
  };
}

/** Binds terminals to their Claude Code sessions, asking each terminal's helper once per pid and turn. */
export class TerminalBinder {
  private readonly runners: HelperRunners;
  private readonly now: () => number;
  private readonly remembered = new Map<string, Remembered>();

  /**
   * @param {HelperRunners} runners - The helper runner of each terminal's machine.
   * @param {() => number} now - The clock, in milliseconds: it gives the time the helper is asked, which a bound answer
   *   carries, and the time an answer is kept until.
   */
  constructor(runners: HelperRunners, now: () => number = Date.now) {
    this.runners = runners;
    this.now = now;
  }

  /**
   * The session and transcript of the terminal's Claude Code. The helper is asked once for a foreground pid and turn,
   * however many times this is called, and again when either changes: a higher turn is how a cleared conversation,
   * which starts a new session in the same process, is found. The helper's own "can't tell" is kept for 5 seconds, less
   * than the chat's 10 s ask while it shows "can't tell", so each of those asks reaches the helper; a
   * session is kept for 20 seconds, less than the chat's 30 s recheck so that recheck always reaches the helper, since the process can move to another session within one turn. A session whose transcript is not written yet is not kept: every call asks the helper again, so the
   * caller's own pace sets how soon the transcript is found. A failure that may pass (no helper on the machine,
   * an unreachable machine, a helper that exited non-zero, an answer that is no binding) is kept for 10 seconds only,
   * so a caller that polls asks a failing machine at most once in that time.
   *
   * @param {BindableTerminal} terminal - The terminal, its machine and its foreground process and turn.
   * @returns {Promise<Binding>} Bound with the session id, the transcript's absolute path and the time the helper was
   *   asked; or can't tell, with the reason (not Claude Code, an unusable pid, no helper on the machine, or the helper
   *   could not tell), and the session id when the session has no transcript yet; never rejects.
   */
  async bindTerminal(terminal: BindableTerminal): Promise<Binding> {
    const { foreground } = terminal;
    if (!isClaudeCode(foreground) || foreground === null)
      return cantTell("the terminal's foreground program is not Claude Code");
    const pid = foreground.pid;
    // Only a pid that Linux could not have given waits for the machine's system, so an ordinary pid is asked for at once.
    const refused = !isWholePid(pid) || (pid >= PID_LIMIT && (await this.runnerOf(terminal).system?.()) !== "windows");
    if (refused) return cantTell(`the foreground pid is not a process id the helper accepts: ${pid}`);
    return this.kept(terminal, pid) ?? this.askAndKeep(terminal, pid);
  }

  private runnerOf(terminal: BindableTerminal): HelperRunner {
    return this.runners.runnerFor({ terminal: terminal.terminal, machine: terminal.machine, local: terminal.local });
  }

  /** The answer kept for this terminal, pid and turn that still holds; undefined when the helper is to be asked. */
  private kept(terminal: BindableTerminal, pid: number): Promise<Binding> | undefined {
    const earlier = this.remembered.get(terminal.terminal);
    if (earlier === undefined || earlier.pid !== pid || earlier.turn !== terminal.turn) return undefined;
    return earlier.retryAt === undefined || this.now() < earlier.retryAt ? earlier.binding : undefined;
  }

  private askAndKeep(terminal: BindableTerminal, pid: number): Promise<Binding> {
    const entry: Remembered = {
      pid,
      turn: terminal.turn,
      binding: Promise.resolve(cantTell("not asked")),
      retryAt: undefined,
    };
    // Read before the ask: a helper that answers late says where the terminal was when it was asked, not when it answered.
    const askedAt = this.now();
    entry.binding = this.ask(terminal, pid).then((answer) => {
      entry.retryAt = this.now() + answer.keptForMs;
      return answer.binding.kind === "bound" ? { ...answer.binding, askedAt } : answer.binding;
    });
    this.remembered.set(terminal.terminal, entry);
    return entry.binding;
  }

  /**
   * Drops what is remembered of a terminal, for a caller whose terminal closed.
   *
   * @param {string} terminal - The terminal's id, as given to `bindTerminal`.
   */
  forget(terminal: string): void {
    this.remembered.delete(terminal);
  }

  private async ask(terminal: BindableTerminal, pid: number): Promise<Answer> {
    try {
      const runner = this.runnerOf(terminal);
      const run = await runner.run(["bind", String(pid)], { timeout: ASK_TIMEOUT_MS });
      return answerOfRun(run, await runner.system?.());
    } catch (error) {
      return temporary(`the reader helper could not be run: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
