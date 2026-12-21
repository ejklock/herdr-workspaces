// The warning log both plugins write: Herdr's mod API has no log function, so a warning is one line added to a file under
// the app home. It imports nothing from Herdr or the kit: the host's calls and the sleep arrive as arguments, so a node test
// runs it over an in-memory file and a virtual clock.

/** How many lines the file keeps: the newest ones. */
const LOG_LINES = 200;

/** How many lines wait to be written, the one being written included; a line that comes beyond them is dropped. */
const LOG_PENDING_LINES = 8;

/** How long a line may take to reach the file, its read, its write and its retry together, in milliseconds. */
const LOG_DEADLINE_MS = 5000;

/** What a step of the log gives when the line's deadline ran out first. */
const TIMED_OUT = Symbol("the log line timed out");

/** The deadline of one line: it settles with `TIMED_OUT` once the line's time is over, and never rejects. */
type Deadline = Promise<typeof TIMED_OUT>;

/** What the writer reads and writes the file through. */
export type LogHost = {
  appHome: () => string;
  readTextFile: (path: string) => Promise<string | null>;
  /** Rejects when the file is no longer the text `expected` (null for no file); it makes the missing folders. */
  writeTextFile: (path: string, text: string, expected: string | null) => Promise<unknown>;
  /** The time a line is stamped with, in milliseconds since the epoch; `Date.now` when the host gives none, or when this one throws or gives no finite time. */
  now?: () => number;
};

/** Waits for the given milliseconds; the view's `cx.sleep` is one. */
export type LogSleep = (ms: number) => Promise<unknown>;

/**
 * One log file under the window's app home: `logs/<name>`. A line is `<ISO time> <who>: <message>`, added to the end of the
 * file, which keeps its last 200 lines. The file is read and written back whole, with the text read as the snapshot to write
 * over, so a write that another window made stale rejects.
 *
 * A write returns at once and the file is written after, one line at a time, so the caller is never held up. At most 8
 * lines wait; a line beyond them is dropped, the newest first. A line has one deadline of 5000 ms, started when its first
 * read starts and spent by its reads, its writes and its retry together; a line past it is dropped, and a line has none
 * until a sleep is given. A line is dropped too when the file cannot be read or when the write is stale twice in a row; a
 * stale write is tried once more from a fresh read. A dropped line has nowhere else to go.
 */
export class LogWriter {
  private readonly host: LogHost;
  private readonly name: string;
  /** The lines that wait, the one in the hands first. */
  private readonly pending: string[] = [];
  private sleep: LogSleep | undefined;
  private draining = false;

  /**
   * @param {LogHost} host - The file's reads and writes and the app home.
   * @param {string} name - The file's name under `logs/` in the app home.
   */
  constructor(host: LogHost, name: string) {
    this.host = host;
    this.name = name;
  }

  /**
   * Gives the writer the sleep that times its lines; it applies to the lines that start after the call. A sleep given again
   * replaces the one before.
   *
   * @param {LogSleep} sleep - Waits for the milliseconds it is given; one that throws or rejects, as a closed view's does, leaves a line with no deadline.
   * @returns {void} Nothing.
   */
  useSleep(sleep: LogSleep): void {
    this.sleep = sleep;
  }

  /**
   * Adds one line to the end of the file, after this call returns.
   *
   * @param {string} who - Who writes the line.
   * @param {string} message - What to say; a line break in it becomes a space.
   * @returns {void} Nothing; never throws.
   */
  write(who: string, message: string): void {
    if (this.pending.length >= LOG_PENDING_LINES) return;
    this.pending.push(`${this.stamp()} ${who}: ${message.replaceAll("\n", " ")}`);
    if (!this.draining) void this.drain();
  }

  /** @returns {string} The ISO time of the host's clock, or of `Date.now` when that clock throws or gives no finite time. */
  private stamp(): string {
    try {
      const time = new Date((this.host.now ?? Date.now)());
      if (Number.isFinite(time.getTime())) return time.toISOString();
    } catch {
      // A clock that throws is the same as one that gives no time: the line takes the current time.
    }
    return new Date(Date.now()).toISOString();
  }

  /** Writes the waiting lines in order, until none is left. */
  private async drain(): Promise<void> {
    this.draining = true;
    try {
      for (let line = this.pending[0]; line !== undefined; line = this.pending[0]) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- the lines go one at a time: each write is over the file the last one left
        await this.append(line);
        this.pending.shift();
      }
    } finally {
      this.draining = false;
    }
  }

  /**
   * @param {string} line - The line to add.
   * @returns {Promise<void>} Settles when the line is written or dropped; never rejects.
   */
  private async append(line: string): Promise<void> {
    const deadline = this.startDeadline();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const path = `${this.host.appHome()}/logs/${this.name}`;
        // oxlint-disable-next-line eslint/no-await-in-loop -- a retry reads again only after the write before it was refused
        const before = await within(this.host.readTextFile(path), deadline);
        if (before === TIMED_OUT) return;
        const kept = before === null ? [] : before.split("\n").filter((entry) => entry !== "");
        const text = `${[...kept, line].slice(-LOG_LINES).join("\n")}\n`;
        // oxlint-disable-next-line eslint/no-await-in-loop -- the write follows the read it is over
        if (await this.writes(path, text, before, deadline)) return;
      } catch {
        return;
      }
    }
  }

  /**
   * @param {string} path - The file.
   * @param {string} text - What the file becomes.
   * @param {string | null} before - What the file was when it was read.
   * @param {Deadline | undefined} deadline - The deadline of the line, when it has one.
   * @returns {Promise<boolean>} False when the write was refused as stale, so the caller reads again; true when it was done or the deadline ran out.
   */
  private async writes(
    path: string,
    text: string,
    before: string | null,
    deadline: Deadline | undefined,
  ): Promise<boolean> {
    try {
      await within(this.host.writeTextFile(path, text, before), deadline);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Starts the deadline of one line.
   *
   * @returns {Deadline | undefined} The deadline; undefined when no sleep was given or it threw. A sleep that rejects gives a deadline that never settles.
   */
  private startDeadline(): Deadline | undefined {
    const sleep = this.sleep;
    if (sleep === undefined) return undefined;
    try {
      return Promise.resolve(sleep(LOG_DEADLINE_MS)).then(
        (): typeof TIMED_OUT => TIMED_OUT,
        () => new Promise<never>(() => {}),
      );
    } catch {
      return undefined;
    }
  }
}

/**
 * Gives what a step of the log gives, or `TIMED_OUT` when the line's deadline runs out first. A step that never settles stays
 * pending: it cannot be cancelled.
 *
 * @param {Promise<T>} step - The host call to wait for.
 * @param {Deadline | undefined} deadline - The deadline of the line the step belongs to, when it has one.
 * @returns {Promise<T | typeof TIMED_OUT>} What the step gave, or `TIMED_OUT`; rejects as the step does.
 */
function within<T>(step: Promise<T>, deadline: Deadline | undefined): Promise<T | typeof TIMED_OUT> {
  return deadline === undefined ? step : Promise.race([step, deadline]);
}
