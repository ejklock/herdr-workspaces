// How an adapter reads the text and the images of a transcript's messages and tool results into the port's parts. The
// follower's helper replaces a string or an image too large to keep with a reference to the bytes it left out
// (`{"elided":{...}}`, `{"image":{...}}`); these functions turn each reference into a part and join the text around
// them, and split a part into the lines of a diff, so every adapter reads a message the same way. A harness's own block shapes stay in its adapter.
import type { AgentTextItem, DiffLine, DiffOp, ElidedPart, ImageReference, TextPart } from "../port/conversation.ts";
import { isFields, isName, isWhole, type Fields } from "./record-fields.ts";

/** The text and the images a message or a tool result holds. */
export type Content = { body: TextPart[]; images: ImageReference[] };

/** How deep into a tool call's input the adapter looks for parts the helper left out; anything deeper is passed on as it is. */
const MAX_INPUT_DEPTH = 32;

/**
 * The helper's reference to a part it left out, `{"elided":{...}}`, as a part.
 *
 * @param {unknown} value - A value read from a transcript line.
 * @returns {ElidedPart | undefined} The part; undefined for any other value, or a range that is empty or reversed.
 */
export function elidedOf(value: unknown): ElidedPart | undefined {
  if (!isFields(value) || !isFields(value.elided)) return undefined;
  const { line, start, end, bytes } = value.elided;
  if (!isWhole(line) || !isWhole(start) || !isWhole(end) || !isWhole(bytes) || end <= start) return undefined;
  return { kind: "elided", line, start, end, bytes };
}

/**
 * The helper's reference to an image, `{"image":{...}}`, as a reference.
 *
 * @param {unknown} value - A value read from a transcript line.
 * @returns {ImageReference | undefined} The reference; undefined for any other value, an empty or reversed range, or
 *   a missing media type.
 */
export function imageReferenceOf(value: unknown): ImageReference | undefined {
  if (!isFields(value) || !isFields(value.image)) return undefined;
  const { line, start, end, bytes, media_type: mediaType } = value.image;
  if (!isWhole(line) || !isWhole(start) || !isWhole(end) || !isWhole(bytes) || end <= start || !isName(mediaType))
    return undefined;
  return { kind: "image", line, start, end, mediaType, bytes };
}

/**
 * Appends text to a body, joining it to the run before it.
 *
 * @param {TextPart[]} parts - The body to add to; changed in place.
 * @param {string} text - The text to add; nothing is added when it is empty.
 * @returns {void}
 */
export function addText(parts: TextPart[], text: string): void {
  const last = parts.at(-1);
  if (text === "") return;
  if (last?.kind === "text") parts[parts.length - 1] = { kind: "text", text: last.text + text };
  else parts.push({ kind: "text", text });
}

/**
 * Appends a part to a body: text is joined to the run before it, a part the helper left out stands on its own.
 *
 * @param {TextPart[]} parts - The body to add to; changed in place.
 * @param {TextPart} part - The part to add.
 * @returns {void}
 */
export const addPart = (parts: TextPart[], part: TextPart): void =>
  part.kind === "text" ? addText(parts, part.text) : void parts.push(part);

/**
 * Appends what a content value says: text, as a string or a part the helper left out.
 *
 * @param {TextPart[]} parts - The body to add to; changed in place.
 * @param {unknown} value - A string, a reference to a string the helper left out, or any other value (which adds nothing).
 * @returns {void}
 */
export function addValue(parts: TextPart[], value: unknown): void {
  if (typeof value === "string") return addText(parts, value);
  const elided = elidedOf(value);
  if (elided !== undefined) parts.push(elided);
}

/**
 * Adds what a content block says: an image's reference, or its text after a line break when text came before.
 *
 * @param {Content} into - The content to add to; changed in place.
 * @param {unknown} block - One content block of a message or a result.
 * @param {(block: unknown) => ImageReference | undefined} imageOf - Reads the block as an image in the shape of its harness.
 * @returns {void}
 */
export function addBlock(into: Content, block: unknown, imageOf: (block: unknown) => ImageReference | undefined): void {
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

/**
 * A tool call's input with each string the helper left out replaced by its part.
 *
 * @param {unknown} value - The input of a tool call, as read from the line.
 * @param {number} [depth=0] - How deep into the input the walk is.
 * @returns {unknown} The input with each reference to a left-out string as a part; deeper than the limit, as it is.
 */
export function reviveInput(value: unknown, depth = 0): unknown {
  if (depth > MAX_INPUT_DEPTH) return value;
  if (Array.isArray(value)) return value.map((item) => reviveInput(item, depth + 1));
  if (!isFields(value)) return value;
  return (
    elidedOf(value) ??
    Object.fromEntries(Object.entries(value).map(([key, item]) => [key, reviveInput(item, depth + 1)]))
  );
}

/**
 * The agent's text item of a text block, with nothing when the block holds no text.
 *
 * @param {string} id - The id the item gets.
 * @param {Fields} block - A text block of an assistant message.
 * @returns {AgentTextItem[]} One item, or none when the block says nothing.
 */
export function textItem(id: string, block: Fields): AgentTextItem[] {
  const body: TextPart[] = [];
  addValue(body, block.text);
  return body.length > 0 ? [{ kind: "agent-text", id, body }] : [];
}

/**
 * Whether a value is a part the helper left out, as it stands in an input once revived.
 *
 * @param {unknown} value - A value of a tool call's input.
 * @returns {boolean} True when the value is an elided part.
 */
const isElided = (value: unknown): value is ElidedPart =>
  isFields(value) &&
  value.kind === "elided" &&
  isWhole(value.line) &&
  isWhole(value.start) &&
  isWhole(value.end) &&
  isWhole(value.bytes);

/**
 * A string of a call's input or record, or the part the helper left out in its place.
 *
 * @param {unknown} value - A value of a tool call's input.
 * @returns {TextPart | undefined} The part; undefined for any other value.
 */
export function partOf(value: unknown): TextPart | undefined {
  if (typeof value === "string") return { kind: "text", text: value };
  return isElided(value) ? value : undefined;
}

/**
 * The lines of a text; the line break that ends the last line starts no line of its own.
 *
 * @param {string} text - The text to split.
 * @returns {string[]} The lines, none for an empty text.
 */
export function linesOf(text: string): string[] {
  if (text === "") return [];
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

/**
 * The lines of a part, each as a part of its own; a part the helper left out is one line.
 *
 * @param {TextPart} part - The part to split.
 * @returns {TextPart[]} The lines of the part.
 */
export const partLines = (part: TextPart): TextPart[] =>
  part.kind === "text" ? linesOf(part.text).map((text) => ({ kind: "text", text })) : [part];

/**
 * The lines of a part as the lines of a diff that all have one operation.
 *
 * @param {DiffOp} op - What the diff does with each line.
 * @param {TextPart} part - The part to split.
 * @returns {DiffLine[]} One diff line per line of the part.
 */
export const diffLines = (op: DiffOp, part: TextPart): DiffLine[] => partLines(part).map((text) => ({ op, text }));
