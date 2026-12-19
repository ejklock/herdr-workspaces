// What each of Pi's tools did, as the port's views: an edit or a write is a change to a file, a bash call a command and
// its output, a read a read, a grep a search, and any other tool is other. A view is read from the call's input and, once
// the result arrives, from what Pi wrote with it: the result's text (a failed command's exit code is the last line of
// it) and, for an edit, the `diff` Pi keeps in the result's `details`. Every field is checked before it is used; one
// of the wrong shape leaves the view to the input, and a call that lacks what its view needs is other.
import type { DiffHunk, DiffLine, DiffOp, ElidedPart, TextPart, ToolResult, ToolView } from "../../port/conversation.ts";

type Fields = Readonly<Record<string, unknown>>;

/** A tool call as the view is read from it. */
export type ToolCall = { name: string; input: Fields };

/** What came back from a call: its result (null while it runs) and the diff Pi recorded for an edit. */
export type CallOutcome = { result: ToolResult | null; diff: string | undefined };

/** Pi's write tool shows the first ten lines of the file it wrote, then how many it left out. */
const WRITE_LINE_LIMIT = 10;

const OTHER: ToolView = { kind: "other" };

/** The line Pi's bash tool appends to the output of a command that exits with a code other than 0. */
const EXIT_STATUS = /(?:^|\n\n)Command exited with code (\d+)$/;

/** One line of Pi's diff after its mark: the line number padded to the width of the longest, a space, the text. */
const NUMBERED_LINE = /^ *(\d+) (.*)$/;

/** The line Pi's diff holds where it leaves unchanged lines out. */
const OMISSION = /^ +\.\.\.$/;

const DIFF_OPS: ReadonlyMap<string, DiffOp> = new Map([
  [" ", "context"],
  ["+", "add"],
  ["-", "remove"],
]);

const isFields = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);
const isWhole = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const nameOf = (value: unknown): string | undefined => (typeof value === "string" && value !== "" ? value : undefined);

const isElided = (value: unknown): value is ElidedPart =>
  isFields(value) && value.kind === "elided" && isWhole(value.line) && isWhole(value.start) && isWhole(value.end) && isWhole(value.bytes);

/** A string of a call's input, or the part the helper left out in its place; undefined for any other value. */
function partOf(value: unknown): TextPart | undefined {
  if (typeof value === "string") return { kind: "text", text: value };
  return isElided(value) ? value : undefined;
}

/** The lines of a text; the line break that ends the last line starts no line of its own. */
function linesOf(text: string): string[] {
  if (text === "") return [];
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

/** The lines of a part, each as a part of its own; a part the helper left out is one line. */
const partLines = (part: TextPart): TextPart[] => (part.kind === "text" ? linesOf(part.text).map(text => ({ kind: "text", text })) : [part]);

const diffLines = (op: DiffOp, part: TextPart): DiffLine[] => partLines(part).map(text => ({ op, text }));

const count = (hunks: readonly DiffHunk[], op: DiffOp): number => hunks.reduce((sum, hunk) => sum + hunk.lines.filter(line => line.op === op).length, 0);

function updateOf(path: string, hunks: readonly DiffHunk[]): ToolView {
  return { kind: "edit", path, change: "update", hunks, added: count(hunks, "add"), removed: count(hunks, "remove"), omitted: 0 };
}

/** A line of Pi's diff as a diff line with the number it carries; undefined for a line of no known shape. */
function numberedLine(line: string): { diff: DiffLine; number: number } | undefined {
  const op = DIFF_OPS.get(line.slice(0, 1));
  const numbered = NUMBERED_LINE.exec(line.slice(1));
  if (op === undefined || numbered === null) return undefined;
  return { diff: { op, text: { kind: "text", text: numbered[2] ?? "" } }, number: Number(numbered[1]) };
}

/** A hunk of Pi's diff while it is read: its lines and the numbers its first line has in the old and the new file. */
type OpenHunk = { lines: DiffLine[]; first: { op: DiffOp; number: number } | undefined };

/**
 * The hunk a run of Pi's diff lines makes. Pi numbers a removed line and an unchanged one by the file before the change
 * and an added line by the file after it, so the other number of the first line is that number moved by what the hunks
 * before it added and removed.
 */
function hunkOf(open: OpenHunk, shift: number): DiffHunk | undefined {
  if (open.first === undefined) return undefined;
  const { op, number } = open.first;
  const oldStart = op === "add" ? number - shift : number;
  const newStart = op === "add" ? number : number + shift;
  return { oldStart: oldStart >= 0 ? oldStart : null, newStart, lines: open.lines };
}

/**
 * The hunks of the diff Pi recorded for an edit, split where Pi left unchanged lines out.
 *
 * @param {string} diff - The `diff` of the result's details, as Pi wrote it.
 * @returns {DiffHunk[] | undefined} The hunks with their line numbers; undefined when the diff holds no line or any line
 *   is of no known shape, so the view reads the change from the input instead.
 */
function diffHunks(diff: string): DiffHunk[] | undefined {
  const hunks: DiffHunk[] = [];
  let open: OpenHunk = { lines: [], first: undefined };
  let shift = 0;
  const close = (): void => {
    const hunk = hunkOf(open, shift);
    if (hunk !== undefined) {
      hunks.push(hunk);
      shift += count([hunk], "add") - count([hunk], "remove");
    }
    open = { lines: [], first: undefined };
  };
  for (const text of diff.split("\n")) {
    if (OMISSION.test(text)) {
      close();
      continue;
    }
    const line = numberedLine(text);
    if (line === undefined) return undefined;
    open.first ??= { op: line.diff.op, number: line.number };
    open.lines.push(line.diff);
  }
  close();
  return hunks.length > 0 ? hunks : undefined;
}

/**
 * The diff Pi keeps with an edit's result.
 *
 * @param {unknown} details - The result's `details`, as written.
 * @returns {string | undefined} The `diff` text; undefined when the details are not an object or hold no text there
 *   (a diff the helper left out is no text), as a failed edit's do not.
 */
export function diffOf(details: unknown): string | undefined {
  return isFields(details) && typeof details.diff === "string" ? details.diff : undefined;
}

/** One replacement of an edit as a hunk: the old text's lines removed, then the new text's added. */
function replacementOf(edit: unknown): DiffHunk | undefined {
  if (!isFields(edit)) return undefined;
  const before = partOf(edit.oldText);
  const after = partOf(edit.newText);
  if (before === undefined || after === undefined) return undefined;
  return { oldStart: null, newStart: null, lines: [...diffLines("remove", before), ...diffLines("add", after)] };
}

/** The replacements of an edit call: its list of edits, or the old and new text it carries beside none. */
function replacementsOf(input: Fields): DiffHunk[] | undefined {
  const edits = Array.isArray(input.edits) ? input.edits : [input];
  const hunks = edits.map(replacementOf);
  return hunks.every(hunk => hunk !== undefined) && hunks.length > 0 ? hunks : undefined;
}

function editOf(input: Fields, { diff }: CallOutcome): ToolView {
  const path = nameOf(input.path);
  if (path === undefined) return OTHER;
  const hunks = (diff === undefined ? undefined : diffHunks(diff)) ?? replacementsOf(input);
  return hunks === undefined ? OTHER : updateOf(path, hunks);
}

/**
 * A write: the file's content as added lines from line 1, cut long. Pi's result does not say whether the file existed
 * before, so the change is a new file.
 */
function writeOf(input: Fields): ToolView {
  const path = nameOf(input.path);
  const content = partOf(input.content);
  if (path === undefined || content === undefined) return OTHER;
  const lines = diffLines("add", content);
  const shown = lines.slice(0, WRITE_LINE_LIMIT);
  const hunks = shown.length === 0 ? [] : [{ oldStart: null, newStart: 1, lines: shown }];
  return { kind: "edit", path, change: "create", hunks, added: lines.length, removed: 0, omitted: lines.length - shown.length };
}

/**
 * What a command printed and how it ended. Pi merges stdout and stderr in one text and, for a command that failed,
 * ends it with `Command exited with code N`; that line is the exit code and no part of the output.
 */
function outcomeOfCommand(result: ToolResult | null): { output: TextPart[]; exitCode: number | null } {
  if (result === null) return { output: [], exitCode: null };
  const body = [...result.body];
  const last = body.at(-1);
  const status = result.isError && last?.kind === "text" ? EXIT_STATUS.exec(last.text) : null;
  if (last?.kind !== "text" || status === null) return { output: body.flatMap(partLines), exitCode: null };
  body[body.length - 1] = { kind: "text", text: last.text.slice(0, status.index) };
  const code = Number(status[1]);
  return { output: body.flatMap(partLines), exitCode: Number.isSafeInteger(code) ? code : null };
}

function commandOf(input: Fields, { result }: CallOutcome): ToolView {
  const command = partOf(input.command);
  const missing = command === undefined || (command.kind === "text" && command.text === "");
  return missing ? OTHER : { kind: "command", command, ...outcomeOfCommand(result) };
}

function readOf(input: Fields): ToolView {
  const path = nameOf(input.path);
  return path === undefined ? OTHER : { kind: "read", path, detail: null };
}

function searchOf(input: Fields): ToolView {
  const pattern = nameOf(input.pattern);
  return pattern === undefined ? OTHER : { kind: "search", pattern, detail: null };
}

const VIEWS: ReadonlyMap<string, (input: Fields, outcome: CallOutcome) => ToolView> = new Map([
  ["edit", editOf],
  ["write", writeOf],
  ["bash", commandOf],
  ["read", readOf],
  ["grep", searchOf],
]);

/**
 * What one of Pi's tool calls did, as the port's view.
 *
 * @param {ToolCall} call - The tool's name and its input, with the parts the helper left out in their places.
 * @param {CallOutcome} outcome - The call's result (null while it runs) and the diff Pi recorded with an edit's result.
 * @returns {ToolView} The change, command, read or search the call made; other for a tool not listed here and for a
 *   call whose input lacks what its view needs. It never throws.
 */
export function toolViewOf(call: ToolCall, outcome: CallOutcome): ToolView {
  return VIEWS.get(call.name)?.(call.input, outcome) ?? OTHER;
}
