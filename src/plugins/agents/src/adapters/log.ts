// The developer log of the chat: Herdr's mod API has no log function, so a warning is one line added to a file under the
// app home. It imports nothing from Herdr: the host calls arrive as the constructor's argument, so a node test runs it
// over an in-memory file.
import type { MountOptions } from "@herdr-ade/view-program";
import type { ModClock } from "#effect/clock.ts";
import type { Command, Msg } from "#ui/conversation/model.ts";

/** How many lines the file keeps: the newest ones. */
export const LOG_LINES = 200;

/** How many lines wait to be written, the one being written included; a line that comes beyond them is dropped. */
export const LOG_PENDING_LINES = 8;

/** How long a read or a write of the file may take before its line is dropped, in milliseconds. */
export const LOG_CALL_TIMEOUT_MS = 5000;

/** What the log reads and writes the file through, and tells the time and waits with. */
export type LogHost = {
  appHome: () => string;
  readTextFile: (path: string) => Promise<string | null>;
  /** Rejects when the file is no longer the text `expected` (null for no file); it makes the missing folders. */
  writeTextFile: (path: string, text: string, expected: string | null) => Promise<unknown>;
  clock: ModClock;
};

const TIMED_OUT = Symbol("timed out");

/**
 * One log file under the window's app home: `logs/<name>`. A line is `<ISO time> <who>: <message>`, added to the end of the
 * file, which keeps its last `LOG_LINES` lines. The file is read and written back whole, with the text read as the snapshot
 * to write over, so a write that another window made stale rejects.
 *
 * A write returns at once and the file is written after, one line at a time, so the caller is never held up. At most
 * `LOG_PENDING_LINES` lines wait; a line beyond them is dropped, the newest first. A line is dropped too when the file
 * cannot be read, when a read or a write takes longer than `LOG_CALL_TIMEOUT_MS`, or when the write is stale twice in a
 * row; a stale write is tried once more from a fresh read. A dropped line has nowhere else to go.
 */
export class LogFile {
  private readonly host: LogHost;
  private readonly name: string;
  /** The lines that wait, the one in the hands first. */
  private readonly pending: string[] = [];
  private draining = false;

  /**
   * @param {LogHost} host - The file's reads and writes, and the clock.
   * @param {string} name - The file's name under `logs/` in the app home.
   */
  constructor(host: LogHost, name: string) {
    this.host = host;
    this.name = name;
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
    this.pending.push(`${new Date(this.host.clock.now()).toISOString()} ${who}: ${message.replaceAll("\n", " ")}`);
    if (!this.draining) void this.drain();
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
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const path = `${this.host.appHome()}/logs/${this.name}`;
        // oxlint-disable-next-line eslint/no-await-in-loop -- a retry reads again only after the write before it was refused
        const before = await this.within(this.host.readTextFile(path));
        if (before === TIMED_OUT) return;
        const kept = before === null ? [] : before.split("\n").filter((entry) => entry !== "");
        const text = `${[...kept, line].slice(-LOG_LINES).join("\n")}\n`;
        // oxlint-disable-next-line eslint/no-await-in-loop -- the write follows the read it is over
        if (await this.writes(path, text, before)) return;
      } catch {
        return;
      }
    }
  }

  /**
   * @param {string} path - The file.
   * @param {string} text - What the file becomes.
   * @param {string | null} before - What the file was when it was read.
   * @returns {Promise<boolean>} False when the write was refused as stale, so the caller reads again; true when it was done or took too long.
   */
  private async writes(path: string, text: string, before: string | null): Promise<boolean> {
    try {
      await this.within(this.host.writeTextFile(path, text, before));
      return true;
    } catch {
      return false;
    }
  }

  /**
   * @param {Promise<T>} call - A host call.
   * @returns {Promise<T | typeof TIMED_OUT>} What the call gave, or the timeout's mark when it took too long; it rejects as the call does.
   */
  private within<T>(call: Promise<T>): Promise<T | typeof TIMED_OUT> {
    return Promise.race([call, this.host.clock.sleep(LOG_CALL_TIMEOUT_MS).then((): typeof TIMED_OUT => TIMED_OUT)]);
  }
}

/**
 * What the root program's loop says when something goes wrong: a command that failed goes to the log, and the loop gets the
 * message the program takes for it; a warning of the loop goes to the log as it is. Nothing reaches the person: both are for
 * the developer.
 *
 * @param {LogFile} log - The file the lines go to.
 * @param {string} who - The name that leads each line.
 * @returns {Pick<MountOptions<Command, Msg>, "commandFailed" | "warn">} The two functions the loop is mounted with.
 */
export function loopReports(log: LogFile, who: string): Pick<MountOptions<Command, Msg>, "commandFailed" | "warn"> {
  return {
    commandFailed: (command, error): Msg => {
      log.write(who, `The command "${command.type}" failed: ${String(error)}`);
      return { type: "commandFailed", command: command.type, why: String(error) };
    },
    warn: (message) => log.write(who, message),
  };
}
