// Claude Code's adapter of the conversation port: turns the transcript lines the follower delivers into the turns a chat
// view draws. This is the one file that knows Claude Code's line shapes. It only maps the lines it is given: it runs no
// command and reads no file.
//
// Each line is one JSON record with a `uuid` and a `parentUuid`; the records form a tree, and the conversation shown is
// the branch that ends at the latest user or assistant line. Claude Code writes one assistant line per content block of
// a message, all with the message's id, and the result of a tool call as a user line of its own.
import type { FollowLine } from "../../follow/records.ts";
import type {
  AgentTextItem,
  ConversationSource,
  ElidedPart,
  ImageReference,
  NoticeItem,
  PersonItem,
  TextPart,
  ToolCallItem,
  ToolResult,
  Turn,
  TurnItem,
} from "../../port/conversation.ts";
import { recordOf, toolViewOf, type CallRecord } from "./tool-views.ts";

/** What the adapter can be given in place of its defaults. */
export type ConversationOptions = {
  /** Reads one line's text as JSON, throwing when it is not; defaults to `JSON.parse`. */
  parse?: (text: string) => unknown;
};

type Fields = Record<string, unknown>;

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
  /** A user or assistant line of the main conversation: a line the chain can end at. */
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
};

/** A turn while it is built. */
type Draft = { id: string; items: TurnItem[]; startedAt: number | null; endedAt: number | null; ended: boolean };

const isFields = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);
const isWhole = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const isName = (value: unknown): value is string => typeof value === "string" && value !== "";

/** How deep into a tool call's input the adapter looks for parts the helper left out; anything deeper is passed on as it is. */
const MAX_INPUT_DEPTH = 32;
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

/** The helper's reference to a part it left out, `{"elided":{...}}`, as a part; undefined for any other value. */
function elidedOf(value: unknown): ElidedPart | undefined {
  if (!isFields(value) || !isFields(value.elided)) return undefined;
  const { line, start, end, bytes } = value.elided;
  if (!isWhole(line) || !isWhole(start) || !isWhole(end) || !isWhole(bytes) || end <= start) return undefined;
  return { kind: "elided", line, start, end, bytes };
}

/** The helper's reference to an image, `{"image":{...}}`, as a reference; undefined for any other value. */
function imageOf(value: unknown): ImageReference | undefined {
  if (!isFields(value) || !isFields(value.image)) return undefined;
  const { line, start, end, bytes, media_type: mediaType } = value.image;
  if (!isWhole(line) || !isWhole(start) || !isWhole(end) || !isWhole(bytes) || end <= start || !isName(mediaType)) return undefined;
  return { kind: "image", line, start, end, mediaType, bytes };
}

/** Appends text to a body, joining it to the run before it. */
function addText(parts: TextPart[], text: string): void {
  const last = parts.at(-1);
  if (text === "") return;
  if (last?.kind === "text") parts[parts.length - 1] = { kind: "text", text: last.text + text };
  else parts.push({ kind: "text", text });
}

const addPart = (parts: TextPart[], part: TextPart): void => (part.kind === "text" ? addText(parts, part.text) : void parts.push(part));

/** What a content value says: text, as a string or a part the helper left out. */
function addValue(parts: TextPart[], value: unknown): void {
  if (typeof value === "string") return addText(parts, value);
  const elided = elidedOf(value);
  if (elided !== undefined) parts.push(elided);
}

/** The text and the images a message or a tool result holds. */
type Content = { body: TextPart[]; images: ImageReference[] };

/** Adds what a content block says: an image's reference, or its text after a line break when text came before. */
function addBlock(into: Content, block: unknown): void {
  const image = imageOf(block);
  if (image !== undefined) {
    into.images.push(image);
    return;
  }
  if (!isFields(block) || block.type !== "text") return;
  const piece: TextPart[] = [];
  addValue(piece, block.text);
  if (piece.length > 0 && into.body.length > 0) addText(into.body, "\n");
  for (const part of piece) addPart(into.body, part);
}

/** The text and the images of a list of content blocks; the text of separate blocks is joined by a line break. */
function readBlocks(blocks: readonly unknown[]): Content {
  const content: Content = { body: [], images: [] };
  for (const block of blocks) addBlock(content, block);
  return content;
}

/** The content of a message or a tool result: a string, a list of blocks, or a string the helper left out. */
function readContent(content: unknown): Content {
  if (Array.isArray(content)) return readBlocks(content);
  const body: TextPart[] = [];
  addValue(body, content);
  return { body, images: [] };
}

/** A tool call's input with each string the helper left out replaced by its part. */
function reviveInput(value: unknown, depth = 0): unknown {
  if (depth > MAX_INPUT_DEPTH) return value;
  if (Array.isArray(value)) return value.map(item => reviveInput(item, depth + 1));
  if (!isFields(value)) return value;
  return elidedOf(value) ?? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, reviveInput(item, depth + 1)]));
}

const timeOf = (value: unknown): number | null => {
  const time = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isFinite(time) ? time : null;
};

/** The blocks of a message's content; a plain string is one text block. */
const blocksOf = (content: unknown): unknown[] => (typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content : []);

function textItem(id: string, block: Fields): AgentTextItem[] {
  const body: TextPart[] = [];
  addValue(body, block.text);
  return body.length > 0 ? [{ kind: "agent-text", id, body }] : [];
}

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
const agentItems = (uuid: string, blocks: readonly unknown[]): TurnItem[] => blocks.flatMap((block, index) => agentItem(`${uuid}:${index}`, block));

/**
 * The results of the tool calls a user line answers. The line's `toolUseResult` is Claude Code's record of the one call
 * it answers, so what a view reads of it goes with the result only when the line answers exactly one; a line answering
 * more leaves each call's view to its input. Only the parsed fields are kept, never the record itself.
 */
function resultsOf(blocks: readonly unknown[], recorded: unknown): ResultOf[] {
  const answers = blocks.filter((block): block is Fields & { tool_use_id: string } => isFields(block) && block.type === "tool_result" && isName(block.tool_use_id));
  const record = answers.length === 1 ? recordOf(reviveInput(recorded)) : undefined;
  return answers.map(block => {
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
const plainText = (body: readonly TextPart[]): string | undefined => (body.length === 1 && body[0]?.kind === "text" ? body[0].text.trim() : undefined);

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
  const { body, images } = readBlocks(blocks.filter(block => !isFields(block) || block.type !== "tool_result"));
  const only = plainText(body);
  if (only?.startsWith(INTERRUPT_MARKER)) return [{ kind: "notice", id: uuid, reason: "interrupted", text: only } satisfies NoticeItem];
  const shown = shownText(body, only);
  if (shown === undefined || (shown.length === 0 && images.length === 0)) return [];
  return [{ kind: "person", id: uuid, body: shown, images } satisfies PersonItem];
}

/** What a user line adds: the person's message (or a notice) and the results of tool calls. */
function readUser(line: Fields, uuid: string): { items: TurnItem[]; results: ResultOf[] } {
  const blocks = blocksOf(messageOf(line).content);
  return { items: writtenForThePerson(line) ? personItems(uuid, blocks) : [], results: resultsOf(blocks, line.toolUseResult) };
}

function compactionNotice(line: Fields, uuid: string): TurnItem[] {
  const text = typeof line.content === "string" && line.content.trim() !== "" ? line.content.trim() : COMPACTION_TEXT;
  return [{ kind: "notice", id: uuid, reason: "compaction", text } satisfies NoticeItem];
}

const nameOrNull = (value: unknown): string | null => (isName(value) ? value : null);

function preservedMessages(value: unknown): Compaction["messages"] {
  if (!isFields(value) || !isName(value.anchorUuid) || !Array.isArray(value.uuids) || !value.uuids.every(isName)) return null;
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
  return { messages: preservedMessages(metadata.preservedMessages), segment: preservedSegment(metadata.preservedSegment) };
}

/** The lines a system line says the agent took back (a refusal that a fallback model answered). */
const retractedBy = (line: Fields): string[] => (line.type === "system" && Array.isArray(line.retractedMessageUuids) ? line.retractedMessageUuids.filter(isName) : []);

type Added = { items: readonly TurnItem[]; results: readonly ResultOf[] };
const NOTHING: Added = { items: [], results: [] };

/** Whether a line belongs to the conversation the person has with the agent, and not to a sub-agent or a teammate. */
const isMain = (line: Fields): boolean => line.isSidechain !== true && !isName(line.teamName);

/** Which part of the conversation a line is: the main one's user or assistant side, or something else (another agent's line, a link). */
const roleOf = (line: Fields): "assistant" | "user" | "other" => (isMain(line) && (line.type === "assistant" || line.type === "user") ? line.type : "other");

const messageOf = (line: Fields): Fields => (isFields(line.message) ? line.message : {});

const CHAIN_TYPES: readonly unknown[] = ["user", "assistant", "system", "attachment"];

/** Whether the history above a boundary may end at the line: a line of the main conversation that is a message, a system line or an attachment, but not a fork briefing. */
const isEligible = (line: Fields): boolean =>
  isMain(line) && CHAIN_TYPES.includes(line.type) && !(line.type === "attachment" && isFields(line.attachment) && line.attachment.type === "fork_briefing");

/** What a line adds to the conversation; a line of a sub-agent or a teammate adds nothing. */
function addedBy(line: Fields, uuid: string): Added {
  if (!isMain(line)) return NOTHING;
  switch (line.type) {
    case "assistant":
      return { items: agentItems(uuid, blocksOf(messageOf(line).content)), results: [] };
    case "user":
      return readUser(line, uuid);
    case "system":
      return line.subtype === "compact_boundary" ? { items: compactionNotice(line, uuid), results: [] } : NOTHING;
    default:
      return NOTHING;
  }
}

/** Reads a line into what it adds to the conversation; undefined for a line with no uuid, which cannot join the chain. */
function readNode(line: Fields, start: number): Node | undefined {
  const { uuid } = line;
  if (!isName(uuid)) return undefined;
  const role = roleOf(line);
  const message = messageOf(line);
  const main = isMain(line);
  return {
    uuid,
    parent: nameOrNull(line.parentUuid),
    logicalParent: nameOrNull(line.logicalParentUuid),
    start,
    at: timeOf(line.timestamp),
    main,
    ends: role !== "other",
    eligible: isEligible(line),
    isAssistant: role === "assistant",
    messageId: role === "assistant" ? nameOrNull(message.id) : null,
    blockIndex: isWhole(line.apiBlockIndex) ? line.apiBlockIndex : null,
    stopReason: typeof message.stop_reason === "string" ? message.stop_reason : null,
    retracted: main ? retractedBy(line) : [],
    compaction: main ? compactionOf(line) : null,
    ...addedBy(line, uuid),
  };
}

type Reparent = (child: string, parent: string) => void;

/** The lines that continue `parent`, other than `except`, as they stand now. */
const otherChildren = (children: ReadonlyMap<string, ReadonlySet<string>>, parent: string, except: readonly string[]): string[] =>
  [...(children.get(parent) ?? [])].filter(child => !except.includes(child));

/** Chains the preserved messages one under the next, the first under the summary; what hung under the summary hangs under the last. */
function relinkMessages(messages: NonNullable<Compaction["messages"]>, children: ReadonlyMap<string, ReadonlySet<string>>, reparent: Reparent): void {
  let previous = messages.anchor;
  for (const uuid of messages.uuids) {
    reparent(uuid, previous);
    previous = uuid;
  }
  for (const child of otherChildren(children, messages.anchor, messages.uuids.slice(0, 1))) reparent(child, previous);
}

/** Hangs the head of the preserved run under the summary; what hung under the summary hangs under the run's tail. */
function relinkSegment(segment: NonNullable<Compaction["segment"]>, children: ReadonlyMap<string, ReadonlySet<string>>, reparent: Reparent): void {
  reparent(segment.head, segment.anchor);
  for (const child of otherChildren(children, segment.anchor, [segment.head, segment.tail])) reparent(child, segment.tail);
}

/** Hangs the lines a compaction preserved under its summary, so the chain after the compaction runs through them. */
function relinkPreserved(compaction: Compaction, nodes: ReadonlyMap<string, Node>, children: ReadonlyMap<string, ReadonlySet<string>>, reparent: Reparent): void {
  const { messages, segment } = compaction;
  const held = (...uuids: readonly string[]): boolean => uuids.every(uuid => nodes.has(uuid));
  if (messages !== null && messages.uuids.length > 0 && !messages.uuids.includes(messages.anchor) && held(messages.anchor, ...messages.uuids)) {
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
  for (const boundary of boundaries) if (boundary.compaction !== null) relinkPreserved(boundary.compaction, nodes, children, reparent);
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
    for (let current: Node | undefined = start; current !== undefined && !walked.has(current.uuid); ) {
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
      if (candidate.start < boundary.start && !this.selected.has(candidate.uuid) && this.firstMessage(candidate, claimed) !== undefined) return candidate;
    }
    return undefined;
  }

  /** The lines of the conversation that no other line of it continues, newest first. */
  private leaves(): Node[] {
    if (this.terminals === undefined) {
      const eligible = [...this.nodes.values()].filter(node => node.eligible);
      const continued = new Set(eligible.flatMap(node => this.parents.get(node.uuid) ?? []));
      this.terminals = eligible.filter(node => !continued.has(node.uuid)).sort((a, b) => b.start - a.start);
    }
    return this.terminals;
  }

  /** The first user or assistant line on the way up from `start` that is not on the branch; lines walked in vain are `claimed`. */
  private firstMessage(start: Node, claimed: Set<string>): Node | undefined {
    const walked: string[] = [];
    const visited = new Set<string>();
    let found: Node | undefined;
    for (let current: Node | undefined = start; current !== undefined && !claimed.has(current.uuid) && !this.selected.has(current.uuid) && !visited.has(current.uuid); ) {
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
  const lastMessage = [...(compaction.messages?.uuids ?? [])].reverse().map(before).find(node => node !== undefined);
  return lastMessage ?? (compaction.segment === null ? undefined : before(compaction.segment.head));
}

const blockKeyOf = (node: Node): string | undefined => (node.messageId !== null && node.blockIndex !== null ? `${node.messageId}:${node.blockIndex}` : undefined);

/** One line per block of a message: the one the branch walked through, else the newest. `nodes` are in the order they were written. */
function withoutDuplicateBlocks(nodes: readonly Node[], walked: ReadonlyMap<string, Node>): Node[] {
  const kept = new Map<string, Node>();
  for (const node of nodes) {
    const key = blockKeyOf(node);
    const earlier = key === undefined ? undefined : kept.get(key);
    if (key !== undefined && (earlier === undefined || walked.has(node.uuid) || !walked.has(earlier.uuid))) kept.set(key, node);
  }
  return nodes.filter(node => {
    const key = blockKeyOf(node);
    return key === undefined || kept.get(key) === node;
  });
}

/** A call with its result, and its view read anew from the result and Claude Code's record of it. */
function answered(call: ToolCallItem, answer: ResultOf | undefined): ToolCallItem {
  return answer === undefined ? call : { ...call, result: answer.result, view: toolViewOf(call, answer) };
}

/** Puts an item in the open turn, after a person's message starts a new one (or when no turn is open yet); a call gets its result. */
function place(drafts: Draft[], node: Node, item: TurnItem, results: ReadonlyMap<string, ResultOf>): void {
  let open = drafts.at(-1);
  if (open === undefined || item.kind === "person") {
    open = { id: item.id, items: [], startedAt: node.at, endedAt: node.at, ended: false };
    drafts.push(open);
  }
  open.items.push(item.kind === "tool-call" ? answered(item, results.get(item.callId)) : item);
}

/**
 * Moves a turn's end to a line written in it. The turn has ended when its last assistant message ended with `end_turn`
 * or an interrupt came after it; a later assistant message that wants more reopens it.
 */
function touch(open: Draft, node: Node): void {
  if (node.at !== null) open.endedAt = node.at;
  if (node.isAssistant) open.ended = node.stopReason === "end_turn";
  if (node.items.some(item => item.kind === "notice" && item.reason === "interrupted")) open.ended = true;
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
 * skipped without being read. Drawing walks what is held, never the text.
 */
export class ClaudeCodeConversation implements ConversationSource {
  private readonly parse: (text: string) => unknown;
  private nodes = new Map<string, Node>();
  private seen = new Set<number>();
  private byMessage = new Map<string, Node[]>();
  private answering = new Map<string, Node[]>();
  private boundaries: Node[] = [];
  private named = new Set<string>();
  private latest: Node | undefined;
  private drawn: readonly Turn[] | undefined;
  /** The permission mode of the line written last among those that carry one, with where that line starts. */
  private mode: { name: string; start: number } | undefined;
  /** Claude Code runs a line that starts with an exclamation mark as a shell command. */
  readonly shellPrefix = "!";

  /**
   * @param {ConversationOptions} [options] - The JSON reader to use in place of `JSON.parse`.
   */
  constructor(options: ConversationOptions = {}) {
    this.parse = options.parse ?? (text => JSON.parse(text));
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
    return node.items.length > 0 || node.results.length > 0 || node.ends || node.compaction !== null || node.retracted.length > 0 || this.named.has(node.uuid);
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
    return readNode(value, line.start);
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
    const ordered = withoutDuplicateBlocks([...branch.selected.values()].sort((a, b) => a.start - b.start), walked);
    const retracted = new Set(ordered.flatMap(node => node.retracted));
    return ordered.filter(node => !retracted.has(node.uuid));
  }

  /**
   * The lines that belong to the chain but are not on it: the other lines of a message the chain holds a line of, and
   * the result of each of its tool calls that the chain does not pass (parallel calls each hang their result off their
   * own line, and only the last of them is on the chain).
   */
  private belongingTo(selected: ReadonlyMap<string, Node>): Node[] {
    const siblings = [...selected.values()].flatMap(node => this.byMessage.get(node.messageId ?? "") ?? []).filter(node => !selected.has(node.uuid));
    const members = [...selected.values(), ...siblings];
    const answered = new Set(members.flatMap(node => node.results.map(({ callId }) => callId)));
    const unanswered = members.flatMap(node => node.items.flatMap(item => (item.kind === "tool-call" && !answered.has(item.callId) ? [item.callId] : [])));
    const answers = unanswered.flatMap(callId => this.answering.get(callId)?.filter(node => !selected.has(node.uuid)).slice(-1) ?? []);
    return [...new Map([...siblings, ...answers].map(node => [node.uuid, node])).values()];
  }

  private draw(): readonly Turn[] {
    const nodes = this.chain();
    const results = new Map<string, ResultOf>();
    for (const node of nodes) for (const answer of node.results) results.set(answer.callId, answer);
    const drafts: Draft[] = [];
    for (const node of nodes) {
      for (const item of node.items) place(drafts, node, item, results);
      const open = drafts.at(-1);
      if (open !== undefined) touch(open, node);
    }
    return drafts.map(({ id, items, startedAt, endedAt, ended }, index) => ({ id, items, startedAt, endedAt, finished: index < drafts.length - 1 || ended }));
  }
}
