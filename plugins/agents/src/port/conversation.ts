// The conversation port: what a chat view draws, whatever the agent. Each agent's adapter turns the transcript lines the
// follower delivers into these turns, so a view names no agent and a new agent needs only a new adapter.
import type { FollowLine } from "../follow/records.ts";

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

/**
 * One call of a tool. `input` is the call's arguments as the agent wrote them; a string in it that the helper left out
 * is an `ElidedPart` in its place. `result` is null until the agent's transcript holds the call's outcome.
 */
export type ToolCallItem = {
  kind: "tool-call";
  id: string;
  callId: string;
  name: string;
  input: Readonly<Record<string, unknown>>;
  result: ToolResult | null;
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
