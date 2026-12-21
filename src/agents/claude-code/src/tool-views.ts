// What each of Claude Code's tools did, as the port's views: an Edit, a MultiEdit or a Write is a change to a file, a
// Bash call a command and its output, a Read a read, a Grep or a Glob a search, an Agent call a
// sub-agent started, with its type, task and, once its result says so, its state, agent id, tool uses, time and the final
// words it reported, an AskUserQuestion call the questions with the answers Claude Code recorded, an ExitPlanMode call the
// plan's title, waiting, approved or rejected, a call the person refused the tool and its command or file, and any other
// tool is other. A view is
// read from the call's input and, once the result line arrives, from the `toolUseResult` Claude Code writes on it.
// That record is parsed when its line is read into only the fields a view uses (`recordOf`), so a file's content
// that Claude Code keeps in it (a Read's file, an Edit's original file) is never held. Every field is checked before
// it is used; one of the wrong shape leaves the view to the input.
import type {
  AgentView,
  AskedQuestion,
  DiffHunk,
  DiffLine,
  DiffOp,
  TextPart,
  ToolResult,
  ToolView,
} from "@herdr-ade/agent-port/conversation.ts";
import { diffLines, partLines, partOf } from "@herdr-ade/agent-port/content-parts.ts";
import { isFields, isName, isWhole, nameOf, type Fields } from "@herdr-ade/agent-port/record-fields.ts";

/** A tool call as the view is read from it. */
export type ToolCall = { name: string; input: Fields };

/**
 * What a view reads of the record Claude Code writes beside a result (`toolUseResult`); a field is absent when the
 * record has none of the right shape.
 */
export type CallRecord = {
  /** Whether a Write made the file or replaced one. */
  readonly type?: "create" | "update";
  /** The patch of a change, with its line numbers; an empty list when the change changed nothing. */
  readonly hunks?: readonly DiffHunk[];
  readonly stdout?: TextPart;
  readonly stderr?: TextPart;
  readonly exitCode?: number;
  /** The lines a Read read. */
  readonly numLines?: number;
  /** The files a search found, and the matches it counted in them. */
  readonly numFiles?: number;
  readonly numMatches?: number;
  /** A sub-agent's id, and what its call's record says of it: `completed`, `async_launched` for one that runs on. */
  readonly agentId?: string;
  readonly agentStatus?: string;
  /** The tool calls and the time a sub-agent that ended took. */
  readonly totalToolUseCount?: number;
  readonly totalDurationMs?: number;
  /** A sub-agent's final words, as its record holds them. */
  readonly agentSummary?: string;
  /** The answers to an AskUserQuestion call, by the question's text. */
  readonly answers?: ReadonlyMap<string, string>;
};

/** What came back from a call: its result, and what was kept of Claude Code's record of it. */
export type CallOutcome = { result: ToolResult | null; record: CallRecord | undefined };

/** Claude Code's terminal shows the first ten lines of a file a Write makes, then how many lines it left out. */
const WRITE_LINE_LIMIT = 10;

const OTHER: ToolView = { kind: "other" };

const PATCH_OPS: ReadonlyMap<string, DiffOp> = new Map([
  [" ", "context"],
  ["+", "add"],
  ["-", "remove"],
]);

/** The mark jsdiff writes for a line that ends the file with no line break; it is not a line of the file. */
const NO_NEWLINE_MARK = "\\";

/** One line of a patch as a diff line; "skip" for the no-line-break mark, undefined for a line of the wrong shape. */
function patchLine(value: unknown): DiffLine | "skip" | undefined {
  if (typeof value !== "string") return undefined;
  if (value.startsWith(NO_NEWLINE_MARK)) return "skip";
  const op = PATCH_OPS.get(value.slice(0, 1));
  return op === undefined ? undefined : { op, text: { kind: "text", text: value.slice(1) } };
}

function patchHunk(value: unknown): DiffHunk | undefined {
  if (!isFields(value) || !isWhole(value.oldStart) || !isWhole(value.newStart) || !Array.isArray(value.lines))
    return undefined;
  const lines: DiffLine[] = [];
  for (const item of value.lines) {
    const line = patchLine(item);
    if (line === undefined) return undefined;
    if (line !== "skip") lines.push(line);
  }
  return { oldStart: value.oldStart, newStart: value.newStart, lines };
}

/**
 * The hunks of the patch Claude Code recorded for a change (`structuredPatch`).
 *
 * @param {unknown} patch - The record's `structuredPatch`, as written.
 * @returns {DiffHunk[] | undefined} The hunks with their line numbers, none for an empty list; undefined when it is not
 *   a list or any hunk is of the wrong shape, so the view reads the change from the input instead.
 */
function patchHunks(patch: unknown): DiffHunk[] | undefined {
  if (!Array.isArray(patch)) return undefined;
  const hunks: DiffHunk[] = [];
  for (const item of patch) {
    const hunk = patchHunk(item);
    if (hunk === undefined) return undefined;
    hunks.push(hunk);
  }
  return hunks;
}

/** The record's patch when it holds at least one hunk. */
const heldPatch = (record: CallRecord | undefined): readonly DiffHunk[] | undefined =>
  record?.hunks !== undefined && record.hunks.length > 0 ? record.hunks : undefined;

const count = (lines: readonly DiffHunk[], op: DiffOp): number =>
  lines.reduce((sum, hunk) => sum + hunk.lines.filter((line) => line.op === op).length, 0);

function updateOf(path: string, hunks: readonly DiffHunk[]): ToolView {
  return {
    kind: "edit",
    path,
    change: "update",
    hunks,
    added: count(hunks, "add"),
    removed: count(hunks, "remove"),
    omitted: 0,
  };
}

/** One replacement of an Edit or a MultiEdit as a hunk: the old string's lines removed, then the new string's added. */
function replacementOf(edit: unknown): DiffHunk | undefined {
  if (!isFields(edit)) return undefined;
  const before = partOf(edit.old_string);
  const after = partOf(edit.new_string);
  if (before === undefined || after === undefined) return undefined;
  return { oldStart: null, newStart: null, lines: [...diffLines("remove", before), ...diffLines("add", after)] };
}

/** The hunks of a list of replacements; undefined when one is of the wrong shape. */
function replacementsOf(edits: readonly unknown[]): DiffHunk[] | undefined {
  const hunks = edits.map(replacementOf);
  return hunks.every((hunk) => hunk !== undefined) ? hunks : undefined;
}

function editOf(input: Fields, { record }: CallOutcome): ToolView {
  const path = nameOf(input.file_path);
  if (path === undefined) return OTHER;
  const hunks = heldPatch(record) ?? replacementsOf([input]);
  return hunks === undefined ? OTHER : updateOf(path, hunks);
}

function multiEditOf(input: Fields, { record }: CallOutcome): ToolView {
  const path = nameOf(input.file_path);
  if (path === undefined || !Array.isArray(input.edits)) return OTHER;
  const hunks = heldPatch(record) ?? replacementsOf(input.edits);
  return hunks === undefined ? OTHER : updateOf(path, hunks);
}

/**
 * A Write: the patch Claude Code recorded when it holds hunks; no lines when it replaced a file with what it held;
 * else the content as added lines from line 1, cut long.
 */
function writeOf(input: Fields, { record }: CallOutcome): ToolView {
  const path = nameOf(input.file_path);
  const content = partOf(input.content);
  if (path === undefined || content === undefined) return OTHER;
  const patch = heldPatch(record);
  if (patch !== undefined) return updateOf(path, patch);
  if (record?.type === "update" && record.hunks !== undefined) return updateOf(path, []);
  const lines = diffLines("add", content);
  const shown = lines.slice(0, WRITE_LINE_LIMIT);
  const change = record?.type === "update" ? "update" : "create";
  return {
    kind: "edit",
    path,
    change,
    hunks: [{ oldStart: null, newStart: 1, lines: shown }],
    added: lines.length,
    removed: 0,
    omitted: lines.length - shown.length,
  };
}

/** What a command printed: stdout then stderr as Claude Code recorded them, else the lines of the result's text. */
function outputOf({ record, result }: CallOutcome): TextPart[] {
  if (record?.stdout !== undefined && record.stderr !== undefined)
    return [...partLines(record.stdout), ...partLines(record.stderr)];
  return result === null ? [] : result.body.flatMap(partLines);
}

function commandOf(input: Fields, outcome: CallOutcome): ToolView {
  const command = partOf(input.command);
  return command === undefined
    ? OTHER
    : { kind: "command", command, output: outputOf(outcome), exitCode: outcome.record?.exitCode ?? null };
}

const counted = (amount: number, noun: string, plural = `${noun}s`): string =>
  `${amount} ${amount === 1 ? noun : plural}`;

function readOf(input: Fields, { record }: CallOutcome): ToolView {
  const path = nameOf(input.file_path);
  if (path === undefined) return OTHER;
  return { kind: "read", path, detail: record?.numLines === undefined ? null : counted(record.numLines, "line") };
}

/** What a search reports: "5 matches in 2 files" when it counted both, else how many files it found. */
function searchDetail(record: CallRecord | undefined): string | null {
  if (record?.numFiles === undefined) return null;
  const files = counted(record.numFiles, "file");
  return record.numMatches === undefined ? files : `${counted(record.numMatches, "match", "matches")} in ${files}`;
}

function searchOf(input: Fields, { record }: CallOutcome): ToolView {
  const pattern = nameOf(input.pattern);
  return pattern === undefined ? OTHER : { kind: "search", pattern, detail: searchDetail(record) };
}

/** The agent type Claude Code gives a sub-agent whose call names none. */
const DEFAULT_AGENT_TYPE = "general-purpose";

/** A sub-agent's state from its call's result and record: running until a result says it ended, or while it runs on in the background. */
function agentState({ result, record }: CallOutcome): AgentView["state"] {
  if (result === null) return "running";
  if (result.isError) return "failed";
  if (record?.agentStatus === "async_launched") return "running";
  return record?.agentStatus === undefined || record.agentStatus === "completed" ? "done" : "failed";
}

function agentOf(input: Fields, outcome: CallOutcome): ToolView {
  const { record } = outcome;
  return {
    kind: "agent",
    agentType: nameOf(input.subagent_type) ?? DEFAULT_AGENT_TYPE,
    task: nameOf(input.description) ?? "",
    background: input.run_in_background === true,
    agentId: record?.agentId ?? null,
    state: agentState(outcome),
    toolUses: record?.agentStatus === "completed" ? (record.totalToolUseCount ?? null) : null,
    durationMs: record?.agentStatus === "completed" ? (record.totalDurationMs ?? null) : null,
    summary: record?.agentStatus === "completed" ? (record.agentSummary ?? null) : null,
  };
}

/** The text of a sub-agent's final words, joined from the text blocks its record holds; undefined when it holds none. */
function summaryOf(content: unknown): string | undefined {
  if (!Array.isArray(content)) return undefined;
  const text = content
    .flatMap((block) =>
      isFields(block) && block.type === "text" && typeof block.text === "string" ? [block.text] : [],
    )
    .join("\n")
    .trim();
  return text === "" ? undefined : text;
}

/** A sub-agent's id: letters, digits, `_` and `-`, as Claude Code names its transcript by it. */
const AGENT_ID = /^[A-Za-z0-9_-]{1,128}$/;

/** What a sub-agent call's record says of the sub-agent. */
function agentFields(
  recorded: Fields,
): Pick<CallRecord, "agentId" | "agentStatus" | "totalToolUseCount" | "totalDurationMs" | "agentSummary"> {
  const agentId =
    typeof recorded.agentId === "string" && AGENT_ID.test(recorded.agentId) ? recorded.agentId : undefined;
  const agentSummary = agentId === undefined ? undefined : summaryOf(recorded.content);
  return {
    ...(agentSummary === undefined ? {} : { agentSummary }),
    ...(agentId === undefined ? {} : { agentId }),
    ...(isName(recorded.status) ? { agentStatus: recorded.status } : {}),
    ...(isWhole(recorded.totalToolUseCount) ? { totalToolUseCount: recorded.totalToolUseCount } : {}),
    ...(isWhole(recorded.totalDurationMs) ? { totalDurationMs: recorded.totalDurationMs } : {}),
  };
}

/** The patch of a change and whether a Write made or replaced its file. */
function changeFields(recorded: Fields): Pick<CallRecord, "type" | "hunks"> {
  const hunks = patchHunks(recorded.structuredPatch);
  const type = recorded.type === "create" || recorded.type === "update" ? recorded.type : undefined;
  return { ...(type === undefined ? {} : { type }), ...(hunks === undefined ? {} : { hunks }) };
}

/** What a command printed and how it ended. */
function commandFields(recorded: Fields): Pick<CallRecord, "stdout" | "stderr" | "exitCode"> {
  const stdout = partOf(recorded.stdout);
  const stderr = partOf(recorded.stderr);
  return {
    ...(stdout === undefined ? {} : { stdout }),
    ...(stderr === undefined ? {} : { stderr }),
    ...(isWhole(recorded.exitCode) ? { exitCode: recorded.exitCode } : {}),
  };
}

/** How many lines a read read, and how many files and matches a search found. */
function countFields(recorded: Fields): Pick<CallRecord, "numLines" | "numFiles" | "numMatches"> {
  const numLines = isFields(recorded.file) ? recorded.file.numLines : undefined;
  return {
    ...(isWhole(numLines) ? { numLines } : {}),
    ...(isWhole(recorded.numFiles) ? { numFiles: recorded.numFiles } : {}),
    ...(isWhole(recorded.numMatches) ? { numMatches: recorded.numMatches } : {}),
  };
}

/**
 * The part of Claude Code's record of a call (`toolUseResult`) that a view reads, parsed when its line is read.
 *
 * @param {unknown} recorded - The record as written, with the parts the helper left out in their places.
 * @returns {CallRecord | undefined} The fields of the right shape and nothing else (no file content, no original file,
 *   no old or new string); undefined when the record is not an object, as an error's text is.
 */
export function recordOf(recorded: unknown): CallRecord | undefined {
  if (!isFields(recorded)) return undefined;
  return {
    ...changeFields(recorded),
    ...commandFields(recorded),
    ...countFields(recorded),
    ...agentFields(recorded),
    ...answerFields(recorded),
  };
}

/** The answers an AskUserQuestion record holds: each string answer by its question. */
function answerFields(recorded: Fields): Pick<CallRecord, "answers"> {
  const { answers } = recorded;
  if (!isFields(answers)) return {};
  return {
    answers: new Map(
      Object.entries(answers).flatMap(([question, answer]) =>
        typeof answer === "string" ? [[question, answer] as const] : [],
      ),
    ),
  };
}

/** What Claude Code writes as the result of a call the person refused in its dialog. */
const REFUSAL = "The user doesn't want to proceed with this tool use";

/** Whether the person refused the call: an error result that starts with Claude Code's refusal. */
function refused({ result }: CallOutcome): boolean {
  if (result === null || !result.isError) return false;
  const [first] = result.body;
  return first?.kind === "text" && first.text.startsWith(REFUSAL);
}

/** The questions of an AskUserQuestion input, with the answers once Claude Code recorded them. */
function askedOf(input: Fields, answers: ReadonlyMap<string, string> | undefined): AskedQuestion[] | undefined {
  const { questions } = input;
  if (!Array.isArray(questions)) return undefined;
  const asked = questions.flatMap((entry) =>
    isFields(entry) && typeof entry.question === "string"
      ? [{ header: typeof entry.header === "string" ? entry.header : "", question: entry.question }]
      : [],
  );
  return asked.length === 0
    ? undefined
    : asked.map((question) => ({ ...question, answer: answers?.get(question.question) ?? null }));
}

function questionsOf(input: Fields, outcome: CallOutcome): ToolView {
  const answered = outcome.result !== null && !refused(outcome);
  const questions = askedOf(input, answered ? outcome.record?.answers : undefined);
  if (questions === undefined) return OTHER;
  return {
    kind: "questions",
    questions,
    state: outcome.result === null ? "waiting" : answered ? "answered" : "declined",
  };
}

/** A plan's title: its first line that holds words, without a heading's marks; "Plan" when it has none. */
function planTitle(plan: unknown): string {
  const line =
    typeof plan === "string"
      ? plan
          .split("\n")
          .map((each) => each.replace(/^\s*#+\s*/, "").trim())
          .find((each) => each !== "")
      : undefined;
  return line ?? "Plan";
}

function planOf(input: Fields, { result }: CallOutcome): ToolView {
  const state = result === null ? "waiting" : result.isError ? "rejected" : "approved";
  return { kind: "plan", title: planTitle(input.plan), state };
}

/** What a refused call was for: its command, file, path, pattern, address or query; empty when its input names none. */
function subjectOf(input: Fields): string {
  const named = [input.command, input.file_path, input.path, input.pattern, input.url, input.query].find(
    (value): value is string => typeof value === "string",
  );
  return named ?? "";
}

/** The tools whose own view says the person refused them: declined questions, a rejected plan. */
const OWN_REFUSAL: ReadonlySet<string> = new Set(["AskUserQuestion", "ExitPlanMode"]);

const VIEWS: ReadonlyMap<string, (input: Fields, outcome: CallOutcome) => ToolView> = new Map([
  ["Edit", editOf],
  ["MultiEdit", multiEditOf],
  ["Write", writeOf],
  ["Bash", commandOf],
  ["Read", readOf],
  ["Grep", searchOf],
  ["Glob", searchOf],
  ["Agent", agentOf],
  ["AskUserQuestion", questionsOf],
  ["ExitPlanMode", planOf],
]);

/**
 * What one of Claude Code's tool calls did, as the port's view.
 *
 * @param {ToolCall} call - The tool's name and its input, with the parts the helper left out in their places.
 * @param {CallOutcome} outcome - The call's result (null while it runs) and the `toolUseResult` written beside it.
 * @returns {ToolView} The change, command, read, search, sub-agent, questions or plan the call made, or the call the
 *   person refused; other for a tool not listed here and for a
 *   call whose input lacks what its view needs. A record of the wrong shape leaves the view to the input; it never throws.
 */
export function toolViewOf(call: ToolCall, outcome: CallOutcome): ToolView {
  if (!OWN_REFUSAL.has(call.name) && refused(outcome))
    return { kind: "denied", tool: call.name, subject: subjectOf(call.input) };
  return VIEWS.get(call.name)?.(call.input, outcome) ?? OTHER;
}
