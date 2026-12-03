/*
 *  Ported from microsoft/vscode, MIT License (license text: LICENSE-vscode.txt beside this file).
 *  Sources: src/vs/workbench/services/search/node/ripgrepTextSearchEngine.ts (rgErrorMsgForDisplay,
 *           buildRegexParseError, the limit of DEFAULT_MAX_SEARCH_RESULTS from
 *           src/vs/workbench/services/search/common/search.ts)
 *  Commit:  fce321f440ed16a9ba65a67c36f4102cdeb5902e
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *
 *  Differences from upstream: rg runs through the kernel Exec inside `sh -c` and its output comes back whole at
 *  exit, so stdout and stderr are capped by `head -c` instead of by killing the process after 20,000 results (rg
 *  stops writing when the pipe closes, and its own exit code is hidden behind `head`'s); the
 *  exclude-exception second run and the symlink-loop re-run are not ported.
 */
import { Buffer } from "buffer";
import type { Exec, Machine } from "../kernel/exec.ts";
import { getRgArgs } from "./rg-args.ts";
import type { SearchOptions, SearchQuery } from "./rg-args.ts";
import { parseRgOutput } from "./rg-parser.ts";
import type { LineMatch } from "./rg-parser.ts";

/** The submatches a search reads before it stops and says the results are truncated. */
export const MAX_RESULTS = 20_000;

/** Exec returns at most 8 MiB of stdout and stderr together; the pipes keep 7,000,000 bytes of stdout and 1,000,000 of stderr (VS Code keeps 1e6 of stderr). */
export const OUTPUT_CAP_BYTES = 7_000_000;
const STDERR_CAP_BYTES = 1_000_000;

/** Herdr's longest `exec` timeout, in ms; exec itself defaults to 30 s and VS Code has no limit. */
export const DEFAULT_TIMEOUT_MS = 600_000;

/** The matches of one file, in the order rg printed them. */
export type FileMatches = { path: string; matches: LineMatch[] };

/** What a search came to: the files with matches, a machine without rg, or a message to show. */
export type SearchOutcome =
  | { kind: "results"; files: FileMatches[]; truncated: boolean }
  | { kind: "no-rg" }
  | { kind: "error"; message: string };

const MISSING_RG = 127;

/** A string as one shell word, safe for any content: single quotes around it, each inner quote closed, escaped and reopened. */
const shellQuote = (value: string): string => `'${value.replace(/'/g, "'\\''")}'`;

const upperFirst = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** "Regex parse error" and the PCRE2 reason, the way VS Code shows an invalid regular expression. */
function regexParseError(lines: string[]): string {
  const pcre2 = lines.find(line => line.startsWith("PCRE2:"));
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
  if (lines.some(line => line.startsWith("regex parse error"))) return regexParseError(lines);
  const encoding = firstLine.match(/grep config error: unknown encoding: (.*)/);
  if (encoding) return `Unknown encoding: ${encoding[1]}`;
  if (firstLine.startsWith("error parsing glob") || firstLine.startsWith("the literal")) return upperFirst(firstLine);
  if (firstLine.startsWith("PCRE2: error compiling pattern")) return firstLine;
  return undefined;
}

/** Groups the matches by file, in the order the files first appear. */
function groupByFile(matches: LineMatch[]): FileMatches[] {
  const files = new Map<string, FileMatches>();
  for (const match of matches) {
    const file = files.get(match.path) ?? { path: match.path, matches: [] };
    file.matches.push(match);
    files.set(match.path, file);
  }
  return [...files.values()];
}

/**
 * Searches `root` on a machine with the system `rg`, as VS Code's text search does, and returns the matches grouped
 * by file. The command is `sh -c` with every user part single-quote escaped; the missing `rg` is found in the same
 * script, and stdout is cut at `OUTPUT_CAP_BYTES` and stderr at 1,000,000 bytes (the rest of stderr is drained so rg
 * is never cut off by it). When the stdout pipe closes rg stops writing; the exit code exec sees is `head`'s unless the rg check exits 127, so only 127 is read from it.
 *
 * @param exec - Runs the command.
 * @param root - The folder to search, also the working directory.
 * @param query - What to look for.
 * @param options - Globs, ignore files and symlinks.
 * @param on - The machine to run on; null for this one.
 * @param timeout - The time `exec` waits, in ms; `DEFAULT_TIMEOUT_MS` (Herdr's maximum) when not given.
 */
export async function runSearch(exec: Exec, root: string, query: SearchQuery, options: SearchOptions, on: Machine, timeout: number = DEFAULT_TIMEOUT_MS): Promise<SearchOutcome> {
  if (!query.pattern) return { kind: "results", files: [], truncated: false };
  try {
    const args = getRgArgs(query, options).map(shellQuote).join(" ");
    // rg's stdout goes to fd 3 (the outer pipe) and its stderr through its own capped pipe, drained after the cap
    const script = `command -v rg >/dev/null 2>&1 || exit ${MISSING_RG}; { rg ${args} 2>&1 1>&3 | { head -c ${STDERR_CAP_BYTES} 1>&2; cat >/dev/null; }; } 3>&1 | head -c ${OUTPUT_CAP_BYTES}`;
    const { code, stdout, stderr } = await exec("sh", ["-c", script], { cwd: root, on, timeout });
    if (code === MISSING_RG) return { kind: "no-rg" };
    if (stderr && !stdout) {
      const message = rgErrorMsgForDisplay(stderr);
      if (message !== undefined) return { kind: "error", message };
    }
    // Searching a regular expression gets longer previews, as in VS Code's search view
    const preview = { charsPerLine: query.isRegExp ? 10_000 : 1000 };
    const { matches, truncated } = parseRgOutput(stdout, root, MAX_RESULTS, preview);
    const cut = Buffer.from(stdout, "utf8").length >= OUTPUT_CAP_BYTES;
    return { kind: "results", files: groupByFile(matches), truncated: truncated || cut };
  } catch (error) {
    return { kind: "error", message: error instanceof Error ? error.message : String(error) };
  }
}
