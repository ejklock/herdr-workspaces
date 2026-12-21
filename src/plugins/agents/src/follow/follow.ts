// Follows one Claude Code transcript on the machine it lives on, through the reader helper's `follow` command: one
// long-poll exec at a time waits there until the file grows and brings back the whole new lines with their byte range,
// so a line arrives within the helper's look step of being written, however far away the machine is.
import * as EffectClock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import type { ModClock } from "../effect/clock.ts";
import { runOnClock } from "../effect/run.ts";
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
  /** The time and the pause (default Effect's own clock, which waits with `setTimeout`); a runtime without timers gives its own. */
  clock?: Clock;
};

/** What the follower reads the time and pauses with. */
export type Clock = ModClock;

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
   * @returns {Promise<OpenAnswer>} The lines; rejects only when the mod's sleep rejects.
   */
  open(): Promise<OpenAnswer>;
  /**
   * Waits for new whole lines, one exec at a time: calls made while one waits share it. It answers `idle` after about
   * `waitSeconds` with nothing new; the caller calls it again. Called while the transcript is not open (`open` has
   * not answered lines yet), it reads the latest window as a reset, so a caller that loops on it after a failed
   * `open` is paused by the backoff like any other exec.
   *
   * @returns {Promise<NextAnswer>} The new lines, a reset, idle or why it stopped; rejects only when the mod's sleep rejects.
   */
  next(): Promise<NextAnswer>;
  /**
   * Reads the lines before the earliest one shown, looking further back until a line starts.
   *
   * @returns {Promise<EarlierAnswer>} The lines in file order, or `beginning`; rejects only when the mod's sleep rejects.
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
type Position =
  | { kind: "from"; offset: number; identity?: string }
  | { kind: "tail"; width: number }
  | { kind: "before"; end: number; width: number };

/** What one exec came to: the file's answer (none when a wait found nothing), a shrunk file, or why it stopped. */
type Executed = { kind: "answer"; file: FileAnswer | undefined; shrunk: boolean } | Stopped;

/** The kind of call an exec belongs to: reading the live end of the file, or paging back through its history. */
type CallKind = "live" | "page";

/** Where the file continues, which file that is, and where the earliest line shown starts. */
type Cursor = { offset: number; identity: string; windowStart: number };

/** What one `next` has read so far: the lines, and whether the helper's budget stopped the last exec short. */
type WaitRead = { lines: FollowLine[]; chaining: boolean };

/** The lines a wait has read as its answer; undefined while it has read none. */
const deliveredOf = (read: WaitRead): NextAnswer | undefined =>
  read.lines.length > 0 ? { kind: "lines", lines: read.lines, reset: false } : undefined;

const movedNowhere = (asked: number, told: number): string =>
  `the helper's answer moved nowhere: it asked from ${asked} and was told ${told}`;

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
 * The projects folder a transcript sits in, which is the root the helper reads below: a session's transcript is
 * `<root>/<folder>/<file>.jsonl`, a sub-agent's `<root>/<folder>/<session>/subagents/agent-<id>.jsonl`, and the
 * root's own name is `projects`.
 *
 * @param {string} transcript - The transcript's absolute path.
 * @returns {string | undefined} The root; undefined for a relative path, one with a `..` or `.` segment, an empty
 *   segment or a control character, or one that is in neither layout under a `projects` folder. A `..` inside a
 *   folder name (`a..b`) is no segment of its own and is kept.
 */
export function projectsRootOf(transcript: string): string | undefined {
  if (!isPlainJsonlPath(transcript)) return undefined;
  const parts = transcript.split("/").slice(1);
  if (parts.some((part) => part === "" || part === "." || part === "..")) return undefined;
  return sessionRootOf(parts) ?? subAgentRootOf(parts);
}

/** The projects root of `<projects>/<folder>/<session>.jsonl`, from the path's segments. */
function sessionRootOf(parts: readonly string[]): string | undefined {
  const [projects, , file] = parts.slice(-3);
  return projects === "projects" && file !== undefined && file !== ".jsonl"
    ? `/${parts.slice(0, -2).join("/")}`
    : undefined;
}

/** The projects root of `<projects>/<folder>/<session>/subagents/agent-<id>.jsonl`, from the path's segments. */
function subAgentRootOf(parts: readonly string[]): string | undefined {
  const [projects, , , subagents, file] = parts.slice(-5);
  return projects === "projects" && subagents === "subagents" && file?.startsWith("agent-") === true
    ? `/${parts.slice(0, -4).join("/")}`
    : undefined;
}

/** Whether a path is absolute, names a `.jsonl` file and holds no control character. */
const isPlainJsonlPath = (path: string): boolean =>
  path.startsWith("/") && path.endsWith(".jsonl") && !CONTROL_CHARACTER.test(path);

/* oxlint-disable no-unused-private-class-members -- every member is read through `this` inside `Effect.gen({ self: this }, …)`, which the rule does not follow */
class Follower implements TranscriptFollower {
  private readonly runner: HelperRunner;
  private readonly transcript: string;
  private readonly root: string;
  private readonly settings: typeof DEFAULTS;
  private readonly clock: Clock | undefined;
  private cursor: Cursor | undefined;
  /** True once an answer said the file is shorter than the offset: the next `next` reads the latest window again. */
  private reopening = false;
  /** Goes up with each `open`, so the answer of a wait that an `open` overtook is dropped. */
  private generation = 0;
  /** Failures in a row of each kind of call, so a failed page-back never delays the live follow. */
  private readonly failures: Record<CallKind, number> = { live: 0, page: 0 };
  private waiting: Promise<NextAnswer> | undefined;
  /** Done by `close`: every running call races it, so a pending pause or exec ends at once. */
  private readonly stop = Deferred.makeUnsafe<typeof CLOSED>();

  constructor(
    runner: HelperRunner,
    transcript: string,
    root: string,
    settings: typeof DEFAULTS,
    clock: Clock | undefined,
  ) {
    this.runner = runner;
    this.transcript = transcript;
    this.root = root;
    this.settings = settings;
    this.clock = clock;
  }

  open(): Promise<OpenAnswer> {
    this.generation += 1;
    return this.run(this.readWindow());
  }

  next(): Promise<NextAnswer> {
    this.waiting ??= this.run(this.followStep(this.generation, { lines: [], chaining: false })).finally(() => {
      this.waiting = undefined;
    });
    return this.waiting;
  }

  earlier(): Promise<EarlierAnswer> {
    return this.run(
      Effect.gen({ self: this }, function* () {
        const cursor = this.cursor;
        if (cursor === undefined) return NOT_OPEN;
        if (this.reopening)
          return { kind: "failed", message: "the transcript was reset and has not been read again yet" } as const;
        if (cursor.windowStart === 0) return { kind: "beginning" } as const;
        const generation = this.generation;
        const page = yield* this.lookBack(cursor.windowStart);
        if (page.kind !== "page") return page;
        if (this.generation !== generation)
          return {
            kind: "failed",
            message: "the transcript was reset or opened again while earlier lines were read",
          } as const;
        cursor.windowStart = page.first;
        return { kind: "lines", lines: page.lines } as const;
      }),
    );
  }

  /** Runs a call on the follower's clock; `close` interrupts it and it answers `closed`. */
  private run<A>(call: Effect.Effect<A>): Promise<A | typeof CLOSED> {
    if (Deferred.isDoneUnsafe(this.stop)) return Promise.resolve(CLOSED);
    return runOnClock(this.clock, Effect.raceFirst(call, Deferred.await(this.stop)));
  }

  /**
   * The lines before the line start `end`, looking further back, by doubling up to `end` itself, until a line starts
   * in the window; a window that reaches the start of the file holds every line before `end`.
   */
  private lookBack(end: number): Effect.Effect<{ kind: "page"; lines: FollowLine[]; first: number } | Stopped> {
    return Effect.gen({ self: this }, function* () {
      for (let width = this.settings.earlierWindow; ; width = Math.min(width * 2, end)) {
        const got = yield* this.ask({ kind: "before", end, width }, 0, "page");
        if (got.kind !== "answer") return got;
        const file = this.fileOf(got, "page");
        if (file.kind !== "file") return file;
        if (file.file.identity !== this.cursor?.identity) return this.replacedWhilePaging();
        const first = file.file.first;
        if (first !== undefined) {
          const read = yield* this.readThrough(file.file, end, "page");
          return read.kind === "lines" ? ({ kind: "page", lines: read.lines, first } as const) : read;
        }
        if (width >= end) return this.failure(`no line of the transcript starts before offset ${end}`, "page");
      }
    });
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
    Deferred.doneUnsafe(this.stop, Effect.succeed(CLOSED));
  }

  /**
   * Reads the latest window and follows on from its end. A window in which no line starts doubles, up to the file's
   * size: the helper counts its output budget in the bytes it delivers, a line's oversized parts and images elided,
   * so a wider window costs reads on the agent's machine and no more output.
   */
  private readWindow(): Effect.Effect<OpenAnswer> {
    return Effect.gen({ self: this }, function* () {
      for (let width = this.settings.window; ;) {
        const got = yield* this.ask({ kind: "tail", width }, 0, "live");
        if (got.kind !== "answer") return got;
        const file = this.fileOf(got, "live");
        if (file.kind !== "file") return file;
        const window = file.file;
        if (window.first === undefined && window.size > width) {
          width = Math.min(width * 2, window.size);
          continue;
        }
        // The window's answer, with the rest the budget held back, becomes the open file.
        const read = yield* this.readThrough(window, undefined, "live");
        if (read.kind !== "lines") return read;
        this.cursor = { offset: read.next, identity: read.identity, windowStart: window.first ?? window.next };
        this.reopening = false;
        this.generation += 1;
        return { kind: "lines", lines: read.lines } as const;
      }
    });
  }

  /**
   * The lines of an answer and, while the budget stopped it, of the reads that follow from where it ended: to the end
   * of the file, or to `until` when given, keeping no line that ends after it.
   */
  private readThrough(
    file: FileAnswer,
    until: number | undefined,
    call: CallKind,
  ): Effect.Effect<{ kind: "lines"; lines: FollowLine[]; next: number; identity: string } | Stopped> {
    return Effect.gen({ self: this }, function* () {
      const lines = [...file.lines];
      let current = file;
      while (current.more && (until === undefined || current.next < until)) {
        const got = yield* this.ask({ kind: "from", offset: current.next, identity: current.identity }, 0, call);
        if (got.kind !== "answer") return got;
        if (got.shrunk || got.file === undefined) return this.failure("the transcript shrank while it was read", call);
        if (got.file.next <= current.next) return this.failure(movedNowhere(current.next, got.file.next), call);
        current = got.file;
        lines.push(...current.lines);
      }
      return {
        kind: "lines",
        lines: until === undefined ? lines : lines.filter((line) => line.end <= until),
        next: current.next,
        identity: current.identity,
      } as const;
    });
  }

  /** The one file of a window's answer; a window always gets its file's record, so another answer is refused. */
  private fileOf(
    got: { file: FileAnswer | undefined; shrunk: boolean },
    call: CallKind,
  ): { kind: "file"; file: FileAnswer } | Stopped {
    if (got.file === undefined || got.shrunk)
      return this.failure("the reader helper's answer has no record for the file asked", call);
    return { kind: "file", file: got.file };
  }

  /**
   * Waits for growth, one exec after another until lines have come, the file was replaced, or the wait ended with
   * nothing; `read` holds what the execs of the wait have brought so far.
   */
  private followStep(generation: number, read: WaitRead): Effect.Effect<NextAnswer> {
    return Effect.gen({ self: this }, function* () {
      const cursor = this.cursor;
      if (cursor === undefined || this.reopening) return yield* this.reopened();
      const started = yield* EffectClock.currentTimeMillis;
      const got = yield* this.ask(
        { kind: "from", offset: cursor.offset, identity: cursor.identity },
        read.chaining ? 0 : this.settings.waitSeconds,
        "live",
      );
      if (this.generation !== generation) return IDLE;
      if (got.kind !== "answer") return deliveredOf(read) ?? got;
      if (got.shrunk) {
        this.reopening = true;
        this.generation += 1;
        read.lines = [];
        return yield* this.followStep(generation, read);
      }
      if (got.file === undefined) return deliveredOf(read) ?? (yield* this.quiet(started));
      return this.takeFile(cursor, got.file, read) ?? (yield* this.followStep(generation, read));
    });
  }

  /** The latest window of a file that shrank, or that was never opened, as a reset. */
  private reopened(): Effect.Effect<NextAnswer> {
    return Effect.map(this.readWindow(), (window) =>
      window.kind === "lines" ? { kind: "lines", lines: window.lines, reset: true } : window,
    );
  }

  /** Answers idle once a wait that found nothing has lasted the minimum, so an answer that comes back at once never spins. */
  private quiet(started: number): Effect.Effect<NextAnswer> {
    return Effect.gen({ self: this }, function* () {
      yield* Effect.sleep(
        Math.max(this.settings.minimumWaitMs - ((yield* EffectClock.currentTimeMillis) - started), 0),
      );
      return IDLE;
    });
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

  /**
   * One helper exec for this transcript, after the pause that the failures before it call for.
   *
   * @param {Position} position - Where in the file to read from.
   * @param {number} seconds - How long the helper may wait for growth, 0 for no wait.
   * @param {CallKind} call - The kind of call the exec belongs to, whatever position it reads: a read that finishes a
   *   page is paging back, and its failures and pauses count apart from following.
   * @returns {Effect.Effect<Executed>} The parsed answer, or why none came; a failure is counted for the next pause.
   */
  private ask(position: Position, seconds: number, call: CallKind): Effect.Effect<Executed> {
    return Effect.gen({ self: this }, function* () {
      if (this.failures[call] > 0)
        yield* Effect.sleep(
          Math.min(this.settings.backoffMs * 2 ** (this.failures[call] - 1), this.settings.maximumBackoffMs),
        );
      const args = [
        "follow",
        this.root,
        String(seconds),
        String(this.settings.budget),
        this.transcript,
        whereOf(position),
      ];
      const timeout = (seconds + EXEC_ALLOWANCE_SECONDS) * 1000;
      const run = yield* Effect.promise(() => this.runner.run(args, { timeout }));
      return this.answerOf(run, position.kind === "from", call);
    });
  }

  private answerOf(run: HelperRun, mayBeEmpty: boolean, call: CallKind): Executed {
    if (run.kind !== "ran") return this.failure(run.message, call, run.kind);
    if (run.code !== 0)
      return this.failure(`the reader helper stopped with status ${run.code}${complaintOf(run.stderr)}`, call);
    if (mayBeEmpty && run.stdout === "") {
      this.failures[call] = 0;
      return { kind: "answer", file: undefined, shrunk: false };
    }
    const parsed = parseFollowOutput(run.stdout, 1);
    if (parsed.kind === "malformed")
      return this.failure(`the reader helper's answer is malformed: ${parsed.reason}`, call);
    this.failures[call] = 0;
    return { kind: "answer", file: parsed.files[0], shrunk: parsed.shrunk.length > 0 };
  }

  /** A failure of one kind of call, which the next exec of that kind pauses for. */
  private failure(message: string, call: CallKind, kind: "failed" | "unsupported" = "failed"): Stopped {
    this.failures[call] += 1;
    return { kind, message };
  }
}
/* oxlint-enable no-unused-private-class-members */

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
  if (root === undefined)
    return new RefusedFollower(`the transcript path is not one the reader can follow: ${transcript}`);
  const badOption = badWidthOption(options);
  if (badOption !== undefined) return new RefusedFollower(badOption);
  const { clock, ...numbers } = options;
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
