// Claude Code's adapter of the conversation port: turns the transcript lines the follower delivers into the turns a chat
// view draws. This is the one file that knows Claude Code's line shapes. It only maps the lines it is given: it runs no
// command and reads no file.
//
// Each line is one JSON record with a `uuid` and a `parentUuid`; the records form a tree, and the conversation shown is
// the branch that ends at the latest user or assistant line. Claude Code writes one assistant line per content block of
// a message, all with the message's id, and the result of a tool call as a user line of its own.
import {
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
  type Turn,
  type TurnItem,
} from "@herdr-ade/agent-port";
import { DrawnChain, HeldLines } from "./drawn-chain.ts";
import { newReadCalls } from "./drawn-turns.ts";
import { isMainChain } from "./main-chain.ts";
import { recordOf, toolViewOf } from "./tool-views.ts";
import type { Compaction, Node, Notified, ResultOf } from "./transcript-node.ts";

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

/**
 * Claude Code's conversation: holds what each transcript line adds and draws the chain that ends at the latest line.
 *
 * Each line is read once, when it first arrives; a line held already (by its place in the file, or by its `uuid`) is
 * skipped without being read. Drawing never reads the text, and reads a call's output once. A line that continues what is
 * drawn joins it at a cost that does not grow with the lines held (`./drawn-chain.ts`).
 */
export class ClaudeCodeConversation implements ConversationSource {
  private readonly parse: (text: string) => unknown;
  private readonly subAgent: boolean;
  private held = new HeldLines();
  private seen = new Set<number>();
  /** The lines shown, as turns; undefined while they are to be found again among all those held. */
  private chain: DrawnChain | undefined;
  private readonly calls = newReadCalls();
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
    this.held = new HeldLines();
    this.seen = new Set();
    this.chain = undefined;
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
    this.chain ??= new DrawnChain(this.held, this.calls);
    return this.chain.turns();
  }

  permissionLabel(): string | undefined {
    const name = this.mode?.name;
    if (name === undefined || name === ORDINARY_MODE) return undefined;
    return name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  }

  /**
   * Reads the lines not held yet. Each joins the lines shown when it only continues them; when it changes which lines
   * those are, they are found again at the next draw. A page that goes in front always has them found again, and so does a
   * line that one held already names.
   */
  private take(lines: readonly FollowLine[], inFront = true): void {
    for (const line of lines) {
      if (this.seen.has(line.start)) continue;
      this.seen.add(line.start);
      const node = this.read(line);
      if (node === undefined || this.held.nodes.has(node.uuid)) continue;
      const plain = !inFront && !this.held.isNamed(node.uuid);
      this.held.hold(node);
      if (!plain || this.chain?.extend(node) !== true) this.chain = undefined;
    }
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
}
