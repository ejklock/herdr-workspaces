// What one line of a Claude Code transcript adds to the conversation, as `transcript.ts` reads it and as the chain and the
// turns drawn from it use it.
import type { ToolResult, TurnItem } from "@herdr-ade/agent-port";
import type { CallRecord } from "./tool-views.ts";

/**
 * How a sub-agent that runs in the background ended, as the notification Claude Code hands the parent says. The
 * notification names the call that started the sub-agent, or the call that resumed it (a `SendMessage`), or neither; it
 * always names the sub-agent's task id, which is the agent id the launch result recorded.
 */
export type Notified = {
  callId: string | null;
  agentId: string | null;
  failed: boolean;
  toolUses: number | null;
  durationMs: number | null;
  summary: string | null;
};

/** The result of a tool call, as one line of the transcript carries it, with the record Claude Code wrote beside it. */
export type ResultOf = { callId: string; result: ToolResult; record: CallRecord | undefined };

/** What a compaction boundary says about the lines it kept, so the chain can run through them. */
export type Compaction = {
  /** The preserved messages in order, and the line they hang under (the summary). */
  messages: { anchor: string; uuids: readonly string[] } | null;
  /** The preserved run: its first and last line, and the line it hangs under. */
  segment: { head: string; anchor: string; tail: string } | null;
};

/** What one line adds to the conversation, kept so the line is never read again. */
export type Node = {
  uuid: string;
  /** The line this one continues, `parentUuid`; null for the first line and for a compaction boundary. */
  parent: string | null;
  /** The line a compaction boundary logically follows (`logicalParentUuid`). */
  logicalParent: string | null;
  /** The byte offset the line starts at in the file: the order lines were written in. */
  start: number;
  at: number | null;
  /** Not a sub-agent's line and not a teammate's: a line of the conversation the person has with the agent. */
  main: boolean;
  /**
   * A user or assistant line of the main conversation, or an attachment that says a background sub-agent ended: a line
   * the chain can end at, so the end shows before the agent writes its next line.
   */
  ends: boolean;
  /** A line the history above a compaction boundary may end at: not a progress line, a fork briefing or a line of a type this adapter does not know. */
  eligible: boolean;
  isAssistant: boolean;
  messageId: string | null;
  /** The place of an assistant line's block in its message (`apiBlockIndex`). */
  blockIndex: number | null;
  stopReason: string | null;
  /** The lines this one says the agent took back, by uuid. */
  retracted: readonly string[];
  /** Set on a compaction boundary. */
  compaction: Compaction | null;
  items: readonly TurnItem[];
  results: readonly ResultOf[];
  /** The background sub-agents this line says ended. */
  notified: readonly Notified[];
};
