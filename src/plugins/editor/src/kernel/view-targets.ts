const COMMIT_ID = /^[0-9a-f]{7,64}$/i;

/** Whether a value is a commit id: 7 to 64 hex characters, so git can never read it as an option. */
export function isCommitId(value: unknown): value is string {
  return typeof value === "string" && COMMIT_ID.test(value);
}

/**
 * A file to show as a diff; a value written with no `kind` or with `kind: "diff"` reads as this.
 *
 * With no `commit` it is HEAD against the working tree. With a `commit` it is that commit's change to the file: against `parent`
 * (a merge's first parent), or against the empty tree when `parent` is absent (the root commit). `oldPath` names the file before a rename.
 */
export type DiffTarget = {
  kind?: undefined;
  root: string;
  path: string;
  on: string | null;
  seq: number;
  commit?: string;
  parent?: string;
  oldPath?: string;
};

/** A file to show read-only with a range marked: 0-based lines, UTF-16 columns, the end column exclusive. */
export type AtTarget = {
  kind: "at";
  root: string;
  path: string;
  on: string | null;
  seq: number;
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
};

/** A span of a file: 0-based lines, UTF-16 columns, the end column exclusive. */
export type MatchRange = { startLine: number; startColumn: number; endLine: number; endColumn: number };

/** The search a replace preview comes from, as the search panel ran it. */
export type ReplaceQuery = { pattern: string; isRegExp: boolean; isCaseSensitive: boolean; isWordMatch: boolean };

/** A file to show as itself against itself with a search's replacements applied; `focus` indexes the match the view centres on. */
export type ReplaceTarget = {
  kind: "replace";
  root: string;
  path: string;
  on: string | null;
  seq: number;
  query: ReplaceQuery;
  replace: string;
  preserveCase: boolean;
  matches: MatchRange[];
  /** The text the search found for each range, with LF line breaks; the preview refuses a file whose text at a range differs. */
  texts: string[];
  focus: number;
};

/** What the diff pane shows: the target a writer left in a shared slot or in props. */
export type ViewTarget = DiffTarget | AtTarget | ReplaceTarget;
const isPosition = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0;

type Range = Pick<AtTarget, "line" | "column" | "endLine" | "endColumn">;

/** The range in a record, or undefined when a position is not a non-negative integer or the end is before the start. */
function rangeOf({ line, column, endLine, endColumn }: Record<string, unknown>): Range | undefined {
  if (!isPosition(line) || !isPosition(column) || !isPosition(endLine) || !isPosition(endColumn)) return undefined;
  if (endLine < line || (endLine === line && endColumn < column)) return undefined;
  return { line, column, endLine, endColumn };
}

type Subject = Pick<DiffTarget, "root" | "path" | "on" | "seq">;

/** The file, machine and sequence number in a record, or undefined when the file or the sequence is not valid; a machine that is not a string is this one. */
function subjectOf({ root, path, on, seq }: Record<string, unknown>): Subject | undefined {
  if (typeof root !== "string" || typeof path !== "string" || typeof seq !== "number" || !Number.isFinite(seq))
    return undefined;
  return { root, path, on: typeof on === "string" ? on : null, seq };
}

/** The diff target in a record: the plain one without a `commit`, else one that names a valid commit, an optional valid parent and an optional old path; any other value is undefined. */
function diffTargetOf({ commit, parent, oldPath }: Record<string, unknown>, subject: Subject): DiffTarget | undefined {
  if (commit === undefined) return subject;
  if (!isCommitId(commit) || (parent !== undefined && !isCommitId(parent))) return undefined;
  if (oldPath !== undefined && (typeof oldPath !== "string" || oldPath === "")) return undefined;
  return {
    ...subject,
    commit,
    ...(parent === undefined ? {} : { parent }),
    ...(oldPath === undefined ? {} : { oldPath }),
  };
}

/** The first 7 characters of the commit a diff target shows, for a header to name it; undefined for a working-tree diff, a place target, a replace target and no target. */
export function shortCommitOf(target: ViewTarget | undefined): string | undefined {
  return target !== undefined && target.kind === undefined ? target.commit?.slice(0, 7) : undefined;
}

/** The target in a shared slot or in props, or undefined when the value is not one. */
export function parseViewTarget(value: unknown): ViewTarget | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const record = value as Record<string, unknown>;
  const subject = subjectOf(record);
  if (!subject) return undefined;
  if (record["kind"] === undefined || record["kind"] === "diff") return diffTargetOf(record, subject);
  if (record["kind"] === "replace") return replaceTargetOf(record, subject);
  const range = record["kind"] === "at" ? rangeOf(record) : undefined;
  return range && { kind: "at", ...subject, ...range };
}

/** The search in a value, or undefined when the pattern is not a string or a flag is not a boolean. */
function queryOf(value: unknown): ReplaceQuery | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { pattern, isRegExp, isCaseSensitive, isWordMatch } = value as Record<string, unknown>;
  if (
    typeof pattern !== "string" ||
    typeof isRegExp !== "boolean" ||
    typeof isCaseSensitive !== "boolean" ||
    typeof isWordMatch !== "boolean"
  )
    return undefined;
  return { pattern, isRegExp, isCaseSensitive, isWordMatch };
}

/** The ranges in a value: a non-empty list in which each range is valid. */
function matchesOf(value: unknown): MatchRange[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  const matches: MatchRange[] = [];
  for (const item of value as unknown[]) {
    if (typeof item !== "object" || item === null) return undefined;
    const { startLine, startColumn, endLine, endColumn } = item as Record<string, unknown>;
    const range = rangeOf({ line: startLine, column: startColumn, endLine, endColumn });
    if (!range) return undefined;
    matches.push({
      startLine: range.line,
      startColumn: range.column,
      endLine: range.endLine,
      endColumn: range.endColumn,
    });
  }
  return matches;
}

/** The replace target in a record, or undefined when the search, the replace string, a flag, the ranges or the focus is not valid. */
function replaceTargetOf(record: Record<string, unknown>, subject: Subject): ReplaceTarget | undefined {
  const query = queryOf(record["query"]);
  const matches = matchesOf(record["matches"]);
  const texts = matches && textsOf(record["texts"], matches.length);
  const { replace, preserveCase, focus } = record;
  if (!query || !matches || !texts || typeof replace !== "string" || typeof preserveCase !== "boolean")
    return undefined;
  if (typeof focus !== "number" || !isIndexOf(focus, matches.length)) return undefined;
  return { kind: "replace", ...subject, query, replace, preserveCase, matches, texts, focus };
}

/** The strings in a value that holds exactly `count` of them, or undefined. */
function textsOf(value: unknown, count: number): string[] | undefined {
  if (!Array.isArray(value) || value.length !== count) return undefined;
  return value.every((text): text is string => typeof text === "string") ? value : undefined;
}

const isIndexOf = (value: number, count: number): boolean => Number.isInteger(value) && value >= 0 && value < count;

/** The shared key of the diff pane's target map, which the changes list and the search panel write and the diff pane reads. */
export const TARGETS_KEY = "editor-diff.targets";

/** The key the same map was stored under before the rename; read only while the new key holds nothing, never written. */
export const EARLIER_TARGETS_KEY = "my-diff.targets";
