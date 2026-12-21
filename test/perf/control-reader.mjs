/**
 * The reference readers every conversation reader is measured against, both reaching the transcript only through
 * `exec(cmd, args, {on, timeout})` as the mod does (`hc exec [--on machine]`):
 *
 * - the control: on every update it rereads each whole file and parses every line;
 * - the tail window: it opens on a file's last 1 MiB, reads at most 2 MiB a poll from where it stopped, opens at the
 *   tail again when more than that is unread, and pages back 512 KiB at a time, doubling up to 8 MiB until a line
 *   start shows. Anchor and identity checks, skimming and line caps are left out.
 *
 * A reader is `{open, follow, page, close}`: `open` returns the latest turns of every file, `follow` waits for the
 * files to grow and returns the new turns, `page` returns the turns just before the earliest one a file showed.
 */

/** Bytes of stdout `hc exec` keeps; the rest is cut. */
export const EXEC_OUTPUT_LIMIT = 8 << 20;

const NEWLINE = 0x0a;

/**
 * @typedef {object} Turn
 * @property {string} file - The transcript the line came from.
 * @property {string} id - The line's uuid (Claude Code) or entry id (Pi).
 * @property {"user"|"assistant"|"tool"} role - Who wrote it; a tool result counts as "tool".
 */

/**
 * @typedef {object} ReaderStats
 * @property {number} parseMs - Milliseconds the reader spent turning bytes into turns.
 */

/**
 * @typedef {(cmd: string, args: string[], options: {on?: string, timeout?: number}) => Promise<{stdout: Buffer}>} Exec
 */

function roleOf(line) {
  if (line.type === "assistant") return "assistant";
  if (line.type === "user")
    return Array.isArray(line.message?.content) && line.message.content.some((block) => block.type === "tool_result")
      ? "tool"
      : "user";
  if (line.type !== "message") return undefined;
  if (line.message?.role === "toolResult") return "tool";
  return line.message?.role === "assistant" ? "assistant" : "user";
}

/**
 * The conversation turns of whole JSON lines; bookkeeping lines and lines that do not parse are skipped.
 *
 * @param {string} file - The transcript the bytes came from.
 * @param {Buffer} bytes - Whole lines, each ended by a newline.
 * @param {ReaderStats} [stats] - Where the parse time is added.
 * @returns {Turn[]} The turns, in file order.
 */
export function turnsFromLines(file, bytes, stats) {
  const started = performance.now();
  const turns = [];
  let start = 0;
  for (let end = bytes.indexOf(NEWLINE); end !== -1; end = bytes.indexOf(NEWLINE, start)) {
    const text = bytes.toString("utf8", start, end);
    start = end + 1;
    let line;
    try {
      line = JSON.parse(text);
    } catch {
      continue;
    }
    const role = roleOf(line);
    const id = line.uuid ?? line.id;
    if (role && id) turns.push({ file, id, role });
  }
  if (stats) stats.parseMs += performance.now() - started;
  return turns;
}

function pause(ms) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
}

/**
 * Runs `poll` at most once per `interval` until it returns turns or the reader closes.
 *
 * @param {{closed: boolean, lastPoll: number}} state - The reader's state; `lastPoll` is updated.
 * @param {number} interval - Milliseconds between the starts of two polls.
 * @param {() => Promise<Turn[]>} poll - One look at every file.
 * @returns {Promise<Turn[]>} The new turns, or none once closed.
 */
async function followEvery(state, interval, poll) {
  while (!state.closed) {
    await pause(state.lastPoll + interval - performance.now());
    if (state.closed) break;
    state.lastPoll = performance.now();
    const turns = await poll();
    if (turns.length > 0) return turns;
  }
  return [];
}

/**
 * Reads a whole file through `exec`, in `EXEC_OUTPUT_LIMIT` pieces since `hc exec` cuts longer output: one `dd` a
 * piece, which is `cat` of that piece, until a piece comes back short.
 *
 * @param {Exec} exec - The transport.
 * @param {string} file - Absolute path on the machine.
 * @param {string} [on] - The machine; none for this computer.
 * @returns {Promise<Buffer>} The file's bytes.
 */
async function readWhole(exec, file, on) {
  const pieces = [];
  do {
    const args = [
      `if=${file}`,
      `bs=${EXEC_OUTPUT_LIMIT}`,
      `skip=${pieces.length}`,
      "count=1",
      "iflag=fullblock",
      "status=none",
    ];
    pieces.push((await exec("dd", args, { on, timeout: 60 })).stdout);
  } while (pieces.at(-1).length >= EXEC_OUTPUT_LIMIT);
  return Buffer.concat(pieces);
}

/**
 * The control reader: every open, update and page rereads each whole file and parses every line.
 *
 * @param {{exec: Exec, files: string[], on?: string, interval?: number, latest?: number, stats?: ReaderStats}}
 *   options - The transport, the files to read (absolute paths on the machine), the machine, the milliseconds between
 *   polls, how many turns of each file count as the latest, and where parse time is added.
 * @returns {{open: () => Promise<Turn[]>, follow: () => Promise<Turn[]>, page: (file: string) => Promise<Turn[]>,
 *   close: () => void}} The reader.
 */
export function createControlReader({ exec, files, on, interval = 500, latest = 50, stats }) {
  const state = { closed: false, lastPoll: -Infinity };
  const seen = new Map(files.map((file) => [file, new Set()]));
  const earliest = new Map();
  const readTurns = async (file) => turnsFromLines(file, await readWhole(exec, file, on), stats);
  const openFile = async (file) => {
    const turns = await readTurns(file);
    for (const turn of turns) seen.get(file).add(turn.id);
    const start = Math.max(0, turns.length - latest);
    earliest.set(file, start);
    return turns.slice(start);
  };
  const pollFile = async (file) => {
    const known = seen.get(file);
    const fresh = (await readTurns(file)).filter((turn) => !known.has(turn.id));
    for (const turn of fresh) known.add(turn.id);
    return fresh;
  };
  return {
    async open() {
      return (await Promise.all(files.map(openFile))).flat();
    },
    follow() {
      return followEvery(state, interval, async () => (await Promise.all(files.map(pollFile))).flat());
    },
    async page(file) {
      const turns = await readTurns(file);
      const end = earliest.get(file) ?? turns.length;
      const start = Math.max(0, end - latest);
      earliest.set(file, start);
      return turns.slice(start, end);
    },
    close() {
      state.closed = true;
    },
  };
}

const READ_RANGE = 'dd if="$1" iflag=skip_bytes,count_bytes skip="$2" count="$3" bs=256K status=none';
// Prints "<size> <start>" and then the bytes from <start>: from the offset given, or, when more than the budget is
// unread or the file shrank, from the start of its last window.
const POLL = [
  'size=$(stat -c %s -- "$1")',
  'if [ "$2" -lt 0 ] || [ "$size" -lt "$2" ] || [ $((size - $2)) -gt "$3" ]; then',
  "  start=$((size > $4 ? size - $4 : 0)); count=$4",
  "else start=$2; count=$3; fi",
  'echo "$size $start"',
  `set -- "$1" "$start" "$count"; ${READ_RANGE}`,
].join("\n");

function splitHeader(stdout) {
  const end = stdout.indexOf(NEWLINE);
  const [size, start] = stdout.toString("ascii", 0, end).split(" ").map(Number);
  return { size, start, data: stdout.subarray(end + 1) };
}

/**
 * Reads the bytes after a file's cursor, or its last window when the cursor is unset, far behind or past the end,
 * and moves the cursor past the last whole line.
 *
 * @param {object} reader - The reader's transport, machine, sizes and stats.
 * @param {string} file - Absolute path on the machine.
 * @param {{offset: number, windowStart: number}} cursor - Where the next read starts and where the shown lines begin.
 * @returns {Promise<Turn[]>} The turns of the whole lines read.
 */
async function lookAhead(reader, file, cursor) {
  const args = [String(cursor.offset), String(reader.pollBudget), String(reader.tailWindow)];
  const { stdout } = await reader.exec("sh", ["-c", POLL, "sh", file, ...args], { on: reader.on, timeout: 60 });
  const { start, data } = splitHeader(stdout);
  const reset = start !== cursor.offset;
  const first = reset && start > 0 ? data.indexOf(NEWLINE) + 1 : 0;
  const last = data.lastIndexOf(NEWLINE) + 1;
  if (reset) cursor.windowStart = start + first;
  if (last <= first) {
    if (reset) cursor.offset = cursor.windowStart;
    return [];
  }
  cursor.offset = start + last;
  return turnsFromLines(file, data.subarray(first, last), reader.stats);
}

/**
 * Reads the lines just before a file's shown window: `olderPage` bytes back, doubling up to `maximumOlderPage` until
 * a line starts inside the page.
 *
 * @param {object} reader - The reader's transport, machine, sizes and stats.
 * @param {string} file - Absolute path on the machine.
 * @param {{offset: number, windowStart: number}} cursor - Its `windowStart` moves to the first line returned.
 * @returns {Promise<Turn[]>} The earlier turns, or none at the file's start or when no line starts within reach.
 */
async function lookBack(reader, file, cursor) {
  const end = cursor.windowStart;
  let length = reader.olderPage;
  while (end > 0) {
    const start = Math.max(0, end - length);
    const range = ["-c", READ_RANGE, "sh", file, String(start), String(end - start)];
    const { stdout } = await reader.exec("sh", range, { on: reader.on, timeout: 60 });
    // The page ends with the newline before the window, so a line starts inside it only at an earlier newline.
    const inner = stdout.subarray(0, -1).indexOf(NEWLINE);
    if (start === 0 || inner !== -1) {
      const first = start === 0 ? 0 : inner + 1;
      cursor.windowStart = start + first;
      return turnsFromLines(file, stdout.subarray(first), reader.stats);
    }
    if (length >= reader.maximumOlderPage) break;
    length = Math.min(length * 2, reader.maximumOlderPage);
  }
  return [];
}

/**
 * The tail-window reader: the last `tailWindow` bytes on open, at most `pollBudget` bytes a poll, the tail
 * again when more is unread, and pages back from the window's first line.
 *
 * @param {{exec: Exec, files: string[], on?: string, interval?: number, tailWindow?: number, pollBudget?: number,
 *   olderPage?: number, maximumOlderPage?: number, stats?: ReaderStats}} options - The transport, the files to read
 *   (absolute paths on the machine), the machine, the milliseconds between polls, the window and budget sizes in
 *   bytes, and where parse time is added.
 * @returns {{open: () => Promise<Turn[]>, follow: () => Promise<Turn[]>, page: (file: string) => Promise<Turn[]>,
 *   close: () => void}} The reader.
 */
export function createTailWindowReader({
  exec,
  files,
  on,
  interval = 500,
  tailWindow = 1 << 20,
  pollBudget = 2 << 20,
  olderPage = 512 << 10,
  maximumOlderPage = 8 << 20,
  stats,
}) {
  const state = { closed: false, lastPoll: -Infinity };
  const reader = { exec, on, tailWindow, pollBudget, olderPage, maximumOlderPage, stats };
  const cursors = new Map(files.map((file) => [file, { offset: -1, windowStart: 0 }]));
  const look = (file) => lookAhead(reader, file, cursors.get(file));
  return {
    async open() {
      return (await Promise.all(files.map(look))).flat();
    },
    follow() {
      return followEvery(state, interval, async () => (await Promise.all(files.map(look))).flat());
    },
    page: (file) => lookBack(reader, file, cursors.get(file)),
    close() {
      state.closed = true;
    },
  };
}
