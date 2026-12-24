// The conversation port: what a chat view draws, whatever the agent. Each agent's adapter turns the transcript lines the
// follower delivers into these turns, so a view names no agent and a new agent needs only a new adapter.
import type { FollowLine } from "./follow-line.ts";

/**
 * Where an image's bytes lie in the transcript file, as the reader helper reported it when it replaced the image's data
 * by this reference; a later read of the byte range `start` to `end` of the line's file gets the data.
 */
export type ImageReference = {
  kind: "image";
  /** The byte offset of the line that holds the image. */
  line: number;
  start: number;
  end: number;
  mediaType: string;
  /** The size of the image's data, in bytes. */
  bytes: number;
};

/** A string the reader helper left out for its size: the byte range it lies in, and how many bytes it holds. */
export type ElidedPart = { kind: "elided"; line: number; start: number; end: number; bytes: number };

/** A run of text, or a part left out; a view draws the latter as a placeholder that says how many bytes it holds. */
export type TextPart = { kind: "text"; text: string } | ElidedPart;

/** Text as a view draws it: whole runs of text with the parts that were left out in their places; never empty runs. */
export type Body = readonly TextPart[];

/** A tool call's outcome. */
export type ToolResult = { body: Body; isError: boolean; images: readonly ImageReference[] };

/** What the person wrote, with the images they attached. */
export type PersonItem = { kind: "person"; id: string; body: Body; images: readonly ImageReference[] };

/** What the agent said, in Markdown. */
export type AgentTextItem = { kind: "agent-text"; id: string; body: Body };

/** What a line of a diff does: stays as it was, is added, or is removed. */
export type DiffOp = "context" | "add" | "remove";

/** One line of a diff: its text without the diff mark, or the part the helper left out when the line was too long. */
export type DiffLine = { op: DiffOp; text: TextPart };

/**
 * A run of changed lines and the lines around them. `oldStart` and `newStart` are the numbers of its first line in the
 * file before and after the change; null when the transcript does not say.
 */
export type DiffHunk = { oldStart: number | null; newStart: number | null; lines: readonly DiffLine[] };

/**
 * A change to a file. `added` and `removed` count every added and removed line, those left out of `hunks` too;
 * `omitted` counts the lines of a long change that `hunks` leaves out.
 */
export type EditView = {
  kind: "edit";
  path: string;
  /** Whether the call makes the file or changes one that exists. */
  change: "create" | "update";
  hunks: readonly DiffHunk[];
  added: number;
  removed: number;
  omitted: number;
};

/**
 * A shell command and what it printed, one part per line: stdout first, then stderr; empty while it runs. `exitCode`
 * is null while the agent has not said how the command ended.
 */
export type CommandView = { kind: "command"; command: TextPart; output: readonly TextPart[]; exitCode: number | null };

/** A file read, and what the agent reports of the read ("12 lines"); null while nothing says. */
export type ReadView = { kind: "read"; path: string; detail: string | null };

/** A search of the files by a pattern, and what the agent reports of it ("3 files"); null while nothing says. */
export type SearchView = { kind: "search"; pattern: string; detail: string | null };

/** Where a sub-agent is: at work, ended, or ended without finishing its task (an error, a stop). */
export type SubAgentState = "running" | "done" | "failed";

/**
 * A sub-agent the call started, as the parent's transcript tells it: the kind of agent (`agentType`), its task in a few
 * words, whether the parent goes on without waiting for it, and the id its own transcript is named by once the parent
 * says it (null before). `toolUses`, `durationMs` and `summary` (its final words) are what it reported when it ended;
 * null before.
 */
export type AgentView = {
  kind: "agent";
  agentType: string;
  task: string;
  background: boolean;
  agentId: string | null;
  state: SubAgentState;
  toolUses: number | null;
  durationMs: number | null;
  summary: string | null;
};

/**
 * A question the agent asked the person: its short header, its text, and the answer as the agent took it (the options
 * chosen, or the person's own words); null while unanswered and for a question the person skipped.
 */
export type AskedQuestion = { header: string; question: string; answer: string | null };

/** The agent's questions to the person: waiting for the answers, answered, or declined (the person dismissed them). */
export type QuestionsView = {
  kind: "questions";
  questions: readonly AskedQuestion[];
  state: "waiting" | "answered" | "declined";
};

/** A plan the agent asked the person to approve: its title, and whether it waits, was approved or was rejected. */
export type PlanView = { kind: "plan"; title: string; state: "waiting" | "approved" | "rejected" };

/** A tool call the person did not allow: the tool, and the command or file it was for. */
export type DeniedView = { kind: "denied"; tool: string; subject: string };

/**
 * What a tool call did, in a shape that names no agent: a change to a file, a shell command, a read, a search, a
 * sub-agent started, questions to the person, a plan to approve, a call the person denied, or another tool, which a view
 * shows by its input and result.
 */
export type ToolView =
  | EditView
  | CommandView
  | ReadView
  | SearchView
  | AgentView
  | QuestionsView
  | PlanView
  | DeniedView
  | { kind: "other" };

/** A sub-agent of the conversation: the view of the call that started it, with the call's id. */
export type SubAgent = AgentView & { callId: string };

/** The agent id of each sub-agent of a session by the id of the call that started it, or why none could be listed. */
export type SubAgentIds = { kind: "ids"; ids: ReadonlyMap<string, string> } | { kind: "failed"; message: string };

/** The sub-agents found in each turn asked about; a conversation makes a new object of a turn whenever it changes. */
const subAgentsByTurn = new WeakMap<Turn, readonly SubAgent[]>();
/** The sub-agents found in each turns array asked about; a conversation makes a new array whenever its turns change. */
const subAgentsByTurns = new WeakMap<readonly Turn[], readonly SubAgent[]>();

/**
 * The sub-agents one turn started, in the order they were started; the same array for the same turn.
 *
 * @param {Turn} turn - A turn of a conversation.
 * @returns {readonly SubAgent[]} One per call whose view is a sub-agent's.
 */
export function subAgentsIn(turn: Turn): readonly SubAgent[] {
  const known = subAgentsByTurn.get(turn);
  if (known !== undefined) return known;
  const found = turn.items.flatMap((item) =>
    item.kind === "tool-call" && item.view.kind === "agent" ? [{ ...item.view, callId: item.callId }] : [],
  );
  subAgentsByTurn.set(turn, found);
  return found;
}

/**
 * The sub-agents the turns started, in the order they were started; the same array for the same turns array. Only the
 * turns that changed since they were last asked about are read.
 *
 * @param {readonly Turn[]} turns - A conversation's turns.
 * @returns {readonly SubAgent[]} One per call whose view is a sub-agent's.
 */
export function subAgentsOf(turns: readonly Turn[]): readonly SubAgent[] {
  const known = subAgentsByTurns.get(turns);
  if (known !== undefined) return known;
  const found = turns.flatMap(subAgentsIn);
  subAgentsByTurns.set(turns, found);
  return found;
}

/**
 * One call of a tool. `input` is the call's arguments as the agent wrote them; a string in it that the helper left out
 * is an `ElidedPart` in its place. `result` is null until the agent's transcript holds the call's outcome. `view` is
 * what the call did as the agent's adapter reads it from the input and the outcome.
 */
export type ToolCallItem = {
  kind: "tool-call";
  id: string;
  callId: string;
  name: string;
  input: Readonly<Record<string, unknown>>;
  result: ToolResult | null;
  view: ToolView;
};

/** What the agent or the harness did to the conversation that is neither speech nor a tool call. */
export type NoticeReason = "compaction" | "interrupted";

export type NoticeItem = { kind: "notice"; id: string; reason: NoticeReason; text: string };

export type TurnItem = PersonItem | AgentTextItem | ToolCallItem | NoticeItem;

/**
 * A person's message and everything after it up to their next one. The first turn of a window that begins in the
 * middle of a turn has no person item until an earlier page brings it in.
 */
export type Turn = {
  /**
   * The id of the turn's first item: the person's message when it has one. A turn that has none yet takes the person's
   * id when an earlier page brings the message in.
   */
  id: string;
  items: readonly TurnItem[];
  /** When the person's message was written (the first line's time when the turn has none), in milliseconds; null when no line says. */
  startedAt: number | null;
  /** When the turn's last line was written, in milliseconds; null when no line says. */
  endedAt: number | null;
  /** True once the agent ended its last message, an interrupt ended the turn, or the person's next message began. */
  finished: boolean;
};

/**
 * One transcript's conversation as an agent's adapter holds it. A view feeds it the lines the follower delivers and
 * draws `turns()`. None of the methods throws: a line the adapter cannot read is left out and the rest kept.
 */
export interface ConversationSource {
  /** Replaces everything with these lines: the follower's `open()` lines, or a `reset` answer of `next()`. */
  reset(lines: readonly FollowLine[]): void;
  /** Adds the lines after the last one held: a `next()` answer. A line held already is left as it is. */
  append(lines: readonly FollowLine[]): void;
  /** Adds the lines before the earliest one held: an `earlier()` answer. A line held already is left as it is. */
  prepend(lines: readonly FollowLine[]): void;
  /**
   * The turns of the conversation as far as it is loaded, oldest first. Called again with no line added in between it
   * returns the same array, so a view can tell that nothing changed.
   */
  turns(): readonly Turn[];
  /**
   * The permission mode the agent last reported in the lines held, in the words the status line shows ("plan", "accept
   * edits"); undefined while none has said and while the agent is in its ordinary mode, which shows nothing. A line that
   * carries no mode leaves it as it was, and `reset` clears it.
   */
  permissionLabel(): string | undefined;
  /** What the agent expects in front of a message to run it as a shell command rather than as a prompt. */
  readonly shellPrefix: string;
}

/** One command of an agent, as the agent's own list gives it. */
export type AgentCommand = {
  /** What follows the slash, such as `compact` or `qa-walkthrough:run`; never empty. */
  name: string;
  /** What the command does, in the agent's words; absent when the agent gives none. */
  description?: string;
  /** What the command takes after its name, such as `[name]`; absent when the agent gives none. */
  argumentHint?: string;
};

/**
 * What asking an agent for its commands came to: the commands in the agent's order, and the signed-in account's email
 * when the answer carries it; or the reason the agent could not be asked or its answer not read.
 */
export type CommandsAnswer =
  | { kind: "commands"; commands: readonly AgentCommand[]; email?: string }
  | { kind: "unknown"; reason: string };

/**
 * What listing an agent's working folder came to: the files' paths relative to the folder, and whether the list was cut
 * for its size; or the reason the folder could not be listed.
 */
export type FilesAnswer =
  | { kind: "files"; paths: readonly string[]; cut: boolean }
  | { kind: "unknown"; reason: string };
