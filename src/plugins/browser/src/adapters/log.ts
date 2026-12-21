// The browser pane's log. Herdr's mod API has no log function, so the loop's warning is one line added, through the shared
// kernel's writer, to `logs/browser.log` under the app home.
import { LogWriter, type LogHost, type LogSleep } from "@herdr-ade/kernel";

/** The file under `logs/` of the app home that holds the pane's warnings. */
const LOG_FILE = "browser.log";

/** Who the lines of the file say wrote them. */
const WRITER = "browser";

/**
 * Makes the place the loop's warning goes: a function that adds a line to the pane's log. The write is never waited for, and
 * a host that throws or rejects, or never answers, costs the line and nothing more.
 *
 * @param {LogHost} host - The app home and the host's file reads and writes.
 * @param {LogSleep} sleep - The view's sleep, which times each line so a write that never answers is given up on.
 * @returns {(message: string) => void} Adds the message as a line of the log; never throws.
 */
export function warnIntoBrowserLog(host: LogHost, sleep: LogSleep): (message: string) => void {
  const log = new LogWriter(host, LOG_FILE);
  log.useSleep(sleep);
  return (message) => log.write(WRITER, message);
}
