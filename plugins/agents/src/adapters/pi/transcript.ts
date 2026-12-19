// Pi's adapter of the conversation port: turns the session lines the follower delivers into the turns a chat view
// draws. This is the one file that knows Pi's line shapes. It only maps the lines it is given: it runs no command and
// reads no file.
//
// Each line is one JSON entry with an `id` and a `parentId`; the entries form a tree, and the conversation shown is the
// branch that ends at the latest entry written (Pi appends each new entry under the entry it is at, so the last line is
// where the person is). A message entry holds a `user`, `assistant` or `toolResult` message: an assistant message holds
// every text, reasoning and tool call block of the model's answer (none at all when the request failed or was stopped
// before the first word), and each tool result is an entry of its own. The session header has an `id` too, the session's
// UUID, and no parent, so it is a root of its own that the chain never reaches. It and the entries that carry no message
// (model and thinking changes, labels, names, extension data) add nothing to the conversation.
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
import { diffOf, toolViewOf } from "./tool-views.ts";

/** What the adapter can be given in place of its defaults. */
export type ConversationOptions = {
  /** Reads one line's text as JSON, throwing when it is not; defaults to `JSON.parse`. */
  parse?: (text: string) => unknown;
};

type Fields = Record<string, unknown>;

/** The result of a tool call, as the line that carries it holds it, with the diff Pi recorded beside an edit's result. */
type ResultOf = { callId: string; result: ToolResult; diff: string | undefined };

/** What one line adds to the conversation, kept so the line is never read again. */
type Node = {
  id: string;
  /** The entry this one continues, `parentId`; null for the first entry. */
  parent: string | null;
  /** The byte offset the line starts at in the file: the order lines were written in. */
  start: number;
  at: number | null;
  isAssistant: boolean;
  stopReason: string | null;
  items: readonly TurnItem[];
  results: readonly ResultOf[];
};

/** A turn while it is built. */
type Draft = { id: string; items: TurnItem[]; startedAt: number | null; endedAt: number | null; ended: boolean };

/** Where a call that has no result yet lies, so its result can replace it. */
type Waiting = { draft: Draft; index: number };

const isFields = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);
const isWhole = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const isName = (value: unknown): value is string => typeof value === "string" && value !== "";
const nameOrNull = (value: unknown): string | null => (isName(value) ? value : null);

/** How deep into a tool call's input the adapter looks for parts the helper left out; anything deeper is passed on as it is. */
const MAX_INPUT_DEPTH = 32;
const COMPACTION_TEXT = "Conversation compacted";
/** What Pi writes as the stop reason of an assistant message that wants its tool calls answered before it goes on. */
const TOOL_USE = "toolUse";
/** What Pi writes as the stop reason of an assistant message the person stopped. */
const ABORTED = "aborted";
const INTERRUPTED_TEXT = "Interrupted";
/** Base64 text is four characters for every three bytes. */
const BASE64_RATIO = 3 / 4;

/** The helper's reference to a part it left out, `{"elided":{...}}`, as a part; undefined for any other value. */
function elidedOf(value: unknown): ElidedPart | undefined {
  if (!isFields(value) || !isFields(value.elided)) return undefined;
  const { line, start, end, bytes } = value.elided;
  if (!isWhole(line) || !isWhole(start) || !isWhole(end) || !isWhole(bytes) || end <= start) return undefined;
  return { kind: "elided", line, start, end, bytes };
}

/** The helper's reference to an image, `{"image":{...}}`, as a reference; undefined for any other value. */
function imageReferenceOf(value: unknown): ImageReference | undefined {
  if (!isFields(value) || !isFields(value.image)) return undefined;
  const { line, start, end, bytes, media_type: mediaType } = value.image;
  if (!isWhole(line) || !isWhole(start) || !isWhole(end) || !isWhole(bytes) || end <= start || !isName(mediaType)) return undefined;
  return { kind: "image", line, start, end, mediaType, bytes };
}

/**
 * The reference to an image block's data. Pi writes an image as `{type, data, mimeType}` with the data in base64; the
 * helper replaces that block by its image reference, whatever the data's size, and a helper of an older version left
 * the data out only when it was over 64 KiB. Either way only an image whose data was left out can be fetched later.
 *
 * @param {unknown} block - One content block of a message or a result.
 * @returns {ImageReference | undefined} The line, byte range, media type and size of the data (the decoded size; from
 *   an older helper's elided data, up to two bytes less than the padding says); undefined for any other block, an
 *   image whose data lies in the line, and one with no media type.
 */
function imageOf(block: unknown): ImageReference | undefined {
  const reference = imageReferenceOf(block);
  if (reference !== undefined) return reference;
  if (!isFields(block) || block.type !== "image" || !isName(block.mimeType)) return undefined;
  const data = elidedOf(block.data);
  if (data === undefined) return undefined;
  return { kind: "image", line: data.line, start: data.start, end: data.end, mediaType: block.mimeType, bytes: Math.floor(data.bytes * BASE64_RATIO) };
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

/** The content of a message or a tool result: a string, a list of blocks, or a string the helper left out. */
function readContent(content: unknown): Content {
  const into: Content = { body: [], images: [] };
  if (Array.isArray(content)) for (const block of content) addBlock(into, block);
  else addValue(into.body, content);
  return into;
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

const messageOf = (line: Fields): Fields => (isFields(line.message) ? line.message : {});

function textItem(id: string, block: Fields): AgentTextItem[] {
  const body: TextPart[] = [];
  addValue(body, block.text);
  return body.length > 0 ? [{ kind: "agent-text", id, body }] : [];
}

function callItem(id: string, block: Fields): ToolCallItem[] {
  if (!isName(block.id) || !isName(block.name)) return [];
  const revived = reviveInput(block.arguments);
  const input = isFields(revived) ? revived : {};
  const view = toolViewOf({ name: block.name, input }, { result: null, diff: undefined });
  return [{ kind: "tool-call", id, callId: block.id, name: block.name, input, result: null, view }];
}

/** The items of one block of an assistant message; reasoning and blocks of an unknown type have none. */
function agentItem(id: string, block: unknown): TurnItem[] {
  if (!isFields(block)) return [];
  if (block.type === "text") return textItem(id, block);
  return block.type === "toolCall" ? callItem(id, block) : [];
}

/** The items of an assistant message, one per block that shows, in block order. */
const agentItems = (entryId: string, content: unknown): TurnItem[] =>
  (Array.isArray(content) ? content : []).flatMap((block, index) => agentItem(`${entryId}:${index}`, block));

/**
 * The notice an assistant message leaves when the person stopped it: Pi writes such a message with the stop reason
 * `aborted`, and with no content at all when it was stopped before the first word. Its text is the first line of Pi's
 * reason that holds text: a provider can append its raw reply after that line, which is not for the person to read.
 */
function interruption(id: string, message: Fields): NoticeItem[] {
  if (message.stopReason !== ABORTED) return [];
  const said = typeof message.errorMessage === "string" ? (message.errorMessage.split(/\r?\n/).map((line) => line.trim()).find((line) => line !== "") ?? "") : "";
  return [{ kind: "notice", id: `${id}:interrupted`, reason: "interrupted", text: said === "" ? INTERRUPTED_TEXT : said }];
}

/** The person's message; nothing for a message with neither text nor image. */
function personItems(id: string, content: unknown): TurnItem[] {
  const { body, images } = readContent(content);
  return body.length === 0 && images.length === 0 ? [] : [{ kind: "person", id, body, images } satisfies PersonItem];
}

/** The result of the tool call a `toolResult` message answers; none for a message that names no call. */
function resultsOf(message: Fields): ResultOf[] {
  if (!isName(message.toolCallId)) return [];
  const { body, images } = readContent(message.content);
  return [{ callId: message.toolCallId, result: { body, isError: message.isError === true, images }, diff: diffOf(message.details) }];
}

type Added = { items: readonly TurnItem[]; results: readonly ResultOf[] };
const NOTHING: Added = { items: [], results: [] };

/** What a message entry adds; a shell command the person ran, and any other role, add nothing. */
function addedByMessage(message: Fields, id: string): Added {
  switch (message.role) {
    case "user":
      return { items: personItems(id, message.content), results: [] };
    case "assistant":
      return { items: [...agentItems(id, message.content), ...interruption(id, message)], results: [] };
    case "toolResult":
      return { items: [], results: resultsOf(message) };
    default:
      return NOTHING;
  }
}

/** What an entry adds to the conversation. */
function addedBy(line: Fields, id: string): Added {
  switch (line.type) {
    case "message":
      return addedByMessage(messageOf(line), id);
    case "compaction":
      return { items: [{ kind: "notice", id, reason: "compaction", text: COMPACTION_TEXT } satisfies NoticeItem], results: [] };
    default:
      return NOTHING;
  }
}

/** Reads a line into what it adds to the conversation; undefined for a line with no id, which cannot join the chain. */
function readNode(line: Fields, start: number): Node | undefined {
  const { id } = line;
  if (!isName(id)) return undefined;
  const message = messageOf(line);
  const isAssistant = line.type === "message" && message.role === "assistant";
  return {
    id,
    parent: nameOrNull(line.parentId),
    start,
    at: timeOf(line.timestamp),
    isAssistant,
    stopReason: isAssistant ? nameOrNull(message.stopReason) : null,
    ...addedBy(line, id),
  };
}

/** A call with its result, and its view read anew from the result and the diff Pi recorded. */
function answered(call: ToolCallItem, { result, diff }: ResultOf): ToolCallItem {
  return { ...call, result, view: toolViewOf(call, { result, diff }) };
}

/** Puts an item in the open turn, after a person's message starts a new one (or when no turn is open yet). */
function place(drafts: Draft[], node: Node, item: TurnItem, waiting: Map<string, Waiting>): void {
  let open = drafts.at(-1);
  if (open === undefined || item.kind === "person") {
    open = { id: item.id, items: [], startedAt: node.at, endedAt: node.at, ended: false };
    drafts.push(open);
  }
  if (item.kind === "tool-call") waiting.set(item.callId, { draft: open, index: open.items.length });
  open.items.push(item);
}

/** Gives the oldest call still waiting under the result's id its result; a result that answers no call held is left out. */
function settle(waiting: Map<string, Waiting>, answer: ResultOf): void {
  const held = waiting.get(answer.callId);
  if (held === undefined) return;
  waiting.delete(answer.callId);
  const call = held.draft.items[held.index];
  if (call?.kind === "tool-call") held.draft.items[held.index] = answered(call, answer);
}

/**
 * Moves a turn's end to an entry written in it. The turn has ended when its last assistant message did not ask for its
 * tool calls to be answered; a later assistant message that does reopens it.
 */
function touch(open: Draft, node: Node): void {
  if (node.at !== null) open.endedAt = node.at;
  if (node.isAssistant) open.ended = node.stopReason !== null && node.stopReason !== TOOL_USE;
}

const hasPendingCall = (items: readonly TurnItem[]): boolean => items.some(item => item.kind === "tool-call" && item.result === null);

/**
 * Pi's conversation: holds what each session line adds and draws the chain that ends at the latest entry.
 *
 * Each line is read once, when it first arrives; a line held already (by its place in the file, or by its `id`) is
 * skipped without being read. Drawing walks what is held, never the text.
 */
export class PiConversation implements ConversationSource {
  private readonly parse: (text: string) => unknown;
  private nodes = new Map<string, Node>();
  private seen = new Set<number>();
  /** The ids some held entry names as its parent, so an entry that arrives after its child still changes the drawing. */
  private named = new Set<string>();
  private latest: Node | undefined;
  private drawn: readonly Turn[] | undefined;
  /** Pi runs a line the person starts with an exclamation mark as a shell command (two marks keep its output from the model). */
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
    this.named = new Set();
    this.latest = undefined;
    this.drawn = undefined;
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

  /** Pi has no permission modes to report. */
  permissionLabel(): string | undefined {
    return undefined;
  }

  /**
   * Reads the lines not held yet. The drawing is made anew when one of them can change it: an entry that adds an item
   * or a result, is an assistant message (which can end the turn though it draws nothing), is continued by an entry
   * held already, or ends a branch other than the one drawn. A page that goes in
   * front always counts, for it can change which entries the chain passes.
   */
  private take(lines: readonly FollowLine[], inFront = true): void {
    for (const line of lines) {
      if (this.seen.has(line.start)) continue;
      this.seen.add(line.start);
      const node = this.read(line);
      if (node === undefined || this.nodes.has(node.id)) continue;
      const changes = inFront || this.changesDrawing(node);
      this.hold(node);
      if (changes) this.drawn = undefined;
    }
  }

  /** Whether an entry that arrives after the ones held changes what they draw. One that draws nothing, is no assistant message and extends the latest entry does not. */
  private changesDrawing(node: Node): boolean {
    const extendsLatest = this.latest === undefined || node.start < this.latest.start || node.parent === this.latest.id;
    return node.items.length > 0 || node.results.length > 0 || node.isAssistant || this.named.has(node.id) || !extendsLatest;
  }

  private read(line: FollowLine): Node | undefined {
    let value: unknown;
    try {
      value = this.parse(line.text);
    } catch {
      return undefined;
    }
    return isFields(value) ? readNode(value, line.start) : undefined;
  }

  private hold(node: Node): void {
    this.nodes.set(node.id, node);
    if (node.parent !== null) this.named.add(node.parent);
    if (this.latest === undefined || node.start > this.latest.start) this.latest = node;
  }

  /** The entries of the branch that ends at the latest entry, in the order they were written; an entry whose parent is not held ends the walk there. */
  private chain(): Node[] {
    const branch: Node[] = [];
    const walked = new Set<string>();
    for (let current = this.latest; current !== undefined && !walked.has(current.id); current = current.parent === null ? undefined : this.nodes.get(current.parent)) {
      walked.add(current.id);
      branch.push(current);
    }
    return branch.reverse();
  }

  private draw(): readonly Turn[] {
    const drafts: Draft[] = [];
    const waiting = new Map<string, Waiting>();
    for (const node of this.chain()) {
      for (const item of node.items) place(drafts, node, item, waiting);
      for (const answer of node.results) settle(waiting, answer);
      const open = drafts.at(-1);
      if (open !== undefined && (node.items.length > 0 || node.results.length > 0 || node.isAssistant)) touch(open, node);
    }
    return drafts.map(({ id, items, startedAt, endedAt, ended }, index) => ({
      id,
      items,
      startedAt,
      endedAt,
      finished: index < drafts.length - 1 || (ended && !hasPendingCall(items)),
    }));
  }
}
