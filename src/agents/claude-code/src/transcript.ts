// Claude Code's adapter of the conversation port: turns the transcript lines the follower delivers into the turns a chat
// view draws. This is the one file that knows Claude Code's line shapes. It only maps the lines it is given: it runs no
// command and reads no file.
//
// Each line is one JSON record with a `uuid` and a `parentUuid`; the records form a tree, and the conversation shown is
// the branch that ends at the latest user or assistant line. Claude Code writes one assistant line per content block of
// a message, all with the message's id, and the result of a tool call as a user line of its own.
import {
  AnsweredCalls,
  addBlock,
  addValue,
  imageReferenceOf,
  isFields,
  isName,
  isWhole,
  nameOrNull,
  reviveInput,
  textItem,
  timeOf,
  type Content,
  type ConversationSource,
  type Fields,
  type FollowLine,
  type NoticeItem,
  type PersonItem,
  type TextPart,
  type ToolCallItem,
  type ToolResult,
  type Turn,
  type TurnItem,
} from "@herdr-ade/agent-port";
import { isMainChain } from "./main-chain.ts";
import { recordOf, toolViewOf, type CallRecord } from "./tool-views.ts";

/** What the adapter can be given in place of its defaults. */
export type ConversationOptions = {
  /** Reads one line's text as JSON, throwing when it is not; defaults to `JSON.parse`. */
  parse?: (text: string) => unknown;
  /**
   * Whether the transcript is a sub-agent's own (`<session>/subagents/agent-<id>.jsonl`), whose every line Claude Code
   * marks as a sub-agent's; its conversation is then those lines. False by default: a session's transcript, where such
   * lines belong to another conversation and are left out.
   */
  subAgent?: boolean;
};

/**
 * How a sub-agent that runs in the background ended, as the notification Claude Code hands the parent says. The
 * notification names the call that started the sub-agent, or the call that resumed it (a `SendMessage`), or neither; it
 * always names the sub-agent's task id, which is the agent id the launch result recorded.
 */
type Notified = {
  callId: string | null;
  agentId: string | null;
  failed: boolean;
  toolUses: number | null;
  durationMs: number | null;
  summary: string | null;
};

/** The result of a tool call, as one line of the transcript carries it, with the record Claude Code wrote beside it. */
type ResultOf = { callId: string; result: ToolResult; record: CallRecord | undefined };

/** What a compaction boundary says about the lines it kept, so the chain can run through them. */
type Compaction = {
  /** The preserved messages in order, and the line they hang under (the summary). */
  messages: { anchor: string; uuids: readonly string[] } | null;
  /** The preserved run: its first and last line, and the line it hangs under. */
  segment: { head: string; anchor: string; tail: string } | null;
};

/** What one line adds to the conversation, kept so the line is never read again. */
type Node = {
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

/** A turn while it is built. */
type Draft = { id: string; items: TurnItem[]; startedAt: number | null; endedAt: number | null; ended: boolean };

const COMPACTION_TEXT = "Conversation compacted";
const INTERRUPT_MARKER = "[Request interrupted by user";
/** The permission mode Claude Code is in when no other was chosen; its status line shows none for it. */
const ORDINARY_MODE = "default";

/** A user line whose leading tag marks text for the model or the terminal, which the person did not write. */
const HIDDEN_TAGS = new Set([
  "local-command-caveat",
  "local-command-stdout",
  "local-command-stderr",
  "bash-input",
  "bash-stdout",
  "bash-stderr",
  "bash-exit-code",
  "task-notification",
  "system-reminder",
  "system_reminder",
  "user-prompt-submit-hook",
  "function_results",
  "tool_use_error",
  "sandbox_violations",
  "persisted-output",
  "total_tokens",
  "tick",
  "fork-boilerplate",
  "forked-skill-launch",
  "fork-source",
  "message-files-missing",
  "skill-format",
]);
const COMMAND_TAGS = new Set(["command-name", "command-message", "command-args", "command-contents"]);
const LEADING_TAG = /^<([A-Za-z][A-Za-z0-9_-]*)[\s>]/;

/** The text and the images of a list of content blocks; the text of separate blocks is joined by a line break. */
function readBlocks(blocks: readonly unknown[]): Content {
  const content: Content = { body: [], images: [] };
  for (const block of blocks) addBlock(content, block, imageReferenceOf);
  return content;
}

/** The content of a message or a tool result: a string, a list of blocks, or a string the helper left out. */
function readContent(content: unknown): Content {
  if (Array.isArray(content)) return readBlocks(content);
  const body: TextPart[] = [];
  addValue(body, content);
  return { body, images: [] };
}

/** The blocks of a message's content; a plain string is one text block. */
const blocksOf = (content: unknown): unknown[] =>
  typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content : [];

function callItem(id: string, block: Fields): ToolCallItem[] {
  if (!isName(block.id) || !isName(block.name)) return [];
  const revived = reviveInput(block.input);
  const input = isFields(revived) ? revived : {};
  const view = toolViewOf({ name: block.name, input }, { result: null, record: undefined });
  return [{ kind: "tool-call", id, callId: block.id, name: block.name, input, result: null, view }];
}

/** The items of one block of an assistant line; reasoning and blocks of an unknown type have none. */
function agentItem(id: string, block: unknown): TurnItem[] {
  if (!isFields(block)) return [];
  if (block.type === "text") return textItem(id, block);
  return block.type === "tool_use" ? callItem(id, block) : [];
}

/** The blocks of an assistant line as items, in block order. */
const agentItems = (uuid: string, blocks: readonly unknown[]): TurnItem[] =>
  blocks.flatMap((block, index) => agentItem(`${uuid}:${index}`, block));

/**
 * The results of the tool calls a user line answers. The line's `toolUseResult` is Claude Code's record of the one call
 * it answers, so what a view reads of it goes with the result only when the line answers exactly one; a line answering
 * more leaves each call's view to its input. Only the parsed fields are kept, never the record itself.
 */
function resultsOf(blocks: readonly unknown[], recorded: unknown): ResultOf[] {
  const answers = blocks.filter(
    (block): block is Fields & { tool_use_id: string } =>
      isFields(block) && block.type === "tool_result" && isName(block.tool_use_id),
  );
  const record = answers.length === 1 ? recordOf(reviveInput(recorded)) : undefined;
  return answers.map((block) => {
    const { body, images } = readContent(block.content);
    return { callId: block.tool_use_id, result: { body, isError: block.is_error === true, images }, record };
  });
}

/** The person's own words are left out of a line the harness or a tool wrote on their behalf. */
function writtenForThePerson(line: Fields): boolean {
  if (line.isMeta === true || line.isCompactSummary === true || line.isVisibleInTranscriptOnly === true) return false;
  if (typeof line.sourceToolUseID === "string") return false;
  return !(isFields(line.origin) && typeof line.origin.kind === "string" && line.origin.kind !== "human");
}

/** A typed command as the person typed it: `/name arguments`; undefined when the text is not a command's. */
function commandOf(text: string): string | undefined {
  const content = (tag: string): string => new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(text)?.[1]?.trim() ?? "";
  const name = content("command-name") || content("command-message");
  if (name === "") return undefined;
  const args = content("command-args");
  return `${name.startsWith("/") ? name : `/${name}`}${args === "" ? "" : ` ${args}`}`;
}

/** The trimmed text of a body that is one run of text; undefined for any other body. */
const plainText = (body: readonly TextPart[]): string | undefined =>
  body.length === 1 && body[0]?.kind === "text" ? body[0].text.trim() : undefined;

/** What the person's text shows as: itself, the command it types, or undefined when it is for the model and not the person. */
function shownText(body: TextPart[], only: string | undefined): TextPart[] | undefined {
  if (only === undefined) return body;
  const tag = LEADING_TAG.exec(only)?.[1];
  if (tag === undefined) return body;
  if (HIDDEN_TAGS.has(tag)) return undefined;
  const command = COMMAND_TAGS.has(tag) ? commandOf(only) : undefined;
  return command === undefined ? body : [{ kind: "text", text: command }];
}

/** The person's message or the notice an interrupt leaves, from the line's own blocks; nothing for text that is not the person's. */
function personItems(uuid: string, blocks: readonly unknown[]): TurnItem[] {
  const { body, images } = readBlocks(blocks.filter((block) => !isFields(block) || block.type !== "tool_result"));
  const only = plainText(body);
  if (only?.startsWith(INTERRUPT_MARKER))
    return [{ kind: "notice", id: uuid, reason: "interrupted", text: only } satisfies NoticeItem];
  const shown = shownText(body, only);
  if (shown === undefined || (shown.length === 0 && images.length === 0)) return [];
  return [{ kind: "person", id: uuid, body: shown, images } satisfies PersonItem];
}

/** A whole number a notification writes between `<tag>` and `</tag>`; null when it writes none. */
function taggedNumber(text: string, tag: string): number | null {
  const found = new RegExp(`<${tag}>(\\d{1,15})</${tag}>`).exec(text)?.[1];
  return found === undefined ? null : Number(found);
}

/** The id a notification writes between `<tag>` and `</tag>`: letters, digits, `_` and `-`; undefined when it writes none. */
const taggedId = (text: string, tag: string): string | undefined =>
  new RegExp(`<${tag}>([A-Za-z0-9_-]{1,128})</${tag}>`).exec(text)?.[1];

/**
 * The background sub-agent a notification line says ended: Claude Code hands the parent a `<task-notification>` naming
 * the sub-agent's task id (its agent id), the call that started or resumed it when it names one, how it ended and what
 * it used. Only a line Claude Code marked as a task notification (`origin.kind`) counts, so a message the person typed
 * or pasted that holds a notice ends nothing. Nothing for any other line.
 */
function notifiedBy(line: Fields, blocks: readonly unknown[]): Notified[] {
  if (!isFields(line.origin) || line.origin.kind !== "task-notification") return [];
  const only = plainText(readBlocks(blocks).body);
  if (only === undefined || !only.startsWith("<task-notification>")) return [];
  const callId = taggedId(only, "tool-use-id") ?? null;
  const agentId = taggedId(only, "task-id") ?? null;
  const status = /<status>([a-z_]{1,32})<\/status>/.exec(only)?.[1];
  if ((callId === null && agentId === null) || status === undefined) return [];
  const summary = /<result>([\s\S]*?)<\/result>/.exec(only)?.[1]?.trim();
  return [
    {
      callId,
      agentId,
      failed: status !== "completed",
      toolUses: taggedNumber(only, "tool_uses"),
      durationMs: taggedNumber(only, "duration_ms"),
      summary: summary === undefined || summary === "" ? null : summary,
    },
  ];
}

/** What a user line adds: the person's message (or a notice), the results of tool calls and the background sub-agents it says ended. */
function readUser(line: Fields, uuid: string): Added {
  const blocks = blocksOf(messageOf(line).content);
  return {
    items: writtenForThePerson(line) ? personItems(uuid, blocks) : [],
    results: resultsOf(blocks, line.toolUseResult),
    notified: notifiedBy(line, blocks),
  };
}

/**
 * What an attachment line adds. Claude Code writes no user line for what it hands the agent while a turn runs (its queue
 * operations carry no id and never join the chain); it records it as an attachment of type `queued_command` that holds
 * the text as its prompt. In the `prompt` command mode that is the message the person sent into the running turn. A
 * background sub-agent's end notice that reaches the parent while it is inside a tool call is written the same way,
 * marked as a task notification by its origin, and ends the sub-agent as a notice written as a user line does. Any other
 * queued command (a task's or a tool's message) adds nothing, and every other kind of attachment is context for the model.
 */
function readAttachment(line: Fields, uuid: string): Added {
  const { attachment } = line;
  if (!isFields(attachment) || attachment.type !== "queued_command") return NOTHING;
  const prompt = blocksOf(attachment.prompt);
  if (attachment.commandMode !== "prompt") return { items: [], results: [], notified: notifiedBy(attachment, prompt) };
  if (!writtenForThePerson(attachment)) return NOTHING;
  return { items: personItems(uuid, prompt), results: [], notified: [] };
}

function compactionNotice(line: Fields, uuid: string): TurnItem[] {
  const text = typeof line.content === "string" && line.content.trim() !== "" ? line.content.trim() : COMPACTION_TEXT;
  return [{ kind: "notice", id: uuid, reason: "compaction", text } satisfies NoticeItem];
}

function preservedMessages(value: unknown): Compaction["messages"] {
  if (!isFields(value) || !isName(value.anchorUuid) || !Array.isArray(value.uuids) || !value.uuids.every(isName))
    return null;
  return { anchor: value.anchorUuid, uuids: value.uuids };
}

function preservedSegment(value: unknown): Compaction["segment"] {
  if (!isFields(value) || !isName(value.headUuid) || !isName(value.anchorUuid) || !isName(value.tailUuid)) return null;
  return { head: value.headUuid, anchor: value.anchorUuid, tail: value.tailUuid };
}

/** What a compaction boundary says about the lines it preserved; null for any other line. */
function compactionOf(line: Fields): Compaction | null {
  if (line.type !== "system" || line.subtype !== "compact_boundary") return null;
  const metadata = isFields(line.compactMetadata) ? line.compactMetadata : {};
  return {
    messages: preservedMessages(metadata.preservedMessages),
    segment: preservedSegment(metadata.preservedSegment),
  };
}

/** The lines a system line says the agent took back (a refusal that a fallback model answered). */
const retractedBy = (line: Fields): string[] =>
  line.type === "system" && Array.isArray(line.retractedMessageUuids) ? line.retractedMessageUuids.filter(isName) : [];

type Added = { items: readonly TurnItem[]; results: readonly ResultOf[]; notified: readonly Notified[] };
const NOTHING: Added = { items: [], results: [], notified: [] };

const messageOf = (line: Fields): Fields => (isFields(line.message) ? line.message : {});

const CHAIN_TYPES: readonly unknown[] = ["user", "assistant", "system", "attachment"];

/** Whether the history above a boundary may end at a line of the conversation: a message, a system line or an attachment, but not a fork briefing. */
const isEligible = (line: Fields): boolean =>
  CHAIN_TYPES.includes(line.type) &&
  !(line.type === "attachment" && isFields(line.attachment) && line.attachment.type === "fork_briefing");

/** What a line of the conversation adds to it. */
function addedBy(line: Fields, uuid: string): Added {
  switch (line.type) {
    case "assistant":
      return { items: agentItems(uuid, blocksOf(messageOf(line).content)), results: [], notified: [] };
    case "user":
      return readUser(line, uuid);
    case "attachment":
      return readAttachment(line, uuid);
    case "system":
      return line.subtype === "compact_boundary"
        ? { items: compactionNotice(line, uuid), results: [], notified: [] }
        : NOTHING;
    default:
      return NOTHING;
  }
}

/**
 * Reads a line into what it adds to the conversation; undefined for a line with no uuid, which cannot join the chain.
 * A line of another conversation (a teammate's, or a sub-agent's in a session's transcript) is held but adds nothing.
 */
function readNode(line: Fields, start: number, subAgent: boolean): Node | undefined {
  const { uuid } = line;
  if (!isName(uuid)) return undefined;
  const main = isMainChain(line, subAgent);
  const role = main && (line.type === "assistant" || line.type === "user") ? line.type : "other";
  const message = messageOf(line);
  const own = ownFields(line, uuid, main);
  return {
    uuid,
    parent: nameOrNull(line.parentUuid),
    logicalParent: nameOrNull(line.logicalParentUuid),
    start,
    at: timeOf(line.timestamp),
    main,
    ends: role !== "other" || own.notified.length > 0,
    isAssistant: role === "assistant",
    messageId: role === "assistant" ? nameOrNull(message.id) : null,
    blockIndex: isWhole(line.apiBlockIndex) ? line.apiBlockIndex : null,
    stopReason: typeof message.stop_reason === "string" ? message.stop_reason : null,
    ...own,
  };
}

/** What a line of the conversation shown adds to it; a line of another conversation adds nothing. */
function ownFields(
  line: Fields,
  uuid: string,
  main: boolean,
): Pick<Node, "eligible" | "retracted" | "compaction"> & Added {
  if (!main) return { eligible: false, retracted: [], compaction: null, ...NOTHING };
  return {
    eligible: isEligible(line),
    retracted: retractedBy(line),
    compaction: compactionOf(line),
    ...addedBy(line, uuid),
  };
}

type Reparent = (child: string, parent: string) => void;

/** The lines that continue `parent`, other than `except`, as they stand now. */
const otherChildren = (
  children: ReadonlyMap<string, ReadonlySet<string>>,
  parent: string,
  except: readonly string[],
): string[] => [...(children.get(parent) ?? [])].filter((child) => !except.includes(child));

/** Chains the preserved messages one under the next, the first under the summary; what hung under the summary hangs under the last. */
function relinkMessages(
  messages: NonNullable<Compaction["messages"]>,
  children: ReadonlyMap<string, ReadonlySet<string>>,
  reparent: Reparent,
): void {
  let previous = messages.anchor;
  for (const uuid of messages.uuids) {
    reparent(uuid, previous);
    previous = uuid;
  }
  for (const child of otherChildren(children, messages.anchor, messages.uuids.slice(0, 1))) reparent(child, previous);
}

/** Hangs the head of the preserved run under the summary; what hung under the summary hangs under the run's tail. */
function relinkSegment(
  segment: NonNullable<Compaction["segment"]>,
  children: ReadonlyMap<string, ReadonlySet<string>>,
  reparent: Reparent,
): void {
  reparent(segment.head, segment.anchor);
  for (const child of otherChildren(children, segment.anchor, [segment.head, segment.tail]))
    reparent(child, segment.tail);
}

/** Hangs the lines a compaction preserved under its summary, so the chain after the compaction runs through them. */
function relinkPreserved(
  compaction: Compaction,
  nodes: ReadonlyMap<string, Node>,
  children: ReadonlyMap<string, ReadonlySet<string>>,
  reparent: Reparent,
): void {
  const { messages, segment } = compaction;
  const held = (...uuids: readonly string[]): boolean => uuids.every((uuid) => nodes.has(uuid));
  if (
    messages !== null &&
    messages.uuids.length > 0 &&
    !messages.uuids.includes(messages.anchor) &&
    held(messages.anchor, ...messages.uuids)
  ) {
    relinkMessages(messages, children, reparent);
  } else if (segment !== null && segment.head !== segment.anchor && held(segment.head, segment.anchor, segment.tail)) {
    relinkSegment(segment, children, reparent);
  }
}

/** The line each held line continues, with the lines each compaction preserved relinked under its summary. */
function relinkedParents(nodes: ReadonlyMap<string, Node>, boundaries: readonly Node[]): Map<string, string> {
  const parents = new Map<string, string>();
  const children = new Map<string, Set<string>>();
  const reparent: Reparent = (child, parent) => {
    const old = parents.get(child);
    if (old !== undefined) children.get(old)?.delete(child);
    parents.set(child, parent);
    children.set(parent, (children.get(parent) ?? new Set<string>()).add(child));
  };
  for (const node of nodes.values()) if (node.parent !== null) reparent(node.uuid, node.parent);
  for (const boundary of boundaries)
    if (boundary.compaction !== null) relinkPreserved(boundary.compaction, nodes, children, reparent);
  return parents;
}

/**
 * The branch of the conversation that ends at one line: the lines up its parents, and past each compaction boundary
 * to the history the boundary kept. A line whose parent is not held ends the walk there.
 */
class Branch {
  readonly selected = new Map<string, Node>();
  private readonly nodes: ReadonlyMap<string, Node>;
  private readonly parents: ReadonlyMap<string, string>;
  private readonly expanded = new Set<string>();
  private terminals: Node[] | undefined;

  constructor(nodes: ReadonlyMap<string, Node>, boundaries: readonly Node[]) {
    this.nodes = nodes;
    this.parents = relinkedParents(nodes, boundaries);
  }

  /** Walks up from `start`, through the parents as relinked; then, at each boundary, through the older history it kept, by the parents as written. */
  walk(start: Node): void {
    let segment: { start: Node; written: boolean } | undefined = { start, written: false };
    while (segment !== undefined) segment = this.walkSegment(segment.start, segment.written);
  }

  /** Walks one run of lines; answers where the history above a boundary at its top continues, if it does. */
  private walkSegment(start: Node, written: boolean): { start: Node; written: true } | undefined {
    const walked = new Set<string>();
    for (let current: Node | undefined = start; current !== undefined && !walked.has(current.uuid);) {
      walked.add(current.uuid);
      this.selected.set(current.uuid, current);
      const parent = written ? current.parent : (this.parents.get(current.uuid) ?? null);
      if (parent !== null) {
        current = this.nodes.get(parent);
        continue;
      }
      const older = current.compaction === null ? undefined : this.olderSegment(current);
      return older === undefined ? undefined : { start: older, written: true };
    }
    return undefined;
  }

  /**
   * Where the history continues above a boundary: the line it logically follows when that was written before it,
   * else the last preserved line written before it, else the newest line before it that leads to a message not shown.
   * When the logical parent is not held and nothing preserved says otherwise, the history waits for an earlier page.
   */
  private olderSegment(boundary: Node): Node | undefined {
    if (this.expanded.has(boundary.uuid)) return undefined;
    this.expanded.add(boundary.uuid);
    const before = (uuid: string): Node | undefined => {
      const node = this.nodes.get(uuid);
      return node !== undefined && node.start < boundary.start ? node : undefined;
    };
    const preserved = preservedBefore(boundary.compaction, before);
    const { logicalParent } = boundary;
    if (logicalParent !== null) {
      const earlier = before(logicalParent);
      if (earlier !== undefined) return earlier;
      if (!this.nodes.has(logicalParent) && preserved === undefined) return undefined;
    }
    return preserved ?? this.newestUnshownBefore(boundary);
  }

  /** The newest line written before `boundary` that no line continues and that leads to a message not on the branch yet. */
  private newestUnshownBefore(boundary: Node): Node | undefined {
    const claimed = new Set<string>();
    for (const candidate of this.leaves()) {
      if (
        candidate.start < boundary.start &&
        !this.selected.has(candidate.uuid) &&
        this.firstMessage(candidate, claimed) !== undefined
      )
        return candidate;
    }
    return undefined;
  }

  /** The lines of the conversation that no other line of it continues, newest first. */
  private leaves(): Node[] {
    if (this.terminals === undefined) {
      const eligible = [...this.nodes.values()].filter((node) => node.eligible);
      const continued = new Set(eligible.flatMap((node) => this.parents.get(node.uuid) ?? []));
      this.terminals = eligible.filter((node) => !continued.has(node.uuid)).sort((a, b) => b.start - a.start);
    }
    return this.terminals;
  }

  /** The first user or assistant line on the way up from `start` that is not on the branch; lines walked in vain are `claimed`. */
  private firstMessage(start: Node, claimed: Set<string>): Node | undefined {
    const walked: string[] = [];
    const visited = new Set<string>();
    let found: Node | undefined;
    for (
      let current: Node | undefined = start;
      current !== undefined &&
      !claimed.has(current.uuid) &&
      !this.selected.has(current.uuid) &&
      !visited.has(current.uuid);
    ) {
      visited.add(current.uuid);
      if (current.ends) {
        found = current;
        break;
      }
      walked.push(current.uuid);
      const parent = this.parents.get(current.uuid);
      current = parent === undefined ? undefined : this.nodes.get(parent);
    }
    if (found === undefined) for (const uuid of walked) claimed.add(uuid);
    return found;
  }
}

/** The last preserved line written before the boundary: of the preserved messages, else the head of the preserved run. */
function preservedBefore(compaction: Compaction | null, before: (uuid: string) => Node | undefined): Node | undefined {
  if (compaction === null) return undefined;
  const lastMessage = [...(compaction.messages?.uuids ?? [])]
    .reverse()
    .map(before)
    .find((node) => node !== undefined);
  return lastMessage ?? (compaction.segment === null ? undefined : before(compaction.segment.head));
}

const blockKeyOf = (node: Node): string | undefined =>
  node.messageId !== null && node.blockIndex !== null ? `${node.messageId}:${node.blockIndex}` : undefined;

/** One line per block of a message: the one the branch walked through, else the newest. `nodes` are in the order they were written. */
function withoutDuplicateBlocks(nodes: readonly Node[], walked: ReadonlyMap<string, Node>): Node[] {
  const kept = new Map<string, Node>();
  for (const node of nodes) {
    const key = blockKeyOf(node);
    const earlier = key === undefined ? undefined : kept.get(key);
    if (key !== undefined && (earlier === undefined || walked.has(node.uuid) || !walked.has(earlier.uuid)))
      kept.set(key, node);
  }
  return nodes.filter((node) => {
    const key = blockKeyOf(node);
    return key === undefined || kept.get(key) === node;
  });
}

/** A background sub-agent that a `SendMessage` resumed and no notification has ended since. */
const RESUMED = "resumed";

/**
 * Where a background sub-agent stands at the end of the lines: ended, as its last notification says, or `resumed` when
 * a `SendMessage` woke it after that and it has not ended since.
 */
type Standing = Notified | typeof RESUMED;

/**
 * What became known of the calls of a conversation: each call's result, and where each background sub-agent stands,
 * by the id of the Agent call that started it.
 */
type Outcomes = {
  results: ReadonlyMap<string, ResultOf>;
  standing: ReadonlyMap<string, Standing>;
  calls: AnsweredCalls<ResultOf>;
};

/**
 * A sub-agent that ran on in the background, as its last notification says it ended, or running again when a
 * `SendMessage` resumed it; any other view as it is.
 */
function standingView(view: ToolCallItem["view"], standing: Standing | undefined): ToolCallItem["view"] {
  if (view.kind !== "agent" || standing === undefined) return view;
  if (standing === RESUMED) return { ...view, state: "running", toolUses: null, durationMs: null, summary: null };
  return {
    ...view,
    state: standing.failed ? "failed" : "done",
    toolUses: standing.toolUses,
    durationMs: standing.durationMs,
    summary: standing.summary,
  };
}

/** A call with its result, and its view read from the result and Claude Code's record of it. */
const readAnswer = (call: ToolCallItem, answer: ResultOf): ToolCallItem => ({
  ...call,
  result: answer.result,
  view: toolViewOf(call, answer),
});

/** A call as the conversation shows it now: with its result once it has one, and where its background sub-agent stands. */
function answered(call: ToolCallItem, outcomes: Outcomes): ToolCallItem {
  const answer = outcomes.results.get(call.callId);
  const read = answer === undefined ? call : outcomes.calls.of(call, answer);
  const view = standingView(read.view, outcomes.standing.get(call.callId));
  return view === read.view ? read : { ...read, view };
}

/**
 * Where each background sub-agent of the lines stands, read in the order the lines were written. A `SendMessage` to a
 * sub-agent of the lines puts it back to running until its next notification. A notification that names a call is
 * matched to the sub-agent that call started, or that a `SendMessage` call resumed. A notification that names no such
 * call (a hand-back names none, and one may name a call of no sub-agent) is matched by its task id against the agent id
 * the launch result recorded; one whose task id matches no sub-agent of the lines ends nothing.
 */
class Standings {
  /** The agent id each Agent call's launch result recorded; undefined for a call whose result recorded none. */
  private readonly agentOf = new Map<string, string | undefined>();
  /** The Agent call each `SendMessage` call resumed the sub-agent of. */
  private readonly resumedBy = new Map<string, string>();
  private readonly byCall = new Map<string, Standing>();
  private readonly results: ReadonlyMap<string, ResultOf>;

  constructor(nodes: readonly Node[], results: ReadonlyMap<string, ResultOf>) {
    this.results = results;
    for (const node of nodes)
      for (const item of node.items)
        if (item.kind === "tool-call" && item.view.kind === "agent")
          this.agentOf.set(item.callId, results.get(item.callId)?.record?.agentId);
    for (const node of nodes) {
      node.items.forEach((item) => this.resume(item));
      node.notified.forEach((ended) => this.end(ended));
    }
  }

  /** Where each sub-agent stands, by the id of the Agent call that started it; a sub-agent with no entry has no news. */
  get standing(): ReadonlyMap<string, Standing> {
    return this.byCall;
  }

  /** The Agent call that started the sub-agent with this agent id. */
  private callOf(agentId: string): string | undefined {
    return [...this.agentOf].find(([, recorded]) => recorded === agentId)?.[0];
  }

  /** A `SendMessage` call that was not refused and names a sub-agent of the lines puts that sub-agent back to running. */
  private resume(item: TurnItem): void {
    if (item.kind !== "tool-call" || item.name !== "SendMessage") return;
    if (this.results.get(item.callId)?.result.isError === true || !isName(item.input.to)) return;
    const call = this.callOf(item.input.to);
    if (call === undefined) return;
    this.byCall.set(call, RESUMED);
    this.resumedBy.set(item.callId, call);
  }

  /**
   * A notification ends the sub-agent it is for, when it is one of the lines. The call it names decides first: an Agent
   * call of the lines, or a `SendMessage` call that resumed one. When it names no such call (none at all, or a call of
   * no sub-agent), its task id decides, matched against the agent id each launch recorded. A task id that matches no
   * agent id, such as a background shell task's, ends nothing.
   */
  private end(ended: Notified): void {
    const { callId, agentId } = ended;
    const named = callId !== null && this.agentOf.has(callId) ? callId : undefined;
    const resumed = callId === null ? undefined : this.resumedBy.get(callId);
    const call = named ?? resumed ?? this.callOf(agentId ?? "");
    if (call !== undefined) this.byCall.set(call, ended);
  }
}

/** Puts an item in the open turn, after a person's message starts a new one (or when no turn is open yet); a call gets its result. */
function place(drafts: Draft[], node: Node, item: TurnItem, outcomes: Outcomes): void {
  let open = drafts.at(-1);
  if (open === undefined || item.kind === "person") {
    open = { id: item.id, items: [], startedAt: node.at, endedAt: node.at, ended: false };
    drafts.push(open);
  }
  open.items.push(item.kind === "tool-call" ? answered(item, outcomes) : item);
}

/**
 * Moves a turn's end to a line written in it. The turn has ended when its last assistant message ended with `end_turn`
 * or an interrupt came after it; a later assistant message that wants more reopens it.
 */
function touch(open: Draft, node: Node): void {
  if (node.at !== null) open.endedAt = node.at;
  if (node.isAssistant) open.ended = node.stopReason === "end_turn";
  if (node.items.some((item) => item.kind === "notice" && item.reason === "interrupted")) open.ended = true;
}

/** Adds a node to the list kept under a key, making the list the first time. */
function pushTo(lists: Map<string, Node[]>, key: string, node: Node): void {
  const list = lists.get(key);
  if (list === undefined) lists.set(key, [node]);
  else list.push(node);
}

/**
 * Claude Code's conversation: holds what each transcript line adds and draws the chain that ends at the latest line.
 *
 * Each line is read once, when it first arrives; a line held already (by its place in the file, or by its `uuid`) is
 * skipped without being read. Drawing walks what is held, never the text, and reads a call's output once.
 */
export class ClaudeCodeConversation implements ConversationSource {
  private readonly parse: (text: string) => unknown;
  private readonly subAgent: boolean;
  private nodes = new Map<string, Node>();
  private seen = new Set<number>();
  private byMessage = new Map<string, Node[]>();
  private answering = new Map<string, Node[]>();
  private boundaries: Node[] = [];
  private named = new Set<string>();
  private latest: Node | undefined;
  private drawn: readonly Turn[] | undefined;
  private readonly calls = new AnsweredCalls(readAnswer);
  /** The permission mode of the line written last among those that carry one, with where that line starts. */
  private mode: { name: string; start: number } | undefined;
  /** Claude Code runs a line that starts with an exclamation mark as a shell command. */
  readonly shellPrefix = "!";

  /**
   * @param {ConversationOptions} [options] - The JSON reader to use in place of `JSON.parse`, and whether the
   *   transcript is a sub-agent's own.
   */
  constructor(options: ConversationOptions = {}) {
    this.parse = options.parse ?? ((text) => JSON.parse(text));
    this.subAgent = options.subAgent === true;
  }

  reset(lines: readonly FollowLine[]): void {
    this.nodes = new Map();
    this.seen = new Set();
    this.byMessage = new Map();
    this.answering = new Map();
    this.boundaries = [];
    this.named = new Set();
    this.latest = undefined;
    this.drawn = undefined;
    this.mode = undefined;
    this.take(lines);
  }

  append(lines: readonly FollowLine[]): void {
    this.take(lines, false);
  }

  prepend(lines: readonly FollowLine[]): void {
    this.take(lines, true);
  }

  turns(): readonly Turn[] {
    this.drawn ??= this.draw();
    return this.drawn;
  }

  permissionLabel(): string | undefined {
    const name = this.mode?.name;
    if (name === undefined || name === ORDINARY_MODE) return undefined;
    return name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  }

  /**
   * Reads the lines not held yet. The drawing is made anew when one of them can change it: a line that adds an item or
   * a result, can end the chain, is a boundary or takes lines back, or is continued by a line held already. A page
   * that goes in front always counts, for it can change which lines the chain passes.
   */
  private take(lines: readonly FollowLine[], inFront = true): void {
    for (const line of lines) {
      if (this.seen.has(line.start)) continue;
      this.seen.add(line.start);
      const node = this.read(line);
      if (node === undefined || this.nodes.has(node.uuid)) continue;
      const changes = inFront || this.changesDrawing(node);
      this.hold(node);
      if (changes) this.drawn = undefined;
    }
  }

  /** Whether a line that arrives after the ones held changes what they draw. A line nothing draws and nothing continues does not. */
  private changesDrawing(node: Node): boolean {
    return (
      node.items.length > 0 ||
      node.results.length > 0 ||
      node.notified.length > 0 ||
      node.ends ||
      node.compaction !== null ||
      node.retracted.length > 0 ||
      this.named.has(node.uuid)
    );
  }

  private read(line: FollowLine): Node | undefined {
    let value: unknown;
    try {
      value = this.parse(line.text);
    } catch {
      return undefined;
    }
    if (!isFields(value)) return undefined;
    this.noteMode(value, line.start);
    return readNode(value, line.start, this.subAgent);
  }

  /** Keeps the line's permission mode when it carries one and starts after the line the held mode came from. */
  private noteMode(value: Fields, start: number): void {
    const name = value["permissionMode"];
    if (typeof name === "string" && (this.mode === undefined || start > this.mode.start)) this.mode = { name, start };
  }

  private hold(node: Node): void {
    this.nodes.set(node.uuid, node);
    if (node.parent !== null) this.named.add(node.parent);
    if (node.logicalParent !== null) this.named.add(node.logicalParent);
    if (node.compaction !== null) this.boundaries.push(node);
    if (node.messageId !== null) pushTo(this.byMessage, node.messageId, node);
    for (const { callId } of node.results) pushTo(this.answering, callId, node);
    if (node.ends && (this.latest === undefined || node.start > this.latest.start)) this.latest = node;
  }

  /**
   * The lines of the conversation, in the order they were written: the branch up from the latest line, and what belongs
   * to it, with one line per block of a message and without the lines the agent took back.
   */
  private chain(): Node[] {
    const branch = new Branch(this.nodes, this.boundaries);
    if (this.latest !== undefined) branch.walk(this.latest);
    const walked = new Map(branch.selected);
    for (const node of this.belongingTo(branch.selected)) branch.selected.set(node.uuid, node);
    const ordered = withoutDuplicateBlocks(
      [...branch.selected.values()].sort((a, b) => a.start - b.start),
      walked,
    );
    const retracted = new Set(ordered.flatMap((node) => node.retracted));
    return ordered.filter((node) => !retracted.has(node.uuid));
  }

  /**
   * The lines that belong to the chain but are not on it: the other lines of a message the chain holds a line of, and
   * the result of each of its tool calls that the chain does not pass (parallel calls each hang their result off their
   * own line, and only the last of them is on the chain).
   */
  private belongingTo(selected: ReadonlyMap<string, Node>): Node[] {
    const siblings = [...selected.values()]
      .flatMap((node) => this.byMessage.get(node.messageId ?? "") ?? [])
      .filter((node) => !selected.has(node.uuid));
    const members = [...selected.values(), ...siblings];
    const answered = new Set(members.flatMap((node) => node.results.map(({ callId }) => callId)));
    const unanswered = members.flatMap((node) =>
      node.items.flatMap((item) => (item.kind === "tool-call" && !answered.has(item.callId) ? [item.callId] : [])),
    );
    const answers = unanswered.flatMap(
      (callId) =>
        this.answering
          .get(callId)
          ?.filter((node) => !selected.has(node.uuid))
          .slice(-1) ?? [],
    );
    return [...new Map([...siblings, ...answers].map((node) => [node.uuid, node])).values()];
  }

  private draw(): readonly Turn[] {
    const nodes = this.chain();
    const results = new Map<string, ResultOf>();
    for (const node of nodes) for (const answer of node.results) results.set(answer.callId, answer);
    const { standing } = new Standings(nodes, results);
    const drafts: Draft[] = [];
    for (const node of nodes) {
      for (const item of node.items) place(drafts, node, item, { results, standing, calls: this.calls });
      const open = drafts.at(-1);
      if (open !== undefined) touch(open, node);
    }
    return drafts.map(({ id, items, startedAt, endedAt, ended }, index) => ({
      id,
      items,
      startedAt,
      endedAt,
      finished: index < drafts.length - 1 || ended,
    }));
  }
}
