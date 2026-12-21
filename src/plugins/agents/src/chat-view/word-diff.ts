// Which words of a changed line differ from the line it replaced, so a diff can mark them on a stronger shade. Each run
// of removed lines pairs, line by line, with the run of added lines right after it; the tokens of a pair (words,
// runs of space, single punctuation marks) are compared by their longest common subsequence.
import type { DiffOp } from "@herdr-ade/agent-port/conversation.ts";

/** One line of a diff as plain text. */
export type WordDiffLine = { op: DiffOp; text: string };

/** A piece of a line, and whether it differs from the line it is paired with. */
export type Segment = { text: string; changed: boolean };

const TOKEN = /[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu;
const SPACE = /^\s+$/u;

/**
 * Line pairs with more token pairs than this are left unmarked: the comparison grows with the product of the two
 * lines' lengths, and lines that long (minified code, data) are not read word by word anyway.
 */
const MAX_TOKEN_PAIRS = 40_000;

/**
 * Line pairs with more character pairs than this are left unmarked before they are split into tokens: a line has no
 * more tokens than characters, and a pair this long in characters is far past the token limit on any ordinary text, so
 * splitting it would only be thrown away.
 */
const MAX_CHAR_PAIRS = 1_000_000;

const tokensOf = (text: string): string[] => text.match(TOKEN) ?? [];
const isSpace = (token: string): boolean => SPACE.test(token);
const plain = (text: string): Segment[] => (text === "" ? [] : [{ text, changed: false }]);

/**
 * The length of the longest common subsequence of every pair of suffixes, row by row: the entry at `i * (after.length +
 * 1) + j` is that of `before.slice(i)` and `after.slice(j)`.
 */
function suffixLengths(before: readonly string[], after: readonly string[]): Uint32Array {
  const width = after.length + 1;
  const lengths = new Uint32Array((before.length + 1) * width);
  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) {
      const here = i * width + j;
      lengths[here] =
        before[i] === after[j]
          ? (lengths[here + width + 1] ?? 0) + 1
          : Math.max(lengths[here + width] ?? 0, lengths[here + 1] ?? 0);
    }
  }
  return lengths;
}

/** Which tokens of each side belong to the longest run the two sides have in common, in order. */
function commonTokens(before: readonly string[], after: readonly string[]): [boolean[], boolean[]] {
  const width = after.length + 1;
  const lengths = suffixLengths(before, after);
  const keptBefore = before.map(() => false);
  const keptAfter = after.map(() => false);
  for (let i = 0, j = 0; i < before.length && j < after.length;) {
    if (before[i] === after[j]) {
      keptBefore[i] = true;
      keptAfter[j] = true;
      i += 1;
      j += 1;
    } else if ((lengths[(i + 1) * width + j] ?? 0) >= (lengths[i * width + j + 1] ?? 0)) i += 1;
    else j += 1;
  }
  return [keptBefore, keptAfter];
}

/** Whether the nearest word on each side of a run of space changed, so the space joins one mark with the next. */
function bridges(tokens: readonly string[], changed: readonly boolean[], index: number): boolean {
  let before = index - 1;
  while (before >= 0 && isSpace(tokens[before] ?? "")) before -= 1;
  let after = index + 1;
  while (after < tokens.length && isSpace(tokens[after] ?? "")) after += 1;
  return changed[before] === true && changed[after] === true;
}

/**
 * The segments of one side of a pair.
 *
 * @param {readonly string[]} tokens - The line's tokens, which join back into the line.
 * @param {readonly boolean[]} kept - Which tokens the other line shares.
 * @returns {Segment[]} Runs of tokens with the same mark: the line as one changed segment when it shares no word with
 *   the other, else the tokens it does not share, a space between two of them included.
 */
function segmentsOf(tokens: readonly string[], kept: readonly boolean[]): Segment[] {
  if (tokens.length === 0) return [];
  if (!tokens.some((token, index) => kept[index] === true && !isSpace(token)))
    return [{ text: tokens.join(""), changed: true }];
  const changed = tokens.map((_, index) => kept[index] !== true);
  const marks = tokens.map(
    (token, index) => changed[index] === true || (isSpace(token) && bridges(tokens, changed, index)),
  );
  const segments: Segment[] = [];
  tokens.forEach((token, index) => {
    const mark = marks[index] === true;
    const last = segments.at(-1);
    if (last?.changed === mark) last.text += token;
    else segments.push({ text: token, changed: mark });
  });
  return segments;
}

/** The segments of a removed line and the added line it pairs with. */
function pairSegments(before: string, after: string): [Segment[], Segment[]] {
  if (before.length * after.length > MAX_CHAR_PAIRS) return [plain(before), plain(after)];
  const beforeTokens = tokensOf(before);
  const afterTokens = tokensOf(after);
  if (beforeTokens.length * afterTokens.length > MAX_TOKEN_PAIRS) return [plain(before), plain(after)];
  const [keptBefore, keptAfter] = commonTokens(beforeTokens, afterTokens);
  return [segmentsOf(beforeTokens, keptBefore), segmentsOf(afterTokens, keptAfter)];
}

/** The index past the run of lines with this op that starts at `from`. */
function runEnd(lines: readonly WordDiffLine[], from: number, op: DiffOp): number {
  let end = from;
  while (lines[end]?.op === op) end += 1;
  return end;
}

/**
 * The changed words of each line of a hunk.
 *
 * @param {readonly WordDiffLine[]} lines - The hunk's lines, in order.
 * @returns {Segment[][]} One list of segments per line, which join back into the line's text; an empty line has none.
 *   A removed line and the added line paired with it mark the words they do not share; every other line, a removed or
 *   added line with no partner included, is one unmarked segment.
 */
export function changedWords(lines: readonly WordDiffLine[]): Segment[][] {
  const result = lines.map((line) => plain(line.text));
  for (let index = 0; index < lines.length;) {
    if (lines[index]?.op !== "remove") {
      index += 1;
      continue;
    }
    const removedEnd = runEnd(lines, index, "remove");
    const addedEnd = runEnd(lines, removedEnd, "add");
    const pairs = Math.min(removedEnd - index, addedEnd - removedEnd);
    for (let offset = 0; offset < pairs; offset += 1) {
      const [before, after] = pairSegments(lines[index + offset]?.text ?? "", lines[removedEnd + offset]?.text ?? "");
      result[index + offset] = before;
      result[removedEnd + offset] = after;
    }
    index = addedEnd;
  }
  return result;
}
