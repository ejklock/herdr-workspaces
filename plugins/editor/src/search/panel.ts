import { DEFAULT_SEARCH_OPTIONS } from "./rg-args.ts";
import type { SearchOptions, SearchQuery } from "./rg-args.ts";
import type { LineMatch } from "./rg-parser.ts";
import type { FileMatches, SearchOutcome } from "./run.ts";
import type { FileToShow } from "../kernel/diff-pane.ts";

/** What the panel shows: a search's outcome, or that the focused space has no folder to search. */
export type Shown = SearchOutcome | { kind: "no-folder" };

/** What to do with the fields: nothing to search, no folder to search in, or a search to run. */
export type Plan = { kind: "clear" } | { kind: "no-folder" } | { kind: "run"; request: SearchRequest };

/** What the panel's fields and toggles hold. */
export type SearchInputs = { pattern: string; matchCase: boolean; wholeWord: boolean; regex: boolean; include: string; exclude: string };

/** What a `SearchRun` is built from. */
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

/** The number of submatches in lines of matches. */
const resultsIn = (matches: readonly LineMatch[]): number => matches.reduce((n, match) => n + match.ranges.length, 0);

/** The line to show for a match and the spans of it to highlight; a multiline match shows its first line and the spans are cut to it. */
function previewOf(match: LineMatch): { text: string; marks: { start: number; end: number }[] } {
  const text = match.previewText.split("\n")[0] ?? "";
  const marks = match.ranges.flatMap(({ preview }) => {
    if (preview.startLine !== 0) return [];
    return [{ start: preview.startColumn, end: preview.endLine === 0 ? preview.endColumn : text.length }];
  });
  return { text, marks };
}

/** What the rows hold of one file: its matches made into rows so far, their submatches, and where its file row sits. */
type FileState = { path: string; file: FileMatches; seen: number; count: number; fileRow: number };

/** What a row's key stands for: a file to fold (no match), or a match of a file. */
type Found = { path: string; match: LineMatch | undefined };

/**
 * The rows of a search's results, kept between renders. The same inputs give the same array. Results that grew since the
 * last call (the files array only gained matches in its last file and files after it, as a running search does) add the
 * rows of the new matches and replace the file row whose count changed, making row objects only for the new matches
 * (the list itself is copied, one reference per row, so the view sees a new array); any
 * other change (a new search, another folder, a fold) builds the rows again. A key resolves to its match through a
 * map filled as the rows are made, so a click scans nothing.
 */
export class RowsCache {
  private outcome: Shown | undefined;
  private folder: string | undefined;
  private collapsed: ReadonlySet<string> | undefined;
  private list: PanelRow[] = [];
  private files: FileState[] = [];
  private found = new Map<string, Found>();

  /**
   * The rows: for each file a file row, then a row for each of its matches unless the file is collapsed.
   *
   * @param {Shown | undefined} outcome - What the search came to; anything but results gives no rows.
   * @param {string} folder - The folder searched, which the paths are shown relative to.
   * @param {ReadonlySet<string>} collapsed - The relative paths of the folded files.
   * @returns {PanelRow[]} The rows in display order; the array of the last call when nothing changed.
   */
  rows(outcome: Shown | undefined, folder: string, collapsed: ReadonlySet<string>): PanelRow[] {
    if (outcome === this.outcome && folder === this.folder && collapsed === this.collapsed) return this.list;
    const files = outcome?.kind === "results" ? outcome.files : undefined;
    if (files === undefined || folder !== this.folder || collapsed !== this.collapsed || !this.continuedBy(files)) this.reset();
    this.outcome = outcome;
    this.folder = folder;
    this.collapsed = collapsed;
    if (files !== undefined) this.extend(files, folder, collapsed);
    return this.list;
  }

  /**
   * What a click on a row's key does. A match shows its file in the diff pane at the match's first range, the file named as the diff pane reads it (relative to the folder).
   *
   * @param {string} key - The key of the clicked row.
   * @param {{ root: string; on: string | null }} place - The folder searched and its machine, null for this one.
   * @returns {Click | undefined} The click's effect, or undefined for a key no row has.
   */
  click(key: string, place: { root: string; on: string | null }): Click | undefined {
    const found = this.found.get(key);
    if (found === undefined) return undefined;
    if (found.match === undefined) return { kind: "toggle", path: found.path };
    const range = found.match.ranges[0]?.source;
    if (range === undefined) return undefined;
    return { kind: "show", target: { kind: "at", root: place.root, path: found.path, on: place.on, line: range.startLine, column: range.startColumn, endLine: range.endLine, endColumn: range.endColumn } };
  }

  private reset(): void {
    this.list = [];
    this.files = [];
    this.found = new Map();
  }

  /** Whether `files` is what the rows were made from, grown: the same files, and the last one possibly with more matches. */
  private continuedBy(files: readonly FileMatches[]): boolean {
    const last = this.files[this.files.length - 1];
    return files.length >= this.files.length && (last === undefined || files[this.files.length - 1] === last.file);
  }

  /** Makes the rows of the matches and files that came after the ones already made. */
  private extend(files: readonly FileMatches[], folder: string, collapsed: ReadonlySet<string>): void {
    const prefix = `${folder.replace(/\/+$/, "")}/`;
    let rows: PanelRow[] | undefined;
    const edit = (): PanelRow[] => (rows ??= this.list.slice());
    for (let index = Math.max(this.files.length - 1, 0); index < files.length; index++) {
      const file = files[index]!;
      const state = this.files[index] ?? { path: file.path.startsWith(prefix) ? file.path.slice(prefix.length) : file.path, file, seen: 0, count: 0, fileRow: -1 };
      if (state.fileRow >= 0 && state.seen === file.matches.length) continue;
      const folded = collapsed.has(state.path);
      const added = this.newMatches(state, file, folded);
      const fileRow: PanelRow = { kind: "file", key: `file:${state.path}`, path: state.path, count: state.count, collapsed: folded };
      if (state.fileRow < 0) {
        this.found.set(fileRow.key, { path: state.path, match: undefined });
        this.files.push(state);
        state.fileRow = edit().push(fileRow) - 1;
      } else edit()[state.fileRow] = fileRow;
      edit().push(...added);
    }
    if (rows !== undefined) this.list = rows;
  }

  /**
   * Records the matches of a file that came after the ones already seen, counting them into its state.
   *
   * @param {FileState} state - What is known of the file so far; its count and seen grow.
   * @param {FileMatches} file - The file's matches so far.
   * @param {boolean} folded - Whether the file is collapsed, so its match rows are not shown.
   * @returns {PanelRow[]} The rows of the new matches, none when the file is folded.
   */
  private newMatches(state: FileState, file: FileMatches, folded: boolean): PanelRow[] {
    const added: PanelRow[] = [];
    for (let at = state.seen; at < file.matches.length; at++) {
      const match = file.matches[at]!;
      const key = `match:${state.path}:${at}`;
      this.found.set(key, { path: state.path, match });
      state.count += match.ranges.length;
      if (!folded) added.push({ kind: "match", key, line: (match.ranges[0]?.source.startLine ?? 0) + 1, ...previewOf(match) });
    }
    state.seen = file.matches.length;
    return added;
  }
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
  return new RowsCache().rows(outcome, folder, collapsed);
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
  const count = outcome.files.reduce((n, file) => n + resultsIn(file.matches), 0);
  if (count === 0) return outcome.running ? "Searching…" : "No results found";
  const found = `${plural(count, "result")} in ${plural(outcome.files.length, "file")}`;
  if (outcome.running) return `Searching… ${found}`;
  return outcome.truncated ? `${found}. Results are truncated` : found;
}

/** A count with its noun, the noun with an s unless the count is one. */
const plural = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? "" : "s"}`;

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
  const cache = new RowsCache();
  cache.rows(outcome, place.root, new Set());
  return cache.click(key, place);
}
