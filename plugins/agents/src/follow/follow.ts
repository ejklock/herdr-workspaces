// Follows one Claude Code transcript on the machine it lives on, through the reader helper's `follow` command: one
// long-poll exec at a time waits there until the file grows and brings back the whole new lines with their byte range,
// so a line arrives within the helper's look step of being written, however far away the machine is.
import type { HelperRun, HelperRunner, HelperRunners, HelperTarget } from "../helper/runner.ts";
import { parseFollowOutput, type FileAnswer, type FollowLine } from "./records.ts";

export type { FollowLine } from "./records.ts";

/** The follower's tunable numbers; each default is what a chat view wants. */
export type FollowerOptions = {
  /**
   * Bytes of the file's end that `open` reads first (default 1 MiB). When no line starts in them the window doubles,
   * up to the file's size, so a line of any length is reached.
   */
  window?: number;
  /** Bytes `earlier` looks back first (default 512 KiB), doubling, up to the line start it looks back from, until a line starts. */
  earlierWindow?: number;
  /** Bytes of line text after which the helper stops one answer and says there is more (default 6 MiB). */
  budget?: number;
  /** How long one `next` exec waits for growth, in seconds (default 15). */
  waitSeconds?: number;
  /** The least time a wait that found nothing takes before `next` answers idle, in milliseconds (default 100). */
  minimumWaitMs?: number;
  /**
   * The pause before the exec that follows a failed one of the same kind (following, or paging back), doubling with
   * each failure in a row (default 250).
   */
  backoffMs?: number;
  /** The longest of those pauses (default 10 s). */
  maximumBackoffMs?: number;
  /** The time and the pause, which a caller may replace. */
  clock?: Clock;
};

/** What the follower reads the time and pauses with. */
export type Clock = { now: () => number; sleep: (milliseconds: number) => Promise<void> };

/**
 * Why a call gave no lines. `failed` and `unsupported` may pass, and the caller may call again (each call waits out a
 * backoff first). `closed` and `refused` last: the follower was closed, or it was made for a transcript path or an
 * option it cannot follow, and every call answers the same; the caller stops calling it.
 */
export type Stopped =
  | { kind: "failed"; message: string }
  | { kind: "unsupported"; message: string }
  | { kind: "refused"; reason: string }
  | { kind: "closed" };

/** The latest lines of the file, in file order. */
export type OpenAnswer = { kind: "lines"; lines: FollowLine[] } | Stopped;

/**
 * What a wait brought: new lines, or the file's latest window again with `reset` true when the file shrank or was
 * replaced (the caller drops what it showed); `idle` when the wait ended with nothing new.
 */
export type NextAnswer = { kind: "lines"; lines: FollowLine[]; reset: boolean } | { kind: "idle" } | Stopped;

/** The lines just before the earliest one shown, or `beginning` when the file's first line is shown. */
export type EarlierAnswer = { kind: "lines"; lines: FollowLine[] } | { kind: "beginning" } | Stopped;

/** One transcript's follower. */
export type TranscriptFollower = {
  /**
   * Reads the latest window of whole lines and remembers where the file continues.
   *
   * @returns {Promise<OpenAnswer>} The lines; never rejects.
   */
  open(): Promise<OpenAnswer>;
  /**
   * Waits for new whole lines, one exec at a time: calls made while one waits share it. It answers `idle` after about
   * `waitSeconds` with nothing new; the caller calls it again. Called while the transcript is not open (`open` has
   * not answered lines yet), it reads the latest window as a reset, so a caller that loops on it after a failed
   * `open` is paused by the backoff like any other exec.
   *
   * @returns {Promise<NextAnswer>} The new lines, a reset, idle or why it stopped; never rejects.
   */
  next(): Promise<NextAnswer>;
  /**
   * Reads the lines before the earliest one shown, looking further back until a line starts.
   *
   * @returns {Promise<EarlierAnswer>} The lines in file order, or `beginning`; never rejects.
   */
  earlier(): Promise<EarlierAnswer>;
  /** Ends every wait with `closed` and runs no further exec. */
  close(): void;
};

const DEFAULTS = {
  window: 1 << 20,
  earlierWindow: 512 << 10,
  budget: 6 << 20,
  waitSeconds: 15,
  minimumWaitMs: 100,
  backoffMs: 250,
  maximumBackoffMs: 10_000,
};

/** How much longer than the helper's own wait an exec may take. */
const EXEC_ALLOWANCE_SECONDS = 10;

const CONTROL_CHARACTER = /\p{Cc}/u;
const CLOSED = { kind: "closed" } as const;
const IDLE = { kind: "idle" } as const;
const NOT_OPEN = { kind: "failed", message: "the transcript is not open" } as const;

/** Where in the file a call reads from: an offset, the last `width` bytes, or the `width` bytes before `end`. */
type Position = { kind: "from"; offset: number; identity?: string } | { kind: "tail"; width: number } | { kind: "before"; end: number; width: number };

/** What one exec came to: the file's answer (none when a wait found nothing), a shrunk file, or why it stopped. */
type Executed = { kind: "answer"; file: FileAnswer | undefined; shrunk: boolean } | Stopped;

/** The kind of call an exec belongs to: reading the live end of the file, or paging back through its history. */
type CallKind = "live" | "page";

/** Where the file continues, which file that is, and where the earliest line shown starts. */
type Cursor = { offset: number; identity: string; windowStart: number };

/** What one `next` has read so far: the lines, and whether the helper's budget stopped the last exec short. */
type WaitRead = { lines: FollowLine[]; chaining: boolean };

/** The lines a wait has read as its answer; undefined while it has read none. */
const deliveredOf = (read: WaitRead): NextAnswer | undefined => (read.lines.length > 0 ? { kind: "lines", lines: read.lines, reset: false } : undefined);

const systemClock: Clock = {
  now: () => Date.now(),
  sleep: milliseconds =>
    new Promise(resolve => {
      const timers = globalThis as unknown as { setTimeout(callback: () => void, delay: number): { unref?: () => void } };
      timers.setTimeout(resolve, milliseconds).unref?.();
    }),
};

const movedNowhere = (asked: number, told: number): string => `the helper's answer moved nowhere: it asked from ${asked} and was told ${told}`;

const whereOf = (position: Position): string => {
  switch (position.kind) {
    case "from":
      return position.identity === undefined ? String(position.offset) : `${position.offset}@${position.identity}`;
    case "tail":
      return `tail:${position.width}`;
    case "before":
      return `before:${position.end}:${position.width}`;
    default: {
      const unreachable: never = position;
      return unreachable;
    }
  }
};

/** The first line of a helper's complaint, ready to follow a message; empty when it said nothing. */
const complaintOf = (stderr: string): string => {
  const first = stderr.trim().split("\n")[0] ?? "";
  return first === "" ? "" : `: ${first}`;
};

/**
 * The projects folder a transcript sits in, which is the root the helper reads below: the transcript is
 * `<root>/<folder>/<file>.jsonl` and the root's own name is `projects`.
 *
 * @param {string} transcript - The transcript's absolute path.
 * @returns {string | undefined} The root; undefined for a relative path, one with a `..` or `.` segment, an empty
 *   segment or a control character, or one that is not a `.jsonl` file in a folder directly under a `projects`
 *   folder. A `..` inside a folder name (`a..b`) is no segment of its own and is kept.
 */
export function projectsRootOf(transcript: string): string | undefined {
  if (!isPlainJsonlPath(transcript)) return undefined;
  const parts = transcript.split("/").slice(1);
  if (parts.some(part => part === "" || part === "." || part === "..")) return undefined;
  const [projects, , file] = parts.slice(-3);
  if (projects !== "projects" || file === undefined || file === ".jsonl") return undefined;
  return `/${parts.slice(0, -2).join("/")}`;
}

/** Whether a path is absolute, names a `.jsonl` file and holds no control character. */
const isPlainJsonlPath = (path: string): boolean => path.startsWith("/") && path.endsWith(".jsonl") && !CONTROL_CHARACTER.test(path);

class Follower implements TranscriptFollower {
  private readonly runner: HelperRunner;
  private readonly transcript: string;
  private readonly root: string;
  private readonly settings: typeof DEFAULTS;
  private readonly clock: Clock;
  private cursor: Cursor | undefined;
  /** True once an answer said the file is shorter than the offset: the next `next` reads the latest window again. */
  private reopening = false;
  /** Goes up with each `open`, so the answer of a wait that an `open` overtook is dropped. */
  private generation = 0;
  /** Failures in a row of each kind of call, so a failed page-back never delays the live follow. */
  private readonly failures: Record<CallKind, number> = { live: 0, page: 0 };
  private waiting: Promise<NextAnswer> | undefined;
  private closed = false;
  private readonly wakers = new Set<() => void>();

  constructor(runner: HelperRunner, transcript: string, root: string, settings: typeof DEFAULTS, clock: Clock) {
    this.runner = runner;
    this.transcript = transcript;
    this.root = root;
    this.settings = settings;
    this.clock = clock;
  }

  async open(): Promise<OpenAnswer> {
    if (this.closed) return CLOSED;
    this.generation += 1;
    return this.readWindow();
  }

  next(): Promise<NextAnswer> {
    if (this.closed) return Promise.resolve(CLOSED);
    this.waiting ??= this.followLoop().finally(() => {
      this.waiting = undefined;
    });
    return this.waiting;
  }

  async earlier(): Promise<EarlierAnswer> {
    if (this.closed) return CLOSED;
    const cursor = this.cursor;
    if (cursor === undefined) return NOT_OPEN;
    if (this.reopening) return { kind: "failed", message: "the transcript was reset and has not been read again yet" };
    if (cursor.windowStart === 0) return { kind: "beginning" };
    const generation = this.generation;
    const page = await this.lookBack(cursor.windowStart);
    if (page.kind !== "page") return page;
    if (this.generation !== generation) return { kind: "failed", message: "the transcript was reset or opened again while earlier lines were read" };
    cursor.windowStart = page.first;
    return { kind: "lines", lines: page.lines };
  }

  /**
   * The lines before the line start `end`, looking further back, by doubling up to `end` itself, until a line starts
   * in the window; a window that reaches the start of the file holds every line before `end`.
   */
  private async lookBack(end: number): Promise<{ kind: "page"; lines: FollowLine[]; first: number } | Stopped> {
    for (let width = this.settings.earlierWindow; ; width = Math.min(width * 2, end)) {
      const got = await this.ask({ kind: "before", end, width }, 0, "page");
      if (got.kind !== "answer") return got;
      const file = this.fileOf(got, "page");
      if (file.kind !== "file") return file;
      if (file.file.identity !== this.cursor?.identity) return this.replacedWhilePaging();
      const first = file.file.first;
      if (first !== undefined) {
        const read = await this.readThrough(file.file, end, "page");
        return read.kind === "lines" ? { kind: "page", lines: read.lines, first } : read;
      }
      if (width >= end) return this.failure(`no line of the transcript starts before offset ${end}`, "page");
    }
  }

  /**
   * A page that is of another file than the one shown means the transcript was replaced since the last live read: what
   * it holds is not older history of the file shown. The next `next` reads the latest window as a reset, as it does
   * for a file that shrank; this is no exec failure, so no backoff counts it.
   */
  private replacedWhilePaging(): Stopped {
    this.reopening = true;
    this.generation += 1;
    return { kind: "failed", message: "the transcript was replaced while earlier lines were read" };
  }

  close(): void {
    this.closed = true;
    for (const wake of this.wakers) wake();
    this.wakers.clear();
  }

  /**
   * Reads the latest window and follows on from its end. A window in which no line starts doubles, up to the file's
   * size: the helper counts its output budget in the bytes it delivers, a line's oversized parts and images elided,
   * so a wider window costs reads on the agent's machine and no more output.
   */
  private async readWindow(): Promise<OpenAnswer> {
    for (let width = this.settings.window; ; ) {
      const got = await this.ask({ kind: "tail", width }, 0, "live");
      if (got.kind !== "answer") return got;
      const file = this.fileOf(got, "live");
      if (file.kind !== "file") return file;
      if (file.file.first !== undefined || file.file.size <= width) return this.adopt(file.file);
      width = Math.min(width * 2, file.file.size);
    }
  }

  /** Takes a window's answer, with the rest the budget held back, as the open file. */
  private async adopt(file: FileAnswer): Promise<OpenAnswer> {
    const read = await this.readThrough(file, undefined, "live");
    if (read.kind !== "lines") return read;
    this.cursor = { offset: read.next, identity: read.identity, windowStart: file.first ?? file.next };
    this.reopening = false;
    this.generation += 1;
    return { kind: "lines", lines: read.lines };
  }

  /**
   * The lines of an answer and, while the budget stopped it, of the reads that follow from where it ended: to the end
   * of the file, or to `until` when given, keeping no line that ends after it.
   */
  private async readThrough(file: FileAnswer, until: number | undefined, call: CallKind): Promise<{ kind: "lines"; lines: FollowLine[]; next: number; identity: string } | Stopped> {
    const lines = [...file.lines];
    let current = file;
    while (current.more && (until === undefined || current.next < until)) {
      const got = await this.ask({ kind: "from", offset: current.next, identity: current.identity }, 0, call);
      if (got.kind !== "answer") return got;
      if (got.shrunk || got.file === undefined) return this.failure("the transcript shrank while it was read", call);
      if (got.file.next <= current.next) return this.failure(movedNowhere(current.next, got.file.next), call);
      current = got.file;
      lines.push(...current.lines);
    }
    return { kind: "lines", lines: until === undefined ? lines : lines.filter(line => line.end <= until), next: current.next, identity: current.identity };
  }

  /** The one file of a window's answer; a window always gets its file's record, so another answer is refused. */
  private fileOf(got: { file: FileAnswer | undefined; shrunk: boolean }, call: CallKind): { kind: "file"; file: FileAnswer } | Stopped {
    if (got.file === undefined || got.shrunk) return this.failure("the reader helper's answer has no record for the file asked", call);
    return { kind: "file", file: got.file };
  }

  /** Waits for growth; answers once lines have come, the file was replaced, or the wait ended with nothing. */
  private async followLoop(): Promise<NextAnswer> {
    const generation = this.generation;
    const read: WaitRead = { lines: [], chaining: false };
    for (;;) {
      const answer = await this.followStep(generation, read);
      if (answer !== undefined) return answer;
    }
  }

  /** One exec of a wait: the answer when it settles the wait, undefined when the wait goes on. */
  private async followStep(generation: number, read: WaitRead): Promise<NextAnswer | undefined> {
    const cursor = this.cursor;
    if (cursor === undefined || this.reopening) return this.reopened();
    const started = this.clock.now();
    const got = await this.ask({ kind: "from", offset: cursor.offset, identity: cursor.identity }, read.chaining ? 0 : this.settings.waitSeconds, "live");
    if (got.kind === "closed") return got;
    if (this.generation !== generation) return IDLE;
    if (got.kind !== "answer") return deliveredOf(read) ?? got;
    if (got.shrunk) {
      this.reopening = true;
      this.generation += 1;
      read.lines = [];
      return undefined;
    }
    if (got.file === undefined) return deliveredOf(read) ?? this.quiet(started);
    return this.takeFile(cursor, got.file, read);
  }

  /** Moves the offset to where a file's answer ended and keeps its lines; the answer when it settles the wait. */
  private takeFile(cursor: Cursor, file: FileAnswer, read: WaitRead): NextAnswer | undefined {
    if (file.next <= cursor.offset) return this.failure(movedNowhere(cursor.offset, file.next), "live");
    cursor.offset = file.next;
    cursor.identity = file.identity;
    read.lines.push(...file.lines);
    read.chaining = file.more;
    return read.chaining ? undefined : deliveredOf(read);
  }

  /** The latest window of a file that shrank, or that was never opened, as a reset. */
  private async reopened(): Promise<NextAnswer> {
    const window = await this.readWindow();
    return window.kind === "lines" ? { kind: "lines", lines: window.lines, reset: true } : window;
  }

  /** Answers idle once a wait that found nothing has lasted the minimum, so an answer that comes back at once never spins. */
  private async quiet(started: number): Promise<NextAnswer> {
    const remaining = this.settings.minimumWaitMs - (this.clock.now() - started);
    if (remaining > 0) await this.unlessClosed(this.clock.sleep(remaining));
    return this.closed ? CLOSED : IDLE;
  }

  /**
   * One helper exec for this transcript, after the pause that the failures before it call for.
   *
   * @param {Position} position - Where in the file to read from.
   * @param {number} seconds - How long the helper may wait for growth, 0 for no wait.
   * @param {CallKind} call - The kind of call the exec belongs to, whatever position it reads: a read that finishes a
   *   page is paging back, and its failures and pauses count apart from following.
   * @returns {Promise<Executed>} The parsed answer, or why none came; a failure is counted for the next pause.
   */
  private async ask(position: Position, seconds: number, call: CallKind): Promise<Executed> {
    if (this.closed) return CLOSED;
    if (this.failures[call] > 0) {
      const pause = Math.min(this.settings.backoffMs * 2 ** (this.failures[call] - 1), this.settings.maximumBackoffMs);
      await this.unlessClosed(this.clock.sleep(pause));
      if (this.closed) return CLOSED;
    }
    const args = ["follow", this.root, String(seconds), String(this.settings.budget), this.transcript, whereOf(position)];
    const timeout = (seconds + EXEC_ALLOWANCE_SECONDS) * 1000;
    const run = await this.unlessClosed(this.runner.run(args, { timeout }));
    if (run.kind === "closed") return CLOSED;
    return this.answerOf(run, position.kind === "from", call);
  }

  private answerOf(run: HelperRun, mayBeEmpty: boolean, call: CallKind): Executed {
    if (run.kind !== "ran") return this.failure(run.message, call, run.kind);
    if (run.code !== 0) return this.failure(`the reader helper stopped with status ${run.code}${complaintOf(run.stderr)}`, call);
    if (mayBeEmpty && run.stdout === "") {
      this.failures[call] = 0;
      return { kind: "answer", file: undefined, shrunk: false };
    }
    const parsed = parseFollowOutput(run.stdout, 1);
    if (parsed.kind === "malformed") return this.failure(`the reader helper's answer is malformed: ${parsed.reason}`, call);
    this.failures[call] = 0;
    return { kind: "answer", file: parsed.files[0], shrunk: parsed.shrunk.length > 0 };
  }

  /** A failure of one kind of call, which the next exec of that kind pauses for. */
  private failure(message: string, call: CallKind, kind: "failed" | "unsupported" = "failed"): Stopped {
    this.failures[call] += 1;
    return { kind, message };
  }

  /** The result of `work`, or `closed` as soon as the follower closes, whichever comes first; `work` never rejects. */
  private unlessClosed<T>(work: Promise<T>): Promise<T | typeof CLOSED> {
    return new Promise(resolve => {
      const wake = () => resolve(CLOSED);
      this.wakers.add(wake);
      void work.then(value => {
        this.wakers.delete(wake);
        resolve(value);
      });
    });
  }
}

/** The follower that cannot be made as asked: every call answers `refused` with the reason, and nothing runs. */
class RefusedFollower implements TranscriptFollower {
  private closed = false;
  private readonly refusal: Stopped;

  constructor(reason: string) {
    this.refusal = { kind: "refused", reason };
  }

  open = (): Promise<Stopped> => this.answer();
  next = (): Promise<Stopped> => this.answer();
  earlier = (): Promise<Stopped> => this.answer();

  close(): void {
    this.closed = true;
  }

  private answer(): Promise<Stopped> {
    return Promise.resolve(this.closed ? CLOSED : this.refusal);
  }
}

/**
 * Follows a Claude Code transcript on its machine. The helper is reached through the runner of the terminal's target,
 * and reads below the transcript's own `projects` folder; every value reaches it as its own argument.
 *
 * @param {HelperRunners} runners - The helper runners; the follower uses the one of `target`.
 * @param {HelperTarget} target - The terminal the agent runs in, its machine and whether that is this computer.
 * @param {string} transcript - The transcript's absolute path, `<config root>/projects/<folder>/<id>.jsonl`.
 * @param {FollowerOptions} [options] - Window sizes, wait and backoff; each defaults to what a chat view wants.
 * @returns {TranscriptFollower} The follower. For a path the helper would refuse (see `projectsRootOf`), or a
 *   `window` or `earlierWindow` that is not a whole number from 1 to 999999999999999, every call answers `refused`
 *   with the reason, which no retry changes, and nothing runs.
 */
export function createTranscriptFollower(
  runners: HelperRunners,
  target: HelperTarget,
  transcript: string,
  options: FollowerOptions = {},
): TranscriptFollower {
  const root = projectsRootOf(transcript);
  if (root === undefined) return new RefusedFollower(`the transcript path is not one the reader can follow: ${transcript}`);
  const badOption = badWidthOption(options);
  if (badOption !== undefined) return new RefusedFollower(badOption);
  const { clock = systemClock, ...numbers } = options;
  return new Follower(runners.runnerFor(target), transcript, root, { ...DEFAULTS, ...definedOnly(numbers) }, clock);
}

const MAX_WIDTH = 999_999_999_999_999;

/** Why a width option cannot be used, or undefined: a width the helper accepts is a whole number of at most 15 digits, and 0 never advances. */
function badWidthOption(options: FollowerOptions): string | undefined {
  for (const name of ["window", "earlierWindow"] as const) {
    const value = options[name];
    if (value !== undefined && !(Number.isInteger(value) && value >= 1 && value <= MAX_WIDTH)) {
      return `the ${name} option must be a whole number from 1 to ${MAX_WIDTH}, not ${value}`;
    }
  }
  return undefined;
}

/** The options that were given a value, so an explicit `undefined` keeps the default. */
function definedOnly(numbers: Omit<FollowerOptions, "clock">): Partial<typeof DEFAULTS> {
  return Object.fromEntries(Object.entries(numbers).filter(([, value]) => value !== undefined));
}
