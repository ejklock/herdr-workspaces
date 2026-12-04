import { machineToReach } from "../kernel/machines.ts";
import { applyReplacements, ReplacePattern, resolveReplacement, type Replacement, type SearchQuery } from "../kernel/replace.ts";
import { parseUnsaved } from "../kernel/unsaved.ts";
import type { RangePair } from "./rg-parser.ts";

/** Message shown when replace is requested in a remote space, where disk writes are unavailable. */
export const REMOTE_UNSUPPORTED = "Cannot replace files on another machine";

/** One file and the search submatches within it to replace. */
export type FileToReplace = {
  fullPath: string;
  path: string;
  ranges: readonly RangePair[];
};

/** Minimal file read/write and path-resolution ports injected by the view or a test harness. */
export type ReplacePorts = {
  readTextFile: (path: string, options?: { on?: string | null }) => Promise<string | null>;
  writeTextFile: (path: string, text: string, expected: string | null) => Promise<null>;
  resolvePath?: ((path: string) => Promise<string>) | undefined;
};

/** Minimal open-pane record read from `panes()`. */
export type OpenPane = { pane: string; mod?: string | undefined };

/** Inputs for replacing matches across one or more files. */
export type ReplaceRunInput = {
  files: readonly FileToReplace[];
  query: SearchQuery;
  replace: string;
  preserveCase: boolean;
  on: string | null;
  local?: ReadonlySet<string> | undefined;
  unsaved: ReadonlySet<string>;
};

/** A file that could not be replaced and the reason why. */
export type ReplaceFailure = { path: string; reason: string };

/** Outcome of a replace run across files. */
export type ReplaceSummary =
  | { kind: "remote"; message: string }
  | { kind: "error"; message: string }
  | { kind: "done"; occurrences: number; files: number; skippedUnsaved: string[]; failed: ReplaceFailure[] };

const plural = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? "" : "s"}`;

const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function normalizePath(path: string): string {
  const collapsed = path.replace(/\/+/g, "/");
  return collapsed.length > 1 && collapsed.endsWith("/") ? collapsed.slice(0, -1) : collapsed;
}

async function resolveTarget(ports: Pick<ReplacePorts, "resolvePath">, rawPath: string): Promise<string> {
  if (ports.resolvePath === undefined) return rawPath;
  try {
    const resolved = await ports.resolvePath(rawPath);
    return resolved === "" ? rawPath : normalizePath(resolved);
  } catch {
    return rawPath;
  }
}

async function buildUnsavedSet(ports: ReplacePorts, unsaved: ReadonlySet<string>): Promise<Set<string>> {
  const set = new Set<string>();
  for (const entry of unsaved) {
    const normalized = normalizePath(entry);
    set.add(normalized);
    if (ports.resolvePath !== undefined) set.add(await resolveTarget(ports, normalized));
  }
  return set;
}

function splitLines(text: string): string[] {
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

function buildPattern(replace: string, query: SearchQuery): { ok: true; pattern: ReplacePattern } | { ok: false; message: string } {
  try {
    return { ok: true, pattern: new ReplacePattern(replace, query) };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

function replaceInDiskText(diskText: string, ranges: readonly RangePair[], pattern: ReplacePattern, preserveCase: boolean) {
  const lines = splitLines(diskText);
  const replacements: Replacement[] = ranges.map(pair => {
    const context = lines.slice(pair.source.startLine, pair.source.endLine + 1).join("\n");
    return {
      range: pair.source,
      expected: pair.text,
      replacement: resolveReplacement(pattern, preserveCase, pair.text, context),
    };
  });
  return applyReplacements(diskText, replacements);
}

async function readLocalText(ports: ReplacePorts, fullPath: string): Promise<{ ok: true; text: string } | { ok: false; reason: string }> {
  let diskText: string | null;
  try {
    diskText = await ports.readTextFile(fullPath, { on: null });
  } catch (error) {
    return { ok: false, reason: errorMessage(error) };
  }
  if (diskText === null) return { ok: false, reason: "unreadable or missing" };
  if (diskText.includes("\0")) return { ok: false, reason: "binary file" };
  return { ok: true, text: diskText };
}

type ReplaceFileContext = {
  ports: ReplacePorts;
  pattern: ReplacePattern;
  preserveCase: boolean;
  unsaved: ReadonlySet<string>;
  /** Resolved target paths already handled in this run; a later row resolving to one is a duplicate. */
  handled: Set<string>;
};

type FileOutcome = { kind: "replaced" } | { kind: "unsaved" } | { kind: "duplicate" } | { kind: "failed"; reason: string };

async function replaceOneFile(ctx: ReplaceFileContext, file: FileToReplace): Promise<FileOutcome> {
  const rawPath = normalizePath(file.fullPath);
  if (ctx.unsaved.has(rawPath)) return { kind: "unsaved" };
  const targetPath = await resolveTarget(ctx.ports, rawPath);
  if (ctx.unsaved.has(targetPath)) return { kind: "unsaved" };
  if (ctx.handled.has(targetPath)) return { kind: "duplicate" };
  ctx.handled.add(targetPath);
  const read = await readLocalText(ctx.ports, targetPath);
  if (!read.ok) return { kind: "failed", reason: read.reason };
  const applied = replaceInDiskText(read.text, file.ranges, ctx.pattern, ctx.preserveCase);
  if (!applied.ok) return { kind: "failed", reason: "changed since search" };
  try {
    await ctx.ports.writeTextFile(targetPath, applied.text, read.text);
    return { kind: "replaced" };
  } catch (error) {
    return { kind: "failed", reason: errorMessage(error) };
  }
}

/**
 * Full paths of unsaved files currently open in live editor panes on the target machine.
 *
 * @param {unknown} unsavedValue - Raw value read from `shared(UNSAVED_KEY)`.
 * @param {readonly OpenPane[]} openPanes - Open panes from `panes()`.
 * @param {string | null} on - Target machine name, or `null` for this computer.
 * @param {ReadonlySet<string>} [local] - Local `sh -c` machine names from `localMachines`.
 * @returns {Set<string>} Normalized full file paths that must be skipped during replace.
 */
export function unsavedPathsOf(unsavedValue: unknown, openPanes: readonly OpenPane[], on: string | null, local: ReadonlySet<string> = new Set()): Set<string> {
  const parsed = parseUnsaved(unsavedValue);
  const livePanes = new Set(openPanes.filter(p => p.mod === undefined || p.mod === "editor").map(p => p.pane));
  const targetMachine = machineToReach(on, local);
  const paths = new Set<string>();
  for (const [pane, entry] of Object.entries(parsed)) {
    if (livePanes.has(pane) && machineToReach(entry.on, local) === targetMachine) paths.add(normalizePath(entry.path));
  }
  return paths;
}

/**
 * Confirmation prompt text shown before replacing across all search results.
 *
 * @param {number} occurrences - Total submatch occurrences to replace.
 * @param {number} files - Number of files containing matches.
 * @param {string} replace - Replacement string as typed by the user.
 * @returns {string} Human-readable confirmation question.
 */
export function replaceConfirmPrompt(occurrences: number, files: number, replace: string): string {
  return `Replace ${plural(occurrences, "occurrence")} across ${plural(files, "file")} with '${replace}'?`;
}

/**
 * Counts the occurrences and files a replace run over `rows` writes, a file reached through several rows once.
 *
 * @param {Pick<ReplacePorts, "resolvePath">} ports - Optional path-resolution port, as the run uses it.
 * @param {readonly FileToReplace[]} rows - Search rows in the order the run replaces them.
 * @returns {Promise<{ occurrences: number; files: number }>} Occurrences and distinct resolved files.
 */
export async function replaceAllCounts(ports: Pick<ReplacePorts, "resolvePath">, rows: readonly FileToReplace[]): Promise<{ occurrences: number; files: number }> {
  const seen = new Set<string>();
  let occurrences = 0;
  for (const file of rows) {
    if (file.ranges.length === 0) continue;
    const target = await resolveTarget(ports, normalizePath(file.fullPath));
    if (seen.has(target)) continue;
    seen.add(target);
    occurrences += file.ranges.length;
  }
  return { occurrences, files: seen.size };
}

/**
 * Replaces each row in order and tallies the outcomes; a row resolving to an already handled file adds nothing.
 *
 * @param {ReplaceFileContext} ctx - Ports, pattern, unsaved set and handled targets for this run.
 * @param {readonly FileToReplace[]} rows - Search rows to replace.
 * @returns {Promise<ReplaceSummary>} Counts, skipped unsaved paths and failures.
 */
async function runReplace(ctx: ReplaceFileContext, rows: readonly FileToReplace[]): Promise<ReplaceSummary> {
  const tally = { occurrences: 0, files: 0, skippedUnsaved: [] as string[], failed: [] as ReplaceFailure[] };
  for (const file of rows) {
    if (file.ranges.length > 0) tallyOutcome(tally, file, await replaceOneFile(ctx, file));
  }
  return { kind: "done", ...tally };
}

function tallyOutcome(tally: { occurrences: number; files: number; skippedUnsaved: string[]; failed: ReplaceFailure[] }, file: FileToReplace, result: FileOutcome): void {
  if (result.kind === "unsaved") tally.skippedUnsaved.push(file.path);
  else if (result.kind === "failed") tally.failed.push({ path: file.path, reason: result.reason });
  else if (result.kind === "replaced") {
    tally.files += 1;
    tally.occurrences += file.ranges.length;
  }
}

/**
 * Replaces the given match ranges across files through injected read/write and path-resolution ports.
 *
 * @param {ReplacePorts} ports - File read, compare-and-swap write, and optional path-resolution ports.
 * @param {ReplaceRunInput} input - Target files, query, replacement options, machine and unsaved set.
 * @returns {Promise<ReplaceSummary>} Summary of replaced counts, skipped unsaved paths and failures.
 */
export async function replaceFiles(ports: ReplacePorts, input: ReplaceRunInput): Promise<ReplaceSummary> {
  if (machineToReach(input.on, input.local ?? new Set()) !== null) {
    return { kind: "remote", message: REMOTE_UNSUPPORTED };
  }
  const built = buildPattern(input.replace, input.query);
  if (!built.ok) return { kind: "error", message: built.message };

  const unsaved = await buildUnsavedSet(ports, input.unsaved);
  const ctx: ReplaceFileContext = { ports, pattern: built.pattern, preserveCase: input.preserveCase, unsaved, handled: new Set() };
  return runReplace(ctx, input.files);
}

/**
 * Formats a single-line status note describing what a replace run changed, skipped or could not write.
 *
 * @param {ReplaceSummary} summary - Outcome returned by `replaceFiles`.
 * @returns {string} Note text for the panel status line.
 */
export function replaceSummaryNote(summary: ReplaceSummary): string {
  if (summary.kind !== "done") return summary.message;
  const parts = [summary.files > 0 ? `Replaced ${plural(summary.occurrences, "occurrence")} across ${plural(summary.files, "file")}` : "No files replaced"];
  if (summary.skippedUnsaved.length > 0) parts.push(`skipped unsaved: ${summary.skippedUnsaved.join(", ")}`);
  if (summary.failed.length > 0) parts.push(`failed: ${summary.failed.map(f => `${f.path} (${f.reason})`).join(", ")}`);
  return parts.join("; ");
}
