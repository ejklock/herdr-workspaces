/*
 *  Ported from microsoft/vscode, MIT License (license text: LICENSE-vscode.txt beside this file).
 *  Sources: src/vs/workbench/services/search/node/ripgrepTextSearchEngine.ts (rgErrorMsgForDisplay,
 *           buildRegexParseError, the limit of DEFAULT_MAX_SEARCH_RESULTS from
 *           src/vs/workbench/services/search/common/search.ts)
 *  Commit:  fce321f440ed16a9ba65a67c36f4102cdeb5902e
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *
 *  Differences from upstream: the kernel Exec returns a command's output only when it exits and cannot cancel it,
 *  so rg runs detached in its own process group, writing to files in a scratch folder, and the output is read from
 *  the byte offset already consumed about every 100 ms; the search ends by killing that group at 20,000 results,
 *  7,000,000 bytes, a newer query or a close, where upstream kills the child it streams from; the
 *  exclude-exception second run and the symlink-loop re-run are not ported.
 */
import type { Exec, Machine } from "../kernel/exec.ts";
import { getRgArgs } from "./rg-args.ts";
import type { SearchOptions, SearchQuery } from "./rg-args.ts";
import { RgParser } from "./rg-parser.ts";
import type { LineMatch } from "./rg-parser.ts";

/** The submatches a search reads before it stops and says the results are truncated. */
export const MAX_RESULTS = 20_000;

/** The bytes of rg's output a search reads before it stops and says the results are truncated. */
export const OUTPUT_CAP_BYTES = 7_000_000;

/** The bytes of rg's output one poll reads, and the bytes of its stderr kept (VS Code keeps 1e6 of stderr). */
export const POLL_BYTES = 1_000_000;
const STDERR_CAP_BYTES = 1_000_000;

/** How long to wait between two polls of a running search, in ms. */
export const POLL_INTERVAL_MS = 100;

/** How long `exec` waits for the start, a poll or a stop, in ms; each only reads or writes a few files. */
const EXEC_TIMEOUT_MS = 30_000;

/** The matches of one file, in the order rg printed them. */
export type FileMatches = { path: string; matches: LineMatch[] };

/**
 * What a search came to so far: the files with matches (`running` while rg still searches), a machine without rg,
 * or a message to show. `files` of a running search grows in place; each poll that changes anything gives a new outcome.
 */
export type SearchOutcome =
  | { kind: "results"; files: FileMatches[]; truncated: boolean; running?: boolean }
  | { kind: "no-rg" }
  | { kind: "error"; message: string };

/** What to search for: the query and the options rg's arguments are built from. */
export type SearchSpec = { query: SearchQuery; options: SearchOptions };

/** Where to search: the folder, which is also the working directory, and the machine; null for this one. */
export type SearchPlace = { root: string; on: Machine };

/** A started rg: the id of its process group (of its process alone when no group could be made) and its scratch folder. */
export type Job = { pid: number; dir: string; grouped: boolean };

const MISSING_RG = 127;

/** What a poll answers with after rg's stderr: the output read, which follows it. */
const POLL_MARK = "herdr-search-poll-end";

/** A string as one shell word, safe for any content: single quotes around it, each inner quote closed, escaped and reopened. */
const shellQuote = (value: string): string => `'${value.replace(/'/g, "'\\''")}'`;

const upperFirst = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** "Regex parse error" and the PCRE2 reason, the way VS Code shows an invalid regular expression. */
function regexParseError(lines: string[]): string {
  const pcre2 = lines.find((line) => line.startsWith("PCRE2:"));
  const reason = pcre2?.replace("PCRE2:", "").split(":")[1];
  return reason === undefined ? "Regex parse error" : `Regex parse error:${reason}`;
}

/**
 * The message to show for what rg printed on stderr, or undefined when it is only a warning: rg prints stderr for
 * files it could not read too, and only a fatal error should fail the search. rg 15 starts the first line with `rg: `.
 */
function rgErrorMsgForDisplay(stderr: string): string | undefined {
  const lines = stderr.split("\n");
  const firstLine = (lines[0] ?? "").trim().replace(/^rg: /, "");
  if (lines.some((line) => line.startsWith("regex parse error"))) return regexParseError(lines);
  const encoding = firstLine.match(/grep config error: unknown encoding: (.*)/);
  if (encoding) return `Unknown encoding: ${encoding[1]}`;
  if (firstLine.startsWith("error parsing glob") || firstLine.startsWith("the literal")) return upperFirst(firstLine);
  if (firstLine.startsWith("PCRE2: error compiling pattern")) return firstLine;
  return undefined;
}

/**
 * The bytes of rg's output kept on disk: the byte limit plus one poll's read, so the poller always reaches the limit
 * through complete lines, and a search nothing polls any more (the mod was reloaded, which does not close the panel)
 * ends by itself with a bounded file.
 */
const OUT_FILE_CAP_BYTES = OUTPUT_CAP_BYTES + POLL_BYTES;

/**
 * What runs in the background for rg: the scratch folder is its first argument, rg's own the rest. rg writes its
 * stdout straight to `out` under `ulimit -f`, so a write past `OUT_FILE_CAP_BYTES` fails and rg ends; a pipe through
 * `head` would hold the output back where `head` buffers (busybox). SIGXFSZ is ignored, so the failed write is an error
 * rg exits on, not a signal whose default action dumps core into the searched folder. The limit counts POSIX 512-byte
 * blocks, as dash, busybox and bash do when started as `sh`, which is how the runner always starts. rg's process id
 * goes to `pid` (so a stop reaches rg when no process group could be made), its exit code to `code` (written whole,
 * then renamed into place), and its stderr through a pipe that keeps the first bytes in `err` and drains the rest, so
 * rg is never cut off by it.
 */
const RUNNER = `dir=$1; shift; { trap '' XFSZ; ulimit -f ${Math.ceil(OUT_FILE_CAP_BYTES / 512)} 2>/dev/null; rg "$@" >"$dir/out" & echo $! >"$dir/pid"; wait $!; echo $? >"$dir/code.tmp"; mv "$dir/code.tmp" "$dir/code"; } 2>&1 | { head -c ${STDERR_CAP_BYTES} >"$dir/err"; cat >/dev/null; }`;

/**
 * The `sh -c` script that starts a search and returns at once, printing the process group id, the scratch folder and
 * `group` or `single`. It exits 127 when rg is missing. The runner gets a process group of its own, whose id is its
 * process id, through `setsid` (which needs no terminal), else perl's `setpgrp`, else the shell's job control, which
 * needs a terminal in some shells and so is used only when `ps` confirms the group; failing all three it runs in
 * the shell's group and only the runner, its children, their children and rg can be stopped, by their ids. The user's own scratch folders older than a day, left by
 * a crash, are removed.
 */
function startScript(args: string[]): string {
  const run = `sh -c "$runner" sh "$dir" ${args.map(shellQuote).join(" ")} >/dev/null 2>&1 </dev/null &`;
  return [
    `command -v rg >/dev/null 2>&1 || exit ${MISSING_RG}`,
    `base="\${TMPDIR:-/tmp}"; base="\${base%/}"`,
    `find "$base/" -maxdepth 1 -type d -name 'herdr-search-*' -user "$(id -u)" -mtime +0 -exec rm -rf {} + >/dev/null 2>&1`,
    `dir=$(umask 077; mktemp -d "$base/herdr-search-XXXXXX") || exit 1`,
    `runner=${shellQuote(RUNNER)}`,
    `kind=single`,
    `if command -v setsid >/dev/null 2>&1; then`,
    `  setsid ${run}`,
    `  kind=group`,
    `elif command -v perl >/dev/null 2>&1; then`,
    `  perl -e 'setpgrp(0, 0); exec @ARGV' ${run}`,
    `  kind=group`,
    `else`,
    `  set -m 2>/dev/null`,
    `  ${run}`,
    `  if [ "$(ps -o pgid= -p $! 2>/dev/null | tr -d ' ')" = "$!" ]; then kind=group; fi`,
    `fi`,
    `echo $!; echo "$dir"; echo "$kind"`,
  ].join("\n");
}

/** The job a start script printed, or undefined for anything else. */
function parseStart(stdout: string): Job | undefined {
  const [pid = "", dir = "", kind = ""] = stdout.split("\n");
  if (
    !/^\d+$/.test(pid) ||
    !/^\/(?:[^\n]*\/)?herdr-search-[A-Za-z0-9]+$/.test(dir) ||
    (kind !== "group" && kind !== "single")
  )
    return undefined;
  return { pid: Number(pid), dir, grouped: kind === "group" };
}

/**
 * The script of one poll. It reads rg's exit code first, so an exit reported with the output is the whole output;
 * then prints `<state> <more>` (`R` running, `E<code>` ended, `G` the scratch folder is gone; `more` is 1 when output
 * beyond what this poll reads exists), rg's stderr when it ended, a line holding `POLL_MARK`, and the bytes of `out` from `offset`.
 */
function pollScript(dir: string, offset: number): string {
  const d = shellQuote(dir);
  return [
    `d=${d}`,
    `if [ ! -d "$d" ]; then echo "G 0"; exit 0; fi`,
    `state=R; if [ -f "$d/code" ]; then state="E$(cat "$d/code")"; fi`,
    `set -- $(wc -c <"$d/out" 2>/dev/null); size=\${1:-0}`,
    `more=0; if [ "$size" -gt ${offset + POLL_BYTES} ]; then more=1; fi`,
    `echo "$state $more"`,
    `if [ "$state" != R ]; then head -c ${STDERR_CAP_BYTES} "$d/err" 2>/dev/null; fi`,
    `printf '\\n%s\\n' ${shellQuote(POLL_MARK)}`,
    `tail -c +${offset + 1} "$d/out" 2>/dev/null | head -c ${POLL_BYTES}`,
    `exit 0`,
  ].join("\n");
}

/** What one poll found: rg's state, whether more output waits beyond this read, rg's stderr when it ended, and the output read. */
type Poll = { state: "running" | "gone" | { code: number }; more: boolean; stderr: string; chunk: string };

/** The reply of a poll script. */
function parsePoll(stdout: string): Poll {
  const headerEnd = stdout.indexOf("\n");
  const [word = "", more = "0"] = stdout.slice(0, headerEnd).split(" ");
  const marker = `\n${POLL_MARK}\n`;
  const at = stdout.indexOf(marker, headerEnd + 1);
  const stderr = at < 0 ? "" : stdout.slice(headerEnd + 1, at);
  const chunk = at < 0 ? "" : stdout.slice(at + marker.length);
  const state = word === "R" ? "running" : word === "G" ? "gone" : { code: Number(word.slice(1)) };
  return { state, more: more === "1", stderr, chunk };
}

/**
 * The script that stops a search: kills its process group, or with no group the runner's own children, then theirs,
 * found in one read of the process table (the subshells of its pipeline outlive the runner and would write `code` once
 * rg is killed, so they go first; a rename of `code` they already started would land in the folder as it is removed),
 * then the runner, then rg by its id (what rg itself started is then not reached), then removes the scratch folder; a
 * process or folder already gone is no failure.
 */
function stopScript(job: Job, kill: boolean): string {
  const lines = [];
  if (kill && job.grouped) lines.push(`kill -KILL -${job.pid} >/dev/null 2>&1`);
  if (kill && !job.grouped)
    lines.push(
      `t=$(ps -A -o pid= -o ppid= 2>/dev/null); k=$(echo "$t" | while read p pp; do [ "$pp" = ${job.pid} ] && echo "$p"; done); k=$(echo $k)`,
      `[ -z "$k" ] || kill -KILL $k >/dev/null 2>&1`,
      `echo "$t" | while read p pp; do case " $k " in *" $pp "*) kill -KILL "$p" >/dev/null 2>&1;; esac; done`,
      `kill -KILL ${job.pid} >/dev/null 2>&1`,
      `[ -f ${shellQuote(`${job.dir}/code`)} ] || { p=$(cat ${shellQuote(`${job.dir}/pid`)} 2>/dev/null) && kill -KILL "$p" >/dev/null 2>&1; }`,
    );
  lines.push(`rm -rf ${shellQuote(job.dir)} >/dev/null 2>&1`, `exit 0`);
  return lines.join("\n");
}

/** Whether an outcome is a search still running. */
export const isRunning = (outcome: SearchOutcome): boolean => outcome.kind === "results" && outcome.running === true;

/**
 * One search through rg on a machine, as VS Code's text search runs it, shown while it runs: `start` launches rg
 * detached and returns at once, `poll` reads what rg wrote since the last poll and returns everything found so far,
 * `stop` kills rg and removes its files. Every command is `sh -c` with every user part single-quote escaped.
 * A search ends by itself when rg ends, at 20,000 results, at 7,000,000 bytes of output or on an error; `stop` ends it
 * at any time, also while `start` is still waiting for the machine.
 */
export class SearchRun {
  private readonly exec: Exec;
  private readonly place: SearchPlace;
  private readonly spec: SearchSpec;
  private launched: Job | undefined;
  private readonly parser: RgParser;
  private readonly files: FileMatches[] = [];
  private readonly byPath = new Map<string, FileMatches>();
  private offset = 0;
  private outcome: SearchOutcome = { kind: "results", files: this.files, truncated: false, running: true };
  private stopped = false;
  private releasing: Promise<void> | undefined;

  /**
   * @param {Exec} exec - Runs the commands.
   * @param {SearchPlace} place - The folder to search, also the working directory, and its machine.
   * @param {SearchSpec} spec - What to look for, and the globs, ignore files and symlinks.
   */
  constructor(exec: Exec, place: SearchPlace, spec: SearchSpec) {
    this.exec = exec;
    this.place = place;
    this.spec = spec;
    // Searching a regular expression gets longer previews, as in VS Code's search view
    this.parser = new RgParser(place.root, MAX_RESULTS, { charsPerLine: spec.query.isRegExp ? 10_000 : 1000 });
  }

  /** The started rg, undefined until `start` has the machine's answer. */
  get job(): Job | undefined {
    return this.launched;
  }

  private run(script: string): ReturnType<Exec> {
    return this.exec("sh", ["-c", script], { cwd: this.place.root, on: this.place.on, timeout: EXEC_TIMEOUT_MS });
  }

  /** Kills rg when `kill` and removes its files, once; a second call waits for the first. A failure of either is no error. */
  private release(kill: boolean): Promise<void> {
    if (this.releasing !== undefined) return this.releasing;
    const job = this.launched;
    if (job === undefined) return Promise.resolve();
    this.releasing = this.run(stopScript(job, kill)).then(
      () => undefined,
      () => undefined,
    );
    return this.releasing;
  }

  private finish(outcome: SearchOutcome): SearchOutcome {
    this.outcome = outcome;
    return outcome;
  }

  private failed(error: unknown): SearchOutcome {
    return this.finish({ kind: "error", message: error instanceof Error ? error.message : String(error) });
  }

  /**
   * Starts rg on the machine and returns at once, with no results yet.
   *
   * @returns {Promise<SearchOutcome>} Running with no files; ended with no files for an empty pattern; `no-rg` on a machine without rg; an error with its message when the arguments or the machine fail.
   */
  async start(): Promise<SearchOutcome> {
    if (!this.spec.query.pattern || this.stopped)
      return this.finish({ kind: "results", files: this.files, truncated: false, running: false });
    try {
      const args = getRgArgs(this.spec.query, this.spec.options);
      const { code, stdout, stderr } = await this.run(startScript(args));
      if (code === MISSING_RG) return this.finish({ kind: "no-rg" });
      this.launched = parseStart(stdout);
      if (this.launched === undefined) return this.failed(new Error(stderr.trim() || "the search could not start"));
      if (this.stopped) await this.release(true);
      return this.outcome;
    } catch (error) {
      return this.failed(error);
    }
  }

  /**
   * Reads the output rg wrote since the last poll and adds its matches to the results.
   *
   * @returns {Promise<SearchOutcome>} Everything found so far: still running, or ended when rg ended, the limit was reached, or the search failed; the same outcome when nothing changed.
   */
  async poll(): Promise<SearchOutcome> {
    if (this.launched === undefined || this.releasing !== undefined || !isRunning(this.outcome)) return this.outcome;
    try {
      const { stdout } = await this.run(pollScript(this.launched.dir, this.offset));
      if (this.stopped) return this.outcome;
      return await this.take(parsePoll(stdout));
    } catch (error) {
      await this.release(true);
      return this.failed(error);
    }
  }

  /** Adds the matches of a poll and ends the search when rg ended or a limit was reached. */
  private async take(poll: Poll): Promise<SearchOutcome> {
    if (poll.state === "gone") return this.failed(new Error("the search stopped before it ended"));
    const { matches, consumed } = this.parser.feed(poll.chunk);
    this.offset += consumed;
    this.add(matches);
    const cut = this.parser.truncated || this.offset >= OUTPUT_CAP_BYTES || (consumed === 0 && poll.more);
    if (cut) {
      // rg that already ended has no group left to kill, and its id may belong to another process by now
      await this.release(poll.state === "running");
      return this.finish({ kind: "results", files: this.files, truncated: true, running: false });
    }
    if (poll.state === "running" || poll.more)
      return matches.length === 0
        ? this.outcome
        : this.finish({ kind: "results", files: this.files, truncated: false, running: true });
    await this.release(false);
    return this.ended(poll);
  }

  /** The outcome once rg ended on its own and its whole output was read: rg's error when it wrote nothing, else the results, truncated when the output ended inside a line (rg was cut off). */
  private ended(poll: Poll): SearchOutcome {
    if (this.offset === 0 && poll.chunk === "") {
      const message = rgErrorMsgForDisplay(poll.stderr);
      if (message !== undefined) return this.finish({ kind: "error", message });
    }
    const unread = poll.chunk.slice(poll.chunk.lastIndexOf("\n") + 1).trim() !== "";
    return this.finish({ kind: "results", files: this.files, truncated: unread, running: false });
  }

  /** Puts matches in their file, in the order the files first appear. */
  private add(matches: LineMatch[]): void {
    for (const match of matches) {
      let file = this.byPath.get(match.path);
      if (file === undefined) {
        file = { path: match.path, matches: [] };
        this.byPath.set(match.path, file);
        this.files.push(file);
      }
      file.matches.push(match);
    }
  }

  /** Stops the search now: kills rg and what it started and removes its files; the results so far stay. Stopping twice, or after the search ended, does nothing more. */
  async stop(): Promise<void> {
    this.stopped = true;
    await this.release(true);
  }
}
