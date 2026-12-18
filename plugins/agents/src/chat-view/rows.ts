// The rows a chat view draws from a conversation's turns, whatever the agent: the port's turns in, plain rows out. It
// knows no gpui and no agent, so what is drawn can be tested as data.
import type { Body, ImageReference, NoticeItem, ToolCallItem, ToolResult, Turn, TurnItem } from "../port/conversation.ts";

/** What the person wrote: a bubble with the text and each image attached, in the order attached. */
export type PersonRow = { kind: "person"; id: string; text: string; images: readonly ImageReference[] };

/** What the agent said, as Markdown. */
export type AgentTextRow = { kind: "agent-text"; id: string; markdown: string };

/** A tool call's outcome as drawn: its text (cut when long), whether it failed and each image it returned. */
export type ToolResultRow = { text: string; failed: boolean; images: readonly ImageReference[] };

/** One call in a group: its input as indented JSON; `result` is undefined while the call runs. */
export type ToolCallRow = { id: string; name: string; input: string; result: ToolResultRow | undefined };

/** Consecutive tool calls as one row: "3 tools", the names, and each call for when the row is opened. */
export type ToolGroupRow = {
  kind: "tool-group";
  id: string;
  title: string;
  names: string;
  running: boolean;
  failed: boolean;
  defaultOpen: boolean;
  calls: readonly ToolCallRow[];
};

/** Something that happened to the conversation that is neither speech nor a tool call, drawn as one muted line. */
export type NoticeRow = { kind: "notice"; id: string; text: string };

/** The work of a finished turn behind one row, closed by default. */
export type WorkedRow = { kind: "worked"; id: string; label: string; defaultOpen: false; rows: readonly FoldedRow[] };

export type FoldedRow = AgentTextRow | ToolGroupRow | NoticeRow;
export type ChatRow = PersonRow | AgentTextRow | ToolGroupRow | WorkedRow | NoticeRow;

/** The rows of one turn, named by the turn's id. */
export type TurnRows = { id: string; rows: readonly ChatRow[] };
export type ChatRows = readonly TurnRows[];

/** A string value of a tool's input longer than this is cut. */
const INPUT_VALUE_LIMIT = 200;

/** A tool result's text longer than this is cut. */
const RESULT_LIMIT = 4000;

const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;
const KIB = 1024;
const MIB = KIB * KIB;

const NOTICE_TEXT = { compaction: "Conversation compacted", interrupted: "Interrupted" } as const;

/**
 * A size as a person reads it.
 *
 * @param {number} bytes - A number of bytes.
 * @returns {string} Bytes under 1 KiB, else whole KB under 1 MiB, else MB with a tenth when it is not whole.
 */
function sizeOf(bytes: number): string {
  if (bytes < KIB) return `${bytes} B`;
  if (bytes < MIB) return `${Math.max(1, Math.round(bytes / KIB))} KB`;
  return `${Math.round((bytes / MIB) * 10) / 10} MB`;
}

const leftOut = (bytes: number): string => `[${sizeOf(bytes)} left out]`;

/**
 * An image in words, for a place that cannot draw it.
 *
 * @param {ImageReference} image - The image's reference.
 * @returns {string} Its media type and its size, as in "image/png, 12 KB".
 */
export const imageLabel = (image: ImageReference): string => `${image.mediaType}, ${sizeOf(image.bytes)}`;

/**
 * How long a turn worked.
 *
 * @param {number} milliseconds - The time from the person's message to the turn's last line.
 * @returns {string} Seconds under a minute ("59 s"), minutes and seconds under an hour ("1 min 1 s"), hours and
 *   minutes from an hour ("1 h 2 min"); a part that is zero is left out, except for "0 s"; a negative time is "0 s".
 */
export function formatDuration(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  const minutes = Math.floor(seconds / SECONDS_PER_MINUTE);
  const parts: string[] = [];
  if (minutes >= MINUTES_PER_HOUR) {
    const hours = Math.floor(minutes / MINUTES_PER_HOUR);
    parts.push(`${hours} h`);
    if (minutes % MINUTES_PER_HOUR > 0) parts.push(`${minutes % MINUTES_PER_HOUR} min`);
  } else if (minutes > 0) {
    parts.push(`${minutes} min`);
    if (seconds % SECONDS_PER_MINUTE > 0) parts.push(`${seconds % SECONDS_PER_MINUTE} s`);
  } else {
    parts.push(`${seconds} s`);
  }
  return parts.join(" ");
}

/** The text of a body, with a note where a part was left out. */
function textOf(body: Body): string {
  return body.map(part => (part.kind === "text" ? part.text : leftOut(part.bytes))).join("");
}

/** The text cut to `limit` characters, with how many were cut. */
function cut(value: string, limit: number): string {
  return value.length <= limit ? value : `${value.slice(0, limit)}… ${value.length - limit} more characters`;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const isLeftOut = (value: unknown): value is { kind: "elided"; bytes: number } =>
  isRecord(value) && value["kind"] === "elided" && typeof value["bytes"] === "number";

/** A tool input with each long string cut and each part left out replaced by a note of its size. */
function previewOf(value: unknown): unknown {
  if (typeof value === "string") return cut(value, INPUT_VALUE_LIMIT);
  if (Array.isArray(value)) return value.map(previewOf);
  if (isLeftOut(value)) return leftOut(value.bytes);
  if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, previewOf(inner)]));
  return value;
}

function resultRow(result: ToolResult): ToolResultRow {
  return { text: cut(textOf(result.body), RESULT_LIMIT), failed: result.isError, images: result.images };
}

function callRow(call: ToolCallItem): ToolCallRow {
  return { id: call.id, name: call.name, input: JSON.stringify(previewOf(call.input), null, 2), result: call.result === null ? undefined : resultRow(call.result) };
}

function groupRow(calls: readonly ToolCallItem[], defaultOpen: boolean): ToolGroupRow {
  const names = [...new Set(calls.map(call => call.name))].join(", ");
  const first = calls[0];
  return {
    kind: "tool-group",
    id: `${first?.id ?? ""}#group`,
    title: `${calls.length} ${calls.length === 1 ? "tool" : "tools"}`,
    names,
    running: calls.some(call => call.result === null),
    failed: calls.some(call => call.result?.isError === true),
    defaultOpen,
    calls: calls.map(callRow),
  };
}

function noticeRow(item: NoticeItem): NoticeRow {
  return { kind: "notice", id: item.id, text: item.text.trim() === "" ? NOTICE_TEXT[item.reason] : item.text };
}

/** The items after the person's message as rows, the calls that follow one another gathered into one group. */
function entriesOf(items: readonly TurnItem[], groupsOpen: boolean): FoldedRow[] {
  const entries: FoldedRow[] = [];
  let calls: ToolCallItem[] = [];
  const flush = (): void => {
    if (calls.length > 0) entries.push(groupRow(calls, groupsOpen));
    calls = [];
  };
  for (const item of items) {
    if (item.kind === "tool-call") {
      calls.push(item);
      continue;
    }
    flush();
    if (item.kind === "agent-text") entries.push({ kind: "agent-text", id: item.id, markdown: textOf(item.body) });
    else if (item.kind === "notice") entries.push(noticeRow(item));
  }
  flush();
  return entries;
}

function workedRow(turn: Turn, id: string, folded: readonly FoldedRow[]): WorkedRow {
  const label = turn.startedAt === null || turn.endedAt === null ? "Worked" : `Worked for ${formatDuration(turn.endedAt - turn.startedAt)}`;
  return { kind: "worked", id: `${id}#worked`, label, defaultOpen: false, rows: folded };
}

/**
 * Where a finished turn's work ends: before its last text, or, when it said nothing, after its last tool group. What
 * follows stays visible.
 */
function foldEnd(entries: readonly FoldedRow[]): number {
  const text = lastIndexOf(entries, entry => entry.kind === "agent-text");
  return text >= 0 ? text : lastIndexOf(entries, entry => entry.kind !== "notice") + 1;
}

/** The index of the last entry the test accepts; -1 when none. */
function lastIndexOf(entries: readonly FoldedRow[], accepts: (entry: FoldedRow) => boolean): number {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry !== undefined && accepts(entry)) return index;
  }
  return -1;
}

function turnRows(turn: Turn): TurnRows {
  const [first, ...later] = turn.items;
  const person = first?.kind === "person" ? first : undefined;
  const entries = entriesOf(person === undefined ? turn.items : later, !turn.finished);
  const rows: ChatRow[] = [];
  if (person !== undefined) rows.push({ kind: "person", id: person.id, text: textOf(person.body), images: person.images });
  if (!turn.finished) return { id: turn.id, rows: [...rows, ...entries] };
  const end = foldEnd(entries);
  if (end > 0) rows.push(workedRow(turn, person?.id ?? turn.id, entries.slice(0, end)));
  return { id: turn.id, rows: [...rows, ...entries.slice(end)] };
}

const bodyLength = (body: Body): number => body.reduce((sum, part) => sum + (part.kind === "text" ? part.text.length : part.bytes + 1_000_000), 0);

/**
 * What can change how a turn is drawn, in a short string: the port makes new turn objects each time a line arrives, so
 * a turn is recognized by this and not by identity. A call's input is complete when it is written, so only its id counts.
 */
function signatureOf(turn: Turn): string {
  const parts = [turn.finished ? "done" : "open", String(turn.startedAt), String(turn.endedAt)];
  for (const item of turn.items) {
    switch (item.kind) {
      case "person":
        parts.push(`p${item.id}:${bodyLength(item.body)}:${item.images.length}`);
        break;
      case "agent-text":
        parts.push(`a${item.id}:${bodyLength(item.body)}`);
        break;
      case "tool-call":
        parts.push(`c${item.callId}:${item.result === null ? "-" : `${bodyLength(item.result.body)}:${item.result.isError}:${item.result.images.length}`}`);
        break;
      case "notice":
        parts.push(`n${item.id}:${item.text.length}`);
        break;
    }
  }
  return parts.join("|");
}

/**
 * Turns the conversation's turns into rows. It gives the same rows back for the same array of turns, and for a turn
 * that did not change when the array is another one, so a caller that draws by the rows' identity does work only for
 * the turns that changed.
 */
export class ConversationRows {
  private turns: readonly Turn[] | undefined;
  private rows: ChatRows = [];
  private readonly known = new Map<string, { signature: string; rows: TurnRows }>();

  /**
   * @param {readonly Turn[]} turns - The conversation's turns, as the port gave them.
   * @returns {ChatRows} One entry per turn: the person's bubble, a "Worked for" row folding a finished turn's work,
   *   the agent's text and the groups of tool calls. The same object as the last call's when `turns` is the same
   *   array, so a caller can tell that nothing changed.
   */
  of(turns: readonly Turn[]): ChatRows {
    if (turns === this.turns) return this.rows;
    const kept = new Map<string, { signature: string; rows: TurnRows }>();
    this.rows = turns.map(turn => {
      const signature = signatureOf(turn);
      const before = this.known.get(turn.id);
      const entry = before?.signature === signature ? before : { signature, rows: turnRows(turn) };
      kept.set(turn.id, entry);
      return entry.rows;
    });
    this.known.clear();
    for (const [id, entry] of kept) this.known.set(id, entry);
    this.turns = turns;
    return this.rows;
  }
}

/** Which rows the person opened or closed, by row id, so a redraw that adds lines keeps them. */
export class Disclosure {
  private readonly chosen = new Map<string, boolean>();

  /** Whether the row shows its content: the person's choice, else the row's own default. */
  isOpen(row: { id: string; defaultOpen: boolean }): boolean {
    return this.chosen.get(row.id) ?? row.defaultOpen;
  }

  /** Opens a closed row and closes an open one. */
  toggle(row: { id: string; defaultOpen: boolean }): void {
    this.chosen.set(row.id, !this.isOpen(row));
  }
}
