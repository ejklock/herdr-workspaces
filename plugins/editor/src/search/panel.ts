import { DEFAULT_SEARCH_OPTIONS } from "./rg-args.ts";
import type { SearchOptions, SearchQuery } from "./rg-args.ts";
import type { LineMatch } from "./rg-parser.ts";
import type { SearchOutcome } from "./run.ts";

/** What the panel shows: a search's outcome, or that the focused space has no folder to search. */
export type Shown = SearchOutcome | { kind: "no-folder" };

/** What to do with the fields: nothing to search, no folder to search in, or a search to run. */
export type Plan = { kind: "clear" } | { kind: "no-folder" } | { kind: "run"; request: SearchRequest };
import type { FileToShow } from "../kernel/diff-pane.ts";

/** What the panel's fields and toggles hold. */
export type SearchInputs = { pattern: string; matchCase: boolean; wholeWord: boolean; regex: boolean; include: string; exclude: string };

/** What `runSearch` is called with. */
export type SearchRequest = { query: SearchQuery; options: SearchOptions };

/** One row of the results list: a file with its match count, or one match line with its preview and the spans to highlight in it. */
export type PanelRow =
  | { kind: "file"; key: string; path: string; count: number; collapsed: boolean }
  | { kind: "match"; key: string; line: number; text: string; marks: { start: number; end: number }[] };

/** What a click does: fold or unfold a file, or show a file at a range. */
export type Click = { kind: "toggle"; path: string } | { kind: "show"; target: FileToShow };

/** The comma-separated globs of a field: trimmed, empty entries dropped. */
function globsOf(field: string): string[] {
  return field.split(",").map(glob => glob.trim()).filter(glob => glob !== "");
}

/**
 * The search to run for what the panel holds, as VS Code's search view builds it: the typed excludes join the default ones.
 *
 * @param {SearchInputs} inputs - The pattern, the three toggles and the two glob fields.
 * @returns {SearchRequest | undefined} The query and options, or undefined for an empty or whitespace-only pattern, which runs nothing.
 */
export function requestOf(inputs: SearchInputs): SearchRequest | undefined {
  if (inputs.pattern.trim() === "") return undefined;
  const query: SearchQuery = { pattern: inputs.pattern, isRegExp: inputs.regex, isCaseSensitive: inputs.matchCase, isWordMatch: inputs.wholeWord };
  const options: SearchOptions = { ...DEFAULT_SEARCH_OPTIONS, includes: globsOf(inputs.include), excludes: [...DEFAULT_SEARCH_OPTIONS.excludes, ...globsOf(inputs.exclude)] };
  return { query, options };
}

/**
 * What the panel does for its fields in the focused space: an empty pattern clears; a pattern with no folder reports it (and runs once a space with a folder is focused, since the fields still form a request); otherwise the search runs.
 *
 * @param {SearchInputs} inputs - The fields and toggles.
 * @param {string | undefined} folder - The focused space's folder, undefined when it has none.
 * @returns {Plan} The decision.
 */
export function planOf(inputs: SearchInputs, folder: string | undefined): Plan {
  const request = requestOf(inputs);
  if (request === undefined) return { kind: "clear" };
  return folder === undefined ? { kind: "no-folder" } : { kind: "run", request };
}

/** Numbers the runs of a changing request so only the latest one's reply is kept. */
export class Sequence {
  private latest = 0;

  /** Takes the next number; every reply carrying an earlier one is stale from now on. */
  begin(): number {
    this.latest += 1;
    return this.latest;
  }

  /** Whether a reply carrying `number` is still the latest run's. */
  accepts(number: number): boolean {
    return number === this.latest;
  }
}

type Entry = { path: string; matches: { key: string; match: LineMatch }[] };

/** The files of an outcome with their path relative to `folder` and a key for each match that does not change when another file folds. */
function entriesOf(outcome: Shown | undefined, folder: string): Entry[] {
  if (outcome?.kind !== "results") return [];
  const prefix = `${folder.replace(/\/+$/, "")}/`;
  return outcome.files.map(file => {
    const path = file.path.startsWith(prefix) ? file.path.slice(prefix.length) : file.path;
    return { path, matches: file.matches.map((match, index) => ({ key: `match:${path}:${index}`, match })) };
  });
}

const resultsIn = (matches: readonly { match: LineMatch }[]): number => matches.reduce((n, { match }) => n + match.ranges.length, 0);

/** The line to show for a match and the spans of it to highlight; a multiline match shows its first line and the spans are cut to it. */
function previewOf(match: LineMatch): { text: string; marks: { start: number; end: number }[] } {
  const text = match.previewText.split("\n")[0] ?? "";
  const marks = match.ranges.flatMap(({ preview }) => {
    if (preview.startLine !== 0) return [];
    return [{ start: preview.startColumn, end: preview.endLine === 0 ? preview.endColumn : text.length }];
  });
  return { text, marks };
}

/**
 * The list's rows: for each file a file row, then a row for each of its matches unless the file is collapsed.
 *
 * @param {Shown | undefined} outcome - What the search came to; anything but results gives no rows.
 * @param {string} folder - The folder searched, which the paths are shown relative to.
 * @param {ReadonlySet<string>} collapsed - The relative paths of the folded files.
 * @returns {PanelRow[]} The rows in display order.
 */
export function rowsOf(outcome: Shown | undefined, folder: string, collapsed: ReadonlySet<string>): PanelRow[] {
  return entriesOf(outcome, folder).flatMap(({ path, matches }): PanelRow[] => {
    const folded = collapsed.has(path);
    const file: PanelRow = { kind: "file", key: `file:${path}`, path, count: resultsIn(matches), collapsed: folded };
    if (folded) return [file];
    return [file, ...matches.map(({ key, match }): PanelRow => ({ kind: "match", key, line: (match.ranges[0]?.source.startLine ?? 0) + 1, ...previewOf(match) }))];
  });
}

/**
 * A preview line cut into the pieces to draw, the highlighted spans as hits. Spans are UTF-16 offsets; they are taken in order of start, cut to the text and to what an earlier span left, and an empty one is skipped.
 *
 * @param {string} text - The line.
 * @param {readonly { start: number; end: number }[]} marks - The spans to highlight, end exclusive.
 * @returns {{ text: string; hit: boolean }[]} The pieces in order; their texts join to the line.
 */
export function segmentsOf(text: string, marks: readonly { start: number; end: number }[]): { text: string; hit: boolean }[] {
  const pieces: { text: string; hit: boolean }[] = [];
  let cursor = 0;
  for (const mark of [...marks].sort((a, b) => a.start - b.start)) {
    const start = Math.max(mark.start, cursor), end = Math.min(mark.end, text.length);
    if (end <= start) continue;
    if (start > cursor) pieces.push({ text: text.slice(cursor, start), hit: false });
    pieces.push({ text: text.slice(start, end), hit: true });
    cursor = end;
  }
  if (cursor < text.length) pieces.push({ text: text.slice(cursor), hit: false });
  return pieces;
}

/** The summary line of the panel; undefined while nothing was searched. */
export function summaryOf(outcome: Shown | undefined): string | undefined {
  if (outcome === undefined) return undefined;
  if (outcome.kind === "no-folder") return "No folder";
  if (outcome.kind === "no-rg") return "ripgrep (rg) is not installed on this machine";
  if (outcome.kind === "error") return outcome.message;
  const count = outcome.files.reduce((n, file) => n + resultsIn(file.matches.map(match => ({ match }))), 0);
  if (count === 0) return "No results found";
  const found = `${count} ${count === 1 ? "result" : "results"} in ${outcome.files.length} ${outcome.files.length === 1 ? "file" : "files"}`;
  return outcome.truncated ? `${found}. Results are truncated` : found;
}

/** The collapsed set after a click on a file row: the file folded when it was open and open when it was folded; the given set stays as it was. */
export function toggled(collapsed: ReadonlySet<string>, path: string): Set<string> {
  const next = new Set(collapsed);
  if (!next.delete(path)) next.add(path);
  return next;
}

/**
 * What a click on a row's key does. A match shows its file in the diff pane at the match's first range, the file named as the diff pane reads it (relative to the folder).
 *
 * @param {Shown | undefined} outcome - The outcome the rows were made from.
 * @param {string} key - The key of the clicked row.
 * @param {{ root: string; on: string | null }} place - The folder searched and its machine, null for this one.
 * @returns {Click | undefined} The click's effect, or undefined for a key no row has.
 */
export function clickOf(outcome: Shown | undefined, key: string, place: { root: string; on: string | null }): Click | undefined {
  for (const { path, matches } of entriesOf(outcome, place.root)) {
    if (key === `file:${path}`) return { kind: "toggle", path };
    const found = matches.find(m => m.key === key);
    const range = found?.match.ranges[0]?.source;
    if (range) return { kind: "show", target: { kind: "at", root: place.root, path, on: place.on, line: range.startLine, column: range.startColumn, endLine: range.endLine, endColumn: range.endColumn } };
  }
  return undefined;
}
