/**
 * The sh/awk arm: a reader that follows Claude Code transcripts with one `exec` per machine. The exec runs
 * follow.sh, which waits until a wanted file grows (about 15 s at most) and returns the whole new lines, filtered as
 * elide-reference.mjs says, each with its byte range. Images and oversized strings arrive as references; bookkeeping
 * lines never arrive.
 *
 * A reader is `{open, follow, page, close, setFiles}`. `open` returns the turns of each file's last window;
 * `follow` waits for new turns, issuing the next exec as soon as the last one returned (at least `minGapMs` after it
 * started); `page` returns the turns before the earliest one shown; `setFiles` changes the wanted files and ends the
 * pending wait. The options beyond the harness's `{exec, files, on, stats}` are `root` (the folder the transcripts
 * hang from), `seconds` (how long one exec waits), `retries` and `backoffMs` (a failing exec is retried with
 * doubling pauses, but never when the script refused its arguments), and `put` (unused by this arm).
 */
import { readFileSync } from "node:fs";
import { EXEC_OUTPUT_LIMIT, turnsFromLines } from "../control-reader.mjs";

/** Seconds one follow exec waits for growth. */
export const FOLLOW_WAIT_SECONDS = 15;

/** Exit status of a refused argument; retrying cannot help. */
export const REFUSED = 2;

const NEWLINE = 0x0a;
const TAB = 0x09;
const NEWLINE_BUFFER = Buffer.from("\n");

/**
 * The text of follow.sh, which an exec runs as `sh -c <text>`.
 *
 * @returns {string} The script.
 */
export function loadFollowScript() {
  return readFileSync(new URL("./follow.sh", import.meta.url), "utf8");
}

/**
 * The arguments of the script's `follow` command.
 *
 * @param {string} root - The folder the transcripts hang from.
 * @param {number} seconds - How long the exec waits for growth when every wanted offset is a line start.
 * @param {number} budget - Bytes of line text after which one file stops.
 * @param {{path: string, where: string}[]} wanted - Each file with an offset, `tail:W` or `before:E:W`.
 * @returns {string[]} The arguments after the shell's `follow` name.
 */
export function followArguments(root, seconds, budget, wanted) {
  return ["follow", root, String(seconds), String(budget), ...wanted.flatMap(({ path, where }) => [path, where])];
}

function numbers(record, count) {
  const found = [];
  let at = 2;
  for (let index = 0; index < count; index += 1) {
    const tab = record.indexOf(TAB, at);
    found.push(Number(record.toString("ascii", at, tab)));
    at = tab + 1;
  }
  return { found, at };
}

/** The fields of a tab-separated record. */
function fields(record) {
  return record.toString("ascii").split("\t");
}

/** What the script's records are read into: the files that answered, by index, and the files that shrank. */
function emptyAnswer() {
  const files = new Map();
  const entry = (index) => {
    if (!files.has(index)) files.set(index, { index, lines: [], next: 0, size: 0, more: false, first: undefined });
    return files.get(index);
  };
  return { files, shrunk: [], entry };
}

/** How each kind of record the script prints adds to the answer. */
const RECORD_READERS = {
  L(record, answer) {
    const { found, at } = numbers(record, 3);
    answer.entry(found[0]).lines.push({ start: found[1], end: found[2], text: record.subarray(at) });
  },
  F(record, answer) {
    const [, index, next, size, more, first] = fields(record);
    Object.assign(answer.entry(Number(index)), {
      next: Number(next),
      size: Number(size),
      more: more === "1",
      first: first === "" ? undefined : Number(first),
    });
  },
  S(record, answer) {
    const [, index, size] = fields(record);
    answer.shrunk.push({ index: Number(index), size: Number(size) });
  },
};

/** The records of an answer, one per line, without their newline. */
function* recordsOf(stdout) {
  let start = 0;
  for (let end = stdout.indexOf(NEWLINE); end !== -1; end = stdout.indexOf(NEWLINE, start)) {
    yield stdout.subarray(start, end);
    start = end + 1;
  }
}

/**
 * Reads what follow.sh printed.
 *
 * @param {Buffer} stdout - The records, one per line: `L` (a delivered line), `F` (where a file continues) and `S`
 *   (a file shorter than asked).
 * @returns {{files: {index: number, lines: {start: number, end: number, text: Buffer}[], next: number, size: number,
 *   more: boolean, first?: number}[], shrunk: {index: number, size: number}[]}} The files that answered, in order of
 *   their index, and the files that shrank.
 */
export function parseFollowOutput(stdout) {
  const answer = emptyAnswer();
  for (const record of recordsOf(stdout)) RECORD_READERS[String.fromCharCode(record[0])]?.(record, answer);
  return { files: [...answer.files.values()].toSorted((a, b) => a.index - b.index), shrunk: answer.shrunk };
}

/**
 * The runner of the sh arm: sends follow.sh's text to the machine, with the arguments after it.
 *
 * @param {{exec: Function, on?: string}} options - The transport and the machine.
 * @returns {Promise<(args: string[], options?: {timeout?: number}) => Promise<{stdout: Buffer}>>} A function that runs
 *   the script with `args` (the command word first) and rejects, with the exit status as `code`, when it fails.
 */
export async function createRunner({ exec, on }) {
  const script = loadFollowScript();
  return (args, { timeout = 60 } = {}) => exec("sh", ["-c", script, "follow", ...args], { on, timeout });
}

/**
 * One follow exec and its parsed answer.
 *
 * @param {object} options - `exec`, `put`, `on`, `root`, `seconds`, `budget` and `wanted` (see followArguments), and
 *   `makeRunner`, the arm's runner factory.
 * @returns {Promise<ReturnType<typeof parseFollowOutput>>} The parsed records.
 */
export async function followRange({ exec, put, on, root, seconds, budget, wanted, makeRunner = createRunner }) {
  const run = await makeRunner({ exec, put, on });
  const { stdout } = await run(followArguments(root, seconds, budget, wanted), { timeout: seconds + 10 });
  return parseFollowOutput(stdout);
}

/**
 * The usage totals of a transcript from an offset on, scanned on the machine.
 *
 * @param {{exec: Function, put?: Function, on?: string, root: string, path: string, offset: number, recent: string[],
 *   makeRunner?: Function}} options - The transport, the transcript and the keys a previous scan reported.
 * @returns {Promise<{messages: number, input_tokens: number, output_tokens: number, cache_creation_input_tokens:
 *   number, cache_read_input_tokens: number, next: number, recent: string[]}>} The totals of the range, where the
 *   next scan starts and the last 64 message keys.
 */
export async function usageScan({ exec, put, on, root, path, offset, recent, makeRunner = createRunner }) {
  const run = await makeRunner({ exec, put, on });
  const { stdout } = await run(["usage", root, path, String(offset), ...recent], { timeout: 120 });
  return JSON.parse(stdout.toString("utf8"));
}

/** The most output one file may add to an answer, so that all files together stay under the exec's limit. */
export function budgetFor(fileCount) {
  return Math.max(1 << 16, Math.floor((EXEC_OUTPUT_LIMIT * 3) / 4 / Math.max(1, fileCount)));
}

/**
 * The turns of one file's delivered lines.
 *
 * @param {string} file - The transcript the lines came from.
 * @param {{text: Buffer}[]} lines - The delivered lines.
 * @param {{parseMs: number}} [stats] - Where the parse time is added.
 * @returns {{file: string, id: string, role: string}[]} The turns, in file order.
 */
export function turnsOfLines(file, lines, stats) {
  if (lines.length === 0) return [];
  return turnsFromLines(file, Buffer.concat(lines.flatMap((line) => [line.text, NEWLINE_BUFFER])), stats);
}

/**
 * What an answer says about files whose last window was asked for: the cursor of each file that showed a first
 * line, the files to ask again with a wider window, and the files given up on.
 *
 * @param {string[]} targets - The files asked, in the order of the request's indexes.
 * @param {ReturnType<typeof parseFollowOutput>} parsed - The answer.
 * @param {number} width - The window asked, in bytes.
 * @param {number} maximum - The widest window to try.
 * @returns {{opened: {file: string, entry: object}[], widen: string[], skipped: {file: string, size: number}[]}} The
 *   files with a line start in the window; those to ask again; those left at their end, because no line starts in
 *   the widest window.
 */
export function windowOutcome(targets, parsed, width, maximum) {
  const opened = [];
  const widen = [];
  const skipped = [];
  for (const entry of parsed.files) {
    const file = targets[entry.index];
    if (entry.first !== undefined || entry.size <= width) opened.push({ file, entry });
    else if (width >= maximum) skipped.push({ file, size: entry.size });
    else widen.push(file);
  }
  return { opened, widen, skipped };
}

function pause(ms) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
}

/** The reader's options with their defaults. */
function followSettings(options) {
  const {
    retries = 3,
    backoffMs = 100,
    minGapMs = 100,
    window = 1 << 20,
    olderPage = 512 << 10,
    maximumOlderPage = 8 << 20,
  } = options;
  return {
    retries,
    backoffMs,
    minGapMs,
    window,
    olderPage,
    maximumOlderPage,
    seconds: options.seconds ?? FOLLOW_WAIT_SECONDS,
  };
}

/** Ends every pending wait. */
function wake(state) {
  for (const waker of state.wakers) waker();
  state.wakers.clear();
}

/** A promise that resolves, with no value, when the reader is woken. */
function interruption(state) {
  return new Promise((resolve) => state.wakers.add(resolve));
}

/** Whether the reader closed, or its files changed, since the wait began in `generation`. */
function superseded(state, generation) {
  return state.closed || generation !== state.generation;
}

/** One exec through `send`, repeated with doubling pauses unless the script refused its arguments or the reader closed. */
async function sendWithRetries(send, args, timeout, { retries, backoffMs }, state) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await send(args, { timeout });
    } catch (error) {
      if (error.code === REFUSED || attempt >= retries || state.closed) throw error;
      await pause(backoffMs * 2 ** attempt);
    }
  }
}

/** What one reader holds: its settings, its mutable state, the cursor of each file and the way to run an exec. */
function createContext(options, makeRunner) {
  const { exec, put, on, stats } = options;
  const settings = followSettings(options);
  const state = {
    closed: false,
    files: [...options.files],
    root: options.root,
    generation: 0,
    lastCall: -Infinity,
    wakers: new Set(),
  };
  let runner;
  const run = async (args, timeout) => {
    runner ??= makeRunner({ exec, put, on });
    return sendWithRetries(await runner, args, timeout, settings, state);
  };
  return { settings, state, stats, cursors: new Map(), run };
}

/** One follow exec for the wanted files, parsed. */
async function ask(context, wanted, waitSeconds) {
  const budget = budgetFor(wanted.length);
  const { stdout } = await context.run(
    followArguments(context.state.root, waitSeconds, budget, wanted),
    waitSeconds + 10,
  );
  return parseFollowOutput(stdout);
}

function keepCursor(context, file, entry) {
  context.cursors.set(file, { offset: entry.next, windowStart: entry.first ?? entry.next });
}

/** Reads on from `entry` while the file has more to give, adding the turns and moving the file's offset. */
async function drainFile(context, file, entry, turns) {
  for (let current = entry; current.more;) {
    const next = await ask(context, [{ path: file, where: String(current.next) }], 0);
    current = next.files[0];
    if (!current) break;
    turns.push(...turnsOfLines(file, current.lines, context.stats));
    context.cursors.get(file).offset = current.next;
  }
}

/** Takes the files whose window held a line start, and gives up on those with none in the widest window. */
async function adoptWindows(context, outcome, turns) {
  for (const { file, entry } of outcome.opened) {
    keepCursor(context, file, entry);
    turns.push(...turnsOfLines(file, entry.lines, context.stats));
    await drainFile(context, file, entry, turns);
  }
  for (const { file, size } of outcome.skipped) context.cursors.set(file, { offset: size, windowStart: size });
}

/** The latest turns of the files, with a wider window for each file in which no line starts. */
async function openFiles(context, targets) {
  const { window, maximumOlderPage } = context.settings;
  const turns = [];
  let pending = targets;
  for (let width = window; pending.length > 0; width = Math.min(width * 2, maximumOlderPage)) {
    const parsed = await ask(
      context,
      pending.map((path) => ({ path, where: `tail:${width}` })),
      0,
    );
    const outcome = windowOutcome(pending, parsed, width, maximumOlderPage);
    await adoptWindows(context, outcome, turns);
    pending = outcome.widen;
  }
  return turns;
}

/** Opens the files added since the last look; nothing is delivered once the reader has closed. */
async function openFreshFiles(context, fresh) {
  const turns = await openFiles(context, fresh);
  return context.state.closed ? undefined : turns;
}

/** The answer of a waiting exec, or `undefined` when the reader is woken first. */
async function askOrInterrupted(context, wanted) {
  const call = ask(context, wanted, context.settings.seconds);
  call.catch(() => {});
  return Promise.race([call, interruption(context.state)]);
}

/** Moves each file's offset to where its answer ended and returns the turns of the lines it delivered. */
function adoptFollowed(context, files, outcome) {
  const turns = [];
  for (const entry of outcome.files) {
    const file = files[entry.index];
    context.cursors.get(file).offset = entry.next;
    turns.push(...turnsOfLines(file, entry.lines, context.stats));
  }
  for (const { index } of outcome.shrunk) context.cursors.delete(files[index]);
  return turns;
}

/** One waiting exec for the files' growth; `undefined` when the reader closed or its files changed meanwhile. */
async function waitOnce(context) {
  const { state, cursors, settings } = context;
  const generation = state.generation;
  const files = [...state.files];
  const wanted = files.map((path) => ({ path, where: String(cursors.get(path).offset) }));
  await pause(state.lastCall + settings.minGapMs - performance.now());
  if (superseded(state, generation)) return undefined;
  state.lastCall = performance.now();
  const outcome = await askOrInterrupted(context, wanted);
  if (outcome === undefined || superseded(state, generation)) return undefined;
  return adoptFollowed(context, files, outcome);
}

/** Waits until a turn arrives, opening the files that were added meanwhile; empty once the reader closed. */
async function followTurns(context) {
  const { state, cursors } = context;
  while (!state.closed) {
    const fresh = state.files.filter((file) => !cursors.has(file));
    const turns = fresh.length > 0 ? await openFreshFiles(context, fresh) : await waitOnce(context);
    if (turns && turns.length > 0) return turns;
  }
  return [];
}

/** The turns just before the earliest one the file showed, looking back further until a line starts. */
async function pageBack(context, file) {
  const cursor = context.cursors.get(file);
  if (!cursor) return [];
  const { olderPage, maximumOlderPage } = context.settings;
  for (let width = olderPage; cursor.windowStart > 0; width = Math.min(width * 2, maximumOlderPage)) {
    const parsed = await ask(context, [{ path: file, where: `before:${cursor.windowStart}:${width}` }], 0);
    const entry = parsed.files[0];
    if (entry?.first !== undefined) {
      cursor.windowStart = entry.first;
      return turnsOfLines(file, entry.lines, context.stats);
    }
    if (width >= maximumOlderPage) break;
  }
  return [];
}

/**
 * Builds a reader on a runner factory; the sh arm and the Rust arm differ only in the runner.
 *
 * @param {object} options - The harness's `{exec, put, files, on, stats}`, plus `root`, `seconds`, `retries`,
 *   `backoffMs`, `minGapMs` (the least time between the starts of two waiting execs), `window` (the bytes of the
 *   latest turns on open), `olderPage` and `maximumOlderPage` (the bytes a page looks back, doubling up to the
 *   maximum until a line starts in it).
 * @param {Function} makeRunner - The runner factory, `({exec, put, on}) => Promise<run>`.
 * @returns {{open: () => Promise<object[]>, follow: () => Promise<object[]>, page: (file: string) => Promise<object[]>,
 *   close: () => void, setFiles: (files: string[], root?: string) => void}} The reader.
 */
export function createFollowReader(options, makeRunner) {
  const context = createContext(options, makeRunner);
  const { state } = context;
  return {
    open: () => openFiles(context, state.files),
    follow: () => followTurns(context),
    page: (file) => pageBack(context, file),
    close() {
      state.closed = true;
      wake(state);
    },
    setFiles(files, root) {
      state.files = [...files];
      if (root !== undefined) state.root = root;
      state.generation += 1;
      wake(state);
    },
  };
}

/**
 * The sh/awk arm's reader.
 *
 * @param {object} options - See createFollowReader.
 * @returns {ReturnType<typeof createFollowReader>} The reader.
 */
export function createReader(options) {
  return createFollowReader(options, createRunner);
}
