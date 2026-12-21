/**
 * The reference filter: what every follow arm (the sh/awk script and the Rust helper)
 * must deliver for a byte range of a Claude Code transcript, and the reference usage scan.
 *
 * A range is cut into whole lines (a trailing partial line waits for its newline). Each line keeps its start byte and
 * its end byte, which is the byte after its newline, so the next line starts where it ends. Then, by plain text
 * rules that read the line's JSON strings and brackets and never parse it into values:
 *
 * - A line whose top-level `type` is a bookkeeping type is dropped. So is an `attachment` line whose
 *   `attachment.type` is a kind the harness writes as context. Unknown types and kinds stay.
 * - An image part written in Claude Code's compact form
 *   `{"type":"image","source":{"type":"base64","media_type":M,"data":D}}` (M of letters, digits and `.+/-`, D of
 *   base64 characters) is replaced by `{"image":{"line","start","end","media_type","bytes"}}`: `line` is the byte
 *   where the line starts in the file, `start` and `end` the range of D in the file, and `bytes` its decoded size.
 * - Any other string value longer than 64 KiB (counted as written, escapes included) is replaced by
 *   `{"elided":{"line","start","end","bytes"}}`, `start` and `end` being the range of its text between the quotes.
 *   An object key is never replaced.
 * - A line with a string that never closes is delivered unchanged.
 *
 * Every other byte of a delivered line is the transcript's own. Strings are the only thing the rules count, so a
 * list of 100,000 small strings is delivered whole.
 */

/** The longest string value kept in a line, in bytes. */
export const OVERSIZED_PART_BYTES = 64 * 1024;

/** The bytes of delivered lines after which a range stops and reports that it has more. */
export const DEFAULT_BUDGET = 4 << 20;

/**
 * Line types Claude Code writes around a request or to keep its own state; none is a turn of the conversation:
 * - `api-request`, `api-request-blob`, `api-request-route`, `api-request-shape`: copies of what was sent to the API
 *   (the request's parameters, its messages, the route and credential kind, its shape hash); the turns are the
 *   `user` and `assistant` lines;
 * - `atis-latch`: a flag the harness sets once per request;
 * - `last-prompt`: a pointer to the leaf line, kept for resuming;
 * - `queue-operation`: the harness's queue of prompts typed while the agent works; the prompt shows as its own
 *   `user` line when it runs;
 * - `tools-used`: the list of tool names a request offered.
 */
export const BOOKKEEPING_LINE_TYPES = [
  "api-request",
  "api-request-blob",
  "api-request-route",
  "api-request-shape",
  "atis-latch",
  "last-prompt",
  "queue-operation",
  "tools-used",
];

/**
 * Kinds of `attachment` line that put context in front of the model (the system prompt snapshot, the date, the
 * environment, the model's identity, the skill and agent lists, the deferred tool list, the session context, a
 * remote session's change summary); none is a turn. Other kinds (a queued command, an edited file, hook output)
 * can be shown to the person and stay.
 */
export const BOOKKEEPING_ATTACHMENT_TYPES = [
  "agent_listing_delta",
  "date",
  "deferred_tools_delta",
  "environment",
  "model",
  "prompt_snapshot",
  "remote_session_change",
  "session_context",
  "skill_listing",
];

const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const NEWLINE = 0x0a;
const IMAGE_PART =
  /\{"type":"image","source":\{"type":"base64","media_type":"([A-Za-z0-9.+/-]+)","data":"([A-Za-z0-9+/=]*)"\}\}/y;
const ID = /^[A-Za-z0-9_.-]{1,128}$/;

function isWhitespace(byte) {
  return byte === 0x20 || byte === 0x09 || byte === 0x0d || byte === NEWLINE;
}

const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;
const OPEN_BRACKET = 0x5b;
const CLOSE_BRACKET = 0x5d;
const COLON = 0x3a;

function skipWhitespace(line, from) {
  let at = from;
  while (at < line.length && isWhitespace(line.charCodeAt(at))) at += 1;
  return at;
}

/** The index of the quote that closes the string opened at `at`, or a value past the line's end when none does. */
function stringEnd(line, at) {
  let end = at + 1;
  while (end < line.length && line.charCodeAt(end) !== QUOTE) end += line.charCodeAt(end) === BACKSLASH ? 2 : 1;
  return end;
}

function stringValueAfter(line, from) {
  const at = skipWhitespace(line, from);
  if (line.charCodeAt(at) !== QUOTE) return undefined;
  const end = stringEnd(line, at);
  return end < line.length ? line.slice(at + 1, end) : undefined;
}

function decodedSize(data) {
  const padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
  return Math.floor((data.length * 3) / 4) - padding;
}

/** The span of an image part in Claude Code's compact form that starts at `at`, when one does. */
function imageSpanAt(line, at) {
  IMAGE_PART.lastIndex = at;
  const image = IMAGE_PART.exec(line);
  if (!image) return undefined;
  const [whole, mediaType, data] = image;
  const start = at + whole.length - 3 - data.length;
  return {
    from: at,
    to: at + whole.length,
    image: { mediaType, start, end: start + data.length, bytes: decodedSize(data) },
  };
}

/** Notes an object key that opens a value: the root key being read, and the `type` of the line or of its attachment. */
function noteKey(line, after, content, scan) {
  if (scan.depth === 1) scan.rootKey = content;
  if (content !== "type") return;
  const value = stringValueAfter(line, after + 1);
  if (value === undefined) return;
  if (scan.depth === 1 && scan.lineType === undefined) scan.lineType = value;
  if (scan.depth === 2 && scan.rootKey === "attachment" && scan.attachmentType === undefined)
    scan.attachmentType = value;
}

/** Reads the string that opens at `at`; returns where the walk goes on, or none when the string never closes. */
function scanString(line, at, scan) {
  const end = stringEnd(line, at);
  if (end >= line.length) return undefined;
  const content = line.slice(at + 1, end);
  const after = skipWhitespace(line, end + 1);
  if (line.charCodeAt(after) === COLON) noteKey(line, after, content, scan);
  else if (content.length > OVERSIZED_PART_BYTES)
    scan.spans.push({ from: at, to: end + 1, oversized: { start: at + 1, end } });
  return end + 1;
}

/** How far a bracket changes the nesting depth. */
function depthChange(code) {
  if (code === OPEN_BRACE || code === OPEN_BRACKET) return 1;
  if (code === CLOSE_BRACE || code === CLOSE_BRACKET) return -1;
  return 0;
}

/** Reads the character at `at`; returns where the walk goes on, or none when a string never closes. */
function scanStep(line, at, scan) {
  const code = line.charCodeAt(at);
  if (code === QUOTE) return scanString(line, at, scan);
  const span = code === OPEN_BRACE ? imageSpanAt(line, at) : undefined;
  if (span) {
    scan.spans.push(span);
    return span.to;
  }
  scan.depth += depthChange(code);
  return at + 1;
}

/**
 * Walks a line's JSON strings and brackets and collects what the rules need.
 *
 * @param {string} line - The line as a binary string (one character per byte), without its newline.
 * @returns {{spans: {from: number, to: number, reference: object}[], lineType?: string, attachmentType?: string}|undefined}
 *   The spans to replace, in order, and the line type and attachment kind; none when a string never closes.
 */
function scanLine(line) {
  const scan = { spans: [], depth: 0, rootKey: "", lineType: undefined, attachmentType: undefined };
  for (let at = 0; at < line.length;) {
    at = scanStep(line, at, scan);
    if (at === undefined) return undefined;
  }
  return { spans: scan.spans, lineType: scan.lineType, attachmentType: scan.attachmentType };
}

function isBookkeeping({ lineType, attachmentType }) {
  if (lineType === "attachment") return BOOKKEEPING_ATTACHMENT_TYPES.includes(attachmentType);
  return BOOKKEEPING_LINE_TYPES.includes(lineType);
}

function spliced(line, spans, fileStart) {
  let out = "";
  let at = 0;
  for (const span of spans) {
    out += line.slice(at, span.from);
    if (span.image) {
      const { mediaType, start, end, bytes } = span.image;
      out += `{"image":{"line":${fileStart},"start":${fileStart + start},"end":${fileStart + end},"media_type":"${mediaType}","bytes":${bytes}}}`;
    } else {
      const { start, end } = span.oversized;
      out += `{"elided":{"line":${fileStart},"start":${fileStart + start},"end":${fileStart + end},"bytes":${end - start}}}`;
    }
    at = span.to;
  }
  return out + line.slice(at);
}

/**
 * Cuts a byte range of a transcript into whole lines and applies the reference rules to each.
 *
 * @param {Buffer} bytes - The bytes of the file from byte `base` on.
 * @param {{base?: number, alignStart?: boolean, budget?: number}} [options] - `base` is the file offset of the first
 *   byte; `alignStart` drops the first record, because the range began one byte before the line start looked for;
 *   `budget` is the delivered bytes (each line's text and its newline) after which the range stops.
 * @returns {{lines: {start: number, end: number, text: Buffer}[], next: number, first?: number, more: boolean}} The
 *   delivered lines; the offset after the last whole line looked at, dropped or not; the start of the first whole
 *   line looked at, when there is one; and whether the budget stopped the range.
 */
export function elideRange(bytes, { base = 0, alignStart = false, budget = DEFAULT_BUDGET } = {}) {
  const lines = [];
  let next = base;
  let first;
  let delivered = 0;
  let more = false;
  let start = 0;
  let record = 0;
  for (let end = bytes.indexOf(NEWLINE); end !== -1; end = bytes.indexOf(NEWLINE, start)) {
    const lineStart = start;
    start = end + 1;
    record += 1;
    next = base + start;
    if (alignStart && record === 1) continue;
    first ??= base + lineStart;
    const line = bytes.toString("latin1", lineStart, end);
    const scan = scanLine(line);
    if (scan && isBookkeeping(scan)) continue;
    const text = Buffer.from(scan ? spliced(line, scan.spans, base + lineStart) : line, "latin1");
    lines.push({ start: base + lineStart, end: base + start, text });
    delivered += text.length + 1;
    if (delivered >= budget) {
      more = true;
      break;
    }
  }
  return { lines, next, first, more };
}

function countOf(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isMessageId(value) {
  return typeof value === "string" && ID.test(value);
}

/** The key and usage object of a line that carries a counted message's usage, when it does. */
function usageOfLine(text) {
  if (!text.includes('"usage"')) return undefined;
  const line = parseJson(text);
  const usage = line?.message?.usage;
  const id = line?.message?.id;
  const requestId = line?.requestId;
  return isPlainObject(usage) && isMessageId(id) && isMessageId(requestId)
    ? { key: `${id}:${requestId}`, usage }
    : undefined;
}

const USAGE_FIELDS = ["input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"];

function addUsage(totals, usage) {
  totals.messages += 1;
  for (const field of USAGE_FIELDS) totals[field] += countOf(usage[field]);
}

/**
 * The reference usage scan: counts each message once, however many lines repeat it.
 *
 * A line counts when it holds `"usage"`, parses as JSON and carries `message.usage` as an object. A message is the
 * pair `message.id` and `requestId`, each of letters, digits and `_.-`; the first line of a pair counts and later
 * lines of it do not. A line with an id of another form, or with either id missing, is not counted.
 *
 * @param {Buffer} bytes - The bytes of the file from byte `base` on.
 * @param {{base?: number, recent?: string[]}} [options] - `base` is the file offset of the first byte; `recent` the
 *   keys (`id:requestId`) a previous scan reported, which count as seen.
 * @returns {{messages: number, input_tokens: number, output_tokens: number, cache_creation_input_tokens: number,
 *   cache_read_input_tokens: number, next: number, recent: string[]}} The totals of this range, the offset after the
 *   last whole line, and the last 64 keys seen, oldest first.
 */
export function scanUsage(bytes, { base = 0, recent = [] } = {}) {
  const seen = new Set(recent);
  const order = [...recent];
  const totals = {
    messages: 0,
    input_tokens: 0,
    output_tokens: 0,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
  };
  let start = 0;
  for (let end = bytes.indexOf(NEWLINE); end !== -1; end = bytes.indexOf(NEWLINE, start)) {
    const text = bytes.toString("utf8", start, end);
    start = end + 1;
    const found = usageOfLine(text);
    if (!found || seen.has(found.key)) continue;
    seen.add(found.key);
    order.push(found.key);
    addUsage(totals, found.usage);
  }
  return { ...totals, next: base + start, recent: order.slice(-64) };
}
