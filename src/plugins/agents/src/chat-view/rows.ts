// The rows a chat view draws from a conversation's turns, whatever the agent: the port's turns in, plain rows out. It
// knows no gpui and no agent, so what is drawn can be tested as data.
import type {
  AgentView,
  Body,
  CommandView,
  DeniedView,
  DiffHunk,
  DiffOp,
  EditView,
  ImageReference,
  NoticeItem,
  PlanView,
  QuestionsView,
  TextPart,
  ToolCallItem,
  ToolResult,
  Turn,
  TurnItem,
} from "@herdr-ade/agent-port";
import type { ToolCallsShown } from "#kernel/options.ts";
import { changedWords, type Segment } from "./word-diff.ts";

/** What the person wrote: a bubble with the text and each image attached, in the order attached. */
export type PersonRow = { kind: "person"; id: string; text: string; images: readonly ImageReference[] };

/** What the agent said, as Markdown. */
export type AgentTextRow = { kind: "agent-text"; id: string; markdown: string };

/** A tool call's outcome as drawn: its text (cut when long), whether it failed and each image it returned. */
export type ToolResultRow = { text: string; failed: boolean; images: readonly ImageReference[] };

/**
 * What a call in a group shows, by what it did: a command with its first lines of output, the rest behind a count, and
 * its exit status when it ended with one; a read (its file's name after its folder) or a search (its pattern, no
 * folder) as one line with its detail; any other call as its input in indented JSON.
 */
export type CallContent =
  | {
      kind: "command";
      command: string;
      head: readonly string[];
      more: number;
      rest: string;
      status: string | undefined;
    }
  | { kind: "line"; folder: string; target: string; detail: string | undefined }
  | { kind: "input"; input: string };

/** One call in a group; `result` is undefined while the call runs. */
export type ToolCallRow = { id: string; name: string; content: CallContent; result: ToolResultRow | undefined };

const NO_OUTPUT = "(No output)";

/** What stands for a result with no text: a line saying so, unless it holds an image, which is drawn under the call. */
const emptyLines = (result: ToolResultRow): string[] => (result.images.length > 0 ? [] : [NO_OUTPUT]);

/**
 * The lines drawn under a call for its result text.
 *
 * @param {ToolResultRow} result - The call's outcome.
 * @returns {string[]} The text's lines; "(No output)" for a result with neither text nor an image; none for one that
 *   holds only an image.
 */
export function callResultLines(result: ToolResultRow): string[] {
  return result.text === "" ? emptyLines(result) : result.text.split("\n");
}

/**
 * The lines drawn under a command for its output.
 *
 * @param {Extract<CallContent, { kind: "command" }>} content - The command's first lines and the rest.
 * @param {ToolResultRow} result - The call's outcome.
 * @param {boolean} open - Whether the rest of the lines shows.
 * @returns {string[]} The first lines, or all of them when open; "(No output)" for a command with neither output nor an
 *   image; none for one that holds only an image.
 */
export function commandOutputLines(
  content: Extract<CallContent, { kind: "command" }>,
  result: ToolResultRow,
  open: boolean,
): string[] {
  if (content.head.length === 0) return emptyLines(result);
  return open ? [...content.head, ...content.rest.split("\n")] : [...content.head];
}

/**
 * One line of a change as drawn: its number in the file (the new file's for an added line, the old one's for a kept or
 * removed line; undefined when the change gives none), its numbers in the old and the new file for a look with two
 * gutters (an added line has no old number, a removed one no new number), and its text in segments, the words that
 * differ from its paired line marked.
 */
export type DiffLineRow = {
  op: DiffOp;
  number: number | undefined;
  oldNumber: number | undefined;
  newNumber: number | undefined;
  segments: readonly Segment[];
};

/**
 * A call that changed a file, drawn open where it occurred: "Update <folder>/<file>", the lines added and removed, and
 * the hunks' lines. `head` is the hunks cut to their first lines, drawn until the person asks for the `more` lines after
 * them, when `hunks` is drawn whole; the `omitted` lines of a made file are not held at all. `result` is undefined
 * while the call runs.
 */
export type EditRow = {
  kind: "edit";
  id: string;
  name: string;
  title: "Update" | "Create";
  folder: string;
  file: string;
  added: number;
  removed: number;
  head: readonly (readonly DiffLineRow[])[];
  more: number;
  hunks: readonly (readonly DiffLineRow[])[];
  omitted: number;
  result: ToolResultRow | undefined;
};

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

/**
 * A sub-agent the turn started, drawn as a live row of its own: its type, its task, its state, and once it ended what it
 * reported. `callId` names it to the chat, which adds what the sub-agent does now from its own transcript.
 */
export type SubAgentRow = Omit<AgentView, "kind" | "agentId"> & { kind: "sub-agent"; id: string; callId: string };

/**
 * What the agent asked of the person, as one line of its own: its questions (named while they wait, each with its answer
 * once answered, "Skipped" for one answered with nothing), its plan (by its title) or a call the person denied (the tool
 * and its command or file). It never shows the call's input.
 */
export type RequestRow = {
  kind: "request";
  id: string;
  request: "questions" | "plan" | "permission";
  title: string;
  detail: string | undefined;
  state: QuestionsView["state"] | PlanView["state"] | "denied";
  answers: readonly { label: string; answer: string }[];
};

/** Something that happened to the conversation that is neither speech nor a tool call, drawn as one muted line. */
export type NoticeRow = { kind: "notice"; id: string; text: string };

/** The work of a finished turn behind one row, closed by default. */
export type WorkedRow = { kind: "worked"; id: string; label: string; defaultOpen: false; rows: readonly FoldedRow[] };

export type FoldedRow = AgentTextRow | ToolGroupRow | EditRow | NoticeRow | SubAgentRow | RequestRow;
export type ChatRow =
  | PersonRow
  | AgentTextRow
  | ToolGroupRow
  | EditRow
  | WorkedRow
  | NoticeRow
  | SubAgentRow
  | RequestRow;

/** The rows of one turn, named by the turn's id. */
export type TurnRows = { id: string; rows: readonly ChatRow[] };
export type ChatRows = readonly TurnRows[];

/** A string value of a tool's input longer than this is cut. */
const INPUT_VALUE_LIMIT = 200;

/** A tool result's text longer than this is cut. */
const RESULT_LIMIT = 4000;

/** The lines of a command's output shown before the count of the rest, as the agent's terminal shows them. */
const OUTPUT_HEAD_LINES = 4;

/** The lines of a change shown open before the count of the rest. */
const EDIT_OPEN_LINES = 40;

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
  return body.map((part) => (part.kind === "text" ? part.text : leftOut(part.bytes))).join("");
}

/** The text cut to `limit` characters, with how many were cut. */
function cut(value: string, limit: number): string {
  return value.length <= limit ? value : `${value.slice(0, limit)}… ${value.length - limit} more characters`;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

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

const partText = (part: TextPart): string => (part.kind === "text" ? part.text : leftOut(part.bytes));

/** A command's first lines of output that hold something, and the rest of them behind their count. */
function commandContent(view: CommandView): CallContent {
  const lines = view.output.map(partText).filter((line) => line.trim() !== "");
  const rest = lines.slice(OUTPUT_HEAD_LINES);
  return {
    kind: "command",
    command: partText(view.command),
    head: lines.slice(0, OUTPUT_HEAD_LINES),
    more: rest.length,
    rest: cut(rest.join("\n"), RESULT_LIMIT),
    status: view.exitCode === null ? undefined : `exit ${view.exitCode}`,
  };
}

/** The last folder of a file's path, with its slash ("" for a file with none), and the file's name. */
function fileParts(path: string): { folder: string; file: string } {
  const parts = path.split("/").filter((part) => part !== "");
  const folder = parts.at(-2);
  return { folder: folder === undefined ? "" : `${folder}/`, file: parts.at(-1) ?? "" };
}

function contentOf(call: ToolCallItem): CallContent {
  const { view } = call;
  switch (view.kind) {
    case "command":
      return commandContent(view);
    case "read": {
      const { folder, file } = fileParts(view.path);
      return { kind: "line", folder, target: file, detail: view.detail ?? undefined };
    }
    case "search":
      return { kind: "line", folder: "", target: view.pattern, detail: view.detail ?? undefined };
    default:
      return { kind: "input", input: JSON.stringify(previewOf(call.input), null, 2) };
  }
}

function callRow(call: ToolCallItem): ToolCallRow {
  return {
    id: call.id,
    name: call.name,
    content: contentOf(call),
    result: call.result === null ? undefined : resultRow(call.result),
  };
}

/** A hunk's lines numbered as the file counts them and split into their changed and unchanged words. */
function hunkRows(hunk: DiffHunk): DiffLineRow[] {
  const segments = changedWords(hunk.lines.map((line) => ({ op: line.op, text: partText(line.text) })));
  let before = hunk.oldStart ?? undefined;
  let after = hunk.newStart ?? undefined;
  return hunk.lines.map((line, index) => {
    const oldNumber = line.op === "add" ? undefined : before;
    const newNumber = line.op === "remove" ? undefined : after;
    if (oldNumber !== undefined) before = oldNumber + 1;
    if (newNumber !== undefined) after = newNumber + 1;
    return {
      op: line.op,
      number: line.op === "add" ? newNumber : oldNumber,
      oldNumber,
      newNumber,
      segments: segments[index] ?? [],
    };
  });
}

/** The hunks cut to their first `limit` lines in all, a hunk with none left out. */
function headOf(hunks: readonly (readonly DiffLineRow[])[], limit: number): (readonly DiffLineRow[])[] {
  const head: (readonly DiffLineRow[])[] = [];
  let left = limit;
  for (const hunk of hunks) {
    if (left <= 0) break;
    head.push(hunk.slice(0, left));
    left -= hunk.length;
  }
  return head;
}

function editRow(call: ToolCallItem, view: EditView): EditRow {
  const hunks = view.hunks.map(hunkRows);
  const lines = hunks.reduce((sum, hunk) => sum + hunk.length, 0);
  return {
    kind: "edit",
    id: call.id,
    name: call.name,
    title: view.change === "create" ? "Create" : "Update",
    ...fileParts(view.path),
    added: view.added,
    removed: view.removed,
    head: lines > EDIT_OPEN_LINES ? headOf(hunks, EDIT_OPEN_LINES) : hunks,
    more: Math.max(0, lines - EDIT_OPEN_LINES),
    hunks,
    omitted: view.omitted,
    result: call.result === null ? undefined : resultRow(call.result),
  };
}

function groupRow(calls: readonly ToolCallItem[], defaultOpen: boolean): ToolGroupRow {
  const names = [...new Set(calls.map((call) => call.name))].join(", ");
  const first = calls[0];
  return {
    kind: "tool-group",
    id: `${first?.id ?? ""}#group`,
    title: `${calls.length} ${calls.length === 1 ? "tool" : "tools"}`,
    names,
    running: calls.some((call) => call.result === null),
    failed: calls.some((call) => call.result?.isError === true),
    defaultOpen,
    calls: calls.map(callRow),
  };
}

function noticeRow(item: NoticeItem): NoticeRow {
  return { kind: "notice", id: item.id, text: item.text.trim() === "" ? NOTICE_TEXT[item.reason] : item.text };
}

/** The views of calls that stand on their own rather than join the group of the calls around them. */
const SOLO_VIEWS: ReadonlySet<string> = new Set(["edit", "agent", "questions", "plan", "denied"]);

/** Whether an item joins the group of the calls around it: any call but a change to a file, a sub-agent started or a request of the person. */
const joinsGroup = (item: TurnItem): item is ToolCallItem =>
  item.kind === "tool-call" && !SOLO_VIEWS.has(item.view.kind);

const counted = (amount: number, noun: string): string => `${amount} ${noun}${amount === 1 ? "" : "s"}`;

/** The questions: named by their headers while they wait, each with its answer once answered. */
function questionsRow(call: ToolCallItem, view: QuestionsView): RequestRow {
  const label = (question: QuestionsView["questions"][number]): string =>
    question.header.trim() === "" ? question.question : question.header;
  const count = counted(view.questions.length, "question");
  const base = { kind: "request", id: call.id, request: "questions", state: view.state } as const;
  if (view.state === "waiting")
    return { ...base, title: `Asking ${count}`, detail: view.questions.map(label).join(" · "), answers: [] };
  if (view.state === "declined") return { ...base, title: `Asked ${count}`, detail: "Declined", answers: [] };
  const answers = view.questions.map((question) => ({
    label: label(question),
    answer: question.answer === null || question.answer.trim() === "" ? "Skipped" : question.answer,
  }));
  return { ...base, title: `Asked ${count}`, detail: undefined, answers };
}

const PLAN_TITLES: Readonly<Record<PlanView["state"], string>> = {
  waiting: "Plan waiting for approval",
  approved: "Plan approved",
  rejected: "Plan rejected",
};

function planRow(call: ToolCallItem, view: PlanView): RequestRow {
  return {
    kind: "request",
    id: call.id,
    request: "plan",
    title: PLAN_TITLES[view.state],
    detail: view.title,
    state: view.state,
    answers: [],
  };
}

function deniedRow(call: ToolCallItem, view: DeniedView): RequestRow {
  return {
    kind: "request",
    id: call.id,
    request: "permission",
    title: "Denied",
    detail: view.subject === "" ? view.tool : `${view.tool} · ${view.subject}`,
    state: "denied",
    answers: [],
  };
}

/** The row of a call that stands on its own: a change to a file, a sub-agent or a request of the person; none for others. */
function soloCallRow(item: ToolCallItem): FoldedRow | undefined {
  const { view } = item;
  switch (view.kind) {
    case "agent":
      return subAgentRow(item, view);
    case "edit":
      return editRow(item, view);
    case "questions":
      return questionsRow(item, view);
    case "plan":
      return planRow(item, view);
    case "denied":
      return deniedRow(item, view);
    default:
      return undefined;
  }
}

function subAgentRow(call: ToolCallItem, view: AgentView): SubAgentRow {
  const { kind: _kind, agentId: _agentId, ...shown } = view;
  return { kind: "sub-agent", id: call.id, callId: call.callId, ...shown };
}

/** Whether a row stays in sight after its turn ends, outside the fold of the turn's work. */
const staysInSight = (entry: FoldedRow): boolean =>
  entry.kind === "edit" || entry.kind === "sub-agent" || entry.kind === "request";

/** The row of an item that stands on its own: a change to a file, the agent's text or a notice; none for a person's message. */
function soloRow(item: TurnItem): FoldedRow | undefined {
  switch (item.kind) {
    case "tool-call":
      return soloCallRow(item);
    case "agent-text":
      return { kind: "agent-text", id: item.id, markdown: textOf(item.body) };
    case "notice":
      return noticeRow(item);
    default:
      return undefined;
  }
}

/** The items after the person's message as rows: a change to a file on its own, the other calls that follow one another gathered into one group. */
function entriesOf(items: readonly TurnItem[], groupsOpen: boolean): FoldedRow[] {
  const entries: FoldedRow[] = [];
  let calls: ToolCallItem[] = [];
  const flush = (): void => {
    if (calls.length > 0) entries.push(groupRow(calls, groupsOpen));
    calls = [];
  };
  for (const item of items) {
    if (joinsGroup(item)) {
      calls.push(item);
      continue;
    }
    flush();
    const row = soloRow(item);
    if (row !== undefined) entries.push(row);
  }
  flush();
  return entries;
}

function workedRow(turn: Turn, id: string, folded: readonly FoldedRow[]): WorkedRow {
  const label =
    turn.startedAt === null || turn.endedAt === null
      ? "Worked"
      : `Worked for ${formatDuration(turn.endedAt - turn.startedAt)}`;
  return { kind: "worked", id: `${id}#worked`, label, defaultOpen: false, rows: folded };
}

/**
 * Where a finished turn's work ends: before its last text, or, when it said nothing, after its last tool group. What
 * follows stays visible.
 */
function foldEnd(entries: readonly FoldedRow[]): number {
  const text = lastIndexOf(entries, (entry) => entry.kind === "agent-text");
  return text >= 0 ? text : lastIndexOf(entries, (entry) => entry.kind !== "notice") + 1;
}

/** The index of the last entry the test accepts; -1 when none. */
function lastIndexOf(entries: readonly FoldedRow[], accepts: (entry: FoldedRow) => boolean): number {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry !== undefined && accepts(entry)) return index;
  }
  return -1;
}

/**
 * The rows of a turn: the person's message, then its work. A finished turn folds the work before its end behind one
 * Worked row, except its changes to files, which stay in sight after that row in the order they were made; with the
 * tool calls shown open nothing folds. Its groups start open or closed as the tool calls are shown.
 */
function turnRows(turn: Turn, shown: ToolCallsShown): TurnRows {
  const [first, ...later] = turn.items;
  const person = first?.kind === "person" ? first : undefined;
  const groupsOpen = shown === "automatic" ? !turn.finished : shown === "open";
  const entries = entriesOf(person === undefined ? turn.items : later, groupsOpen);
  const rows: ChatRow[] = [];
  if (person !== undefined)
    rows.push({ kind: "person", id: person.id, text: textOf(person.body), images: person.images });
  if (!turn.finished || shown === "open") return { id: turn.id, rows: [...rows, ...entries] };
  const end = foldEnd(entries);
  const work = entries.slice(0, end);
  const folded = work.filter((entry) => !staysInSight(entry));
  if (folded.length > 0) rows.push(workedRow(turn, person?.id ?? turn.id, folded));
  return { id: turn.id, rows: [...rows, ...work.filter(staysInSight), ...entries.slice(end)] };
}

const bodyLength = (body: Body): number =>
  body.reduce((sum, part) => sum + (part.kind === "text" ? part.text.length : part.bytes + 1_000_000), 0);

/**
 * What can change how a turn is drawn, in a short string: a conversation read anew makes new objects of turns that say the
 * same, which this recognizes. A call's input is complete when it is written, so only its id counts.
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
        parts.push(
          `c${item.callId}:${item.result === null ? "-" : `${bodyLength(item.result.body)}:${item.result.isError}:${item.result.images.length}`}`,
        );
        if (item.view.kind === "agent")
          parts.push(`s${item.view.state}:${String(item.view.toolUses)}:${String(item.view.durationMs)}`);
        break;
      case "notice":
        parts.push(`n${item.id}:${item.text.length}`);
        break;
    }
  }
  return parts.join("|");
}

/** The rows of a turn, with the turn they were made from. */
type KnownTurn = { readonly turn: Turn; readonly signature: string; readonly rows: TurnRows };

/** The rows of a turn: those it had when it is the same object, or says the same. */
function knownTurn(turn: Turn, shown: ToolCallsShown, before: KnownTurn | undefined): KnownTurn {
  if (before?.turn === turn) return before;
  const signature = signatureOf(turn);
  return { turn, signature, rows: before?.signature === signature ? before.rows : turnRows(turn, shown) };
}

/**
 * Turns the conversation's turns into rows. It gives the same rows back for the same array of turns, and for a turn
 * that did not change when the array is another one, so a caller that draws by the rows' identity does work only for
 * the turns that changed.
 */
export class ConversationRows {
  private turns: readonly Turn[] | undefined;
  private shown: ToolCallsShown = "automatic";
  private rows: ChatRows = [];
  private known = new Map<string, KnownTurn>();

  /**
   * @param {readonly Turn[]} turns - The conversation's turns, as the port gave them.
   * @param {ToolCallsShown} shown - How the person chose to see the tool calls; a new choice draws every turn again.
   * @returns {ChatRows} One entry per turn: the person's bubble, a "Worked for" row folding a finished turn's work,
   *   the agent's text and the groups of tool calls. The same object as the last call's when `turns` is the same
   *   array, so a caller can tell that nothing changed.
   */
  of(turns: readonly Turn[], shown: ToolCallsShown = "automatic"): ChatRows {
    if (turns === this.turns && shown === this.shown) return this.rows;
    if (shown !== this.shown) this.known = new Map();
    const kept = new Map<string, KnownTurn>();
    this.rows = turns.map((turn) => {
      const entry = knownTurn(turn, shown, this.known.get(turn.id));
      kept.set(turn.id, entry);
      return entry.rows;
    });
    this.known = kept;
    this.turns = turns;
    this.shown = shown;
    return this.rows;
  }
}

/** Which rows the person opened or closed, by row id, so a redraw that adds lines keeps them. It never changes. */
export class Disclosure {
  private readonly chosen: ReadonlyMap<string, boolean>;

  /** @param {ReadonlyMap<string, boolean>} chosen - Whether each row the person chose for is open, by row id. */
  constructor(chosen: ReadonlyMap<string, boolean> = new Map()) {
    this.chosen = chosen;
  }

  /** Whether the row shows its content: the person's choice, else the row's own default. */
  isOpen(row: { id: string; defaultOpen: boolean }): boolean {
    return this.chosen.get(row.id) ?? row.defaultOpen;
  }

  /** The same choices with a closed row opened or an open one closed. */
  toggled(row: { id: string; defaultOpen: boolean }): Disclosure {
    return new Disclosure(new Map(this.chosen).set(row.id, !this.isOpen(row)));
  }
}
