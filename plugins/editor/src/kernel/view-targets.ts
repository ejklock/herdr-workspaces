/** A file to show as a diff of HEAD against the working tree; a value written with no `kind` or with `kind: "diff"` reads as this. */
export type DiffTarget = { kind?: undefined; root: string; path: string; on: string | null; seq: number };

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

/** What the diff pane shows: the target a writer left in a shared slot or in props. */
export type ViewTarget = DiffTarget | AtTarget;

const isPosition = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;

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
  if (typeof root !== "string" || typeof path !== "string" || typeof seq !== "number" || !Number.isFinite(seq)) return undefined;
  return { root, path, on: typeof on === "string" ? on : null, seq };
}

/** The target in a shared slot or in props, or undefined when the value is not one. */
export function parseViewTarget(value: unknown): ViewTarget | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const record = value as Record<string, unknown>;
  const subject = subjectOf(record);
  if (!subject || record["kind"] === undefined || record["kind"] === "diff") return subject;
  const range = record["kind"] === "at" ? rangeOf(record) : undefined;
  return range && { kind: "at", ...subject, ...range };
}

/** The shared key of the diff pane's target map, which the changes list and the search panel write and the diff pane reads. */
export const TARGETS_KEY = "editor-diff.targets";

/** The key the same map was stored under before the rename; read only while the new key holds nothing, never written. */
export const EARLIER_TARGETS_KEY = "my-diff.targets";
