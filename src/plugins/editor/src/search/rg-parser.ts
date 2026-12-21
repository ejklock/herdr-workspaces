/*
 *  Ported from microsoft/vscode, MIT License (license text: LICENSE-vscode.txt beside this file).
 *  Sources: src/vs/workbench/services/search/node/ripgrepTextSearchEngine.ts (RipgrepParser,
 *           bytesOrTextToString, getNumLinesAndLastNewlineLength) and src/vs/workbench/services/search/common/search.ts
 *           (the one-line preview of TextSearchMatch, SEARCH_ELIDED_*, isSingleLineRangeList); getNLines from
 *           src/vs/base/common/strings.ts
 *  Commit:  fce321f440ed16a9ba65a67c36f4102cdeb5902e
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *
 *  Differences from upstream: the output is parsed piece by piece (RgParser) or whole in one call
 *  (parseRgOutput) and returned, not streamed through an event emitter; Buffer and StringDecoder are the host's `buffer` module Buffer; a path is a string; context lines
 *  are not read (no search asks for them); the byte offsets index the bytes rg printed, so a line with invalid
 *  UTF-8 keeps its columns; a final line without a line break (the output was cut) is dropped and marks the
 *  result truncated.
 */
import { Buffer } from "buffer";

/** A 0-based line and UTF-16 column span. */
export type Range = { startLine: number; startColumn: number; endLine: number; endColumn: number };

/** A submatch in the file (`source`), in the preview text (`preview`), and its LF-normalized matched text (`text`). */
export type RangePair = { source: Range; preview: Range; text: string };

/** The submatches of one line (or of one multiline match) in a file, with the text to show for them. */
export type LineMatch = { path: string; ranges: RangePair[]; previewText: string };

/** How much of a long line the preview keeps after the match; a fifth of it is kept before. */
export type PreviewOptions = { charsPerLine: number };

/** The matches in the order rg printed them, and whether more existed than were read. */
export type ParseResult = { matches: LineMatch[]; truncated: boolean };

type BytesOrText = { bytes: string } | { text: string };
type RgSubmatch = { match: BytesOrText; start: number; end: number };
type RgMatchData = { path: BytesOrText; lines: BytesOrText; line_number: number; submatches: RgSubmatch[] };

const SEARCH_ELIDED_PREFIX = "⟪ ";
const SEARCH_ELIDED_SUFFIX = " characters skipped ⟫";
const SEARCH_ELIDED_MIN_LEN = (SEARCH_ELIDED_PREFIX.length + SEARCH_ELIDED_SUFFIX.length + 5) * 2;

function bytesOf(field: BytesOrText): Uint8Array {
  return "bytes" in field ? Buffer.from(field.bytes, "base64") : Buffer.from(field.text, "utf8");
}

/** The text of bytes, or of the part from `start` to `end`; invalid UTF-8 becomes U+FFFD. Herdr's typed arrays refuse an undefined index, so both ends are always numbers. */
const decode = (bytes: Uint8Array, start = 0, end = bytes.length): string =>
  Buffer.from(bytes.subarray(start, end)).toString("utf8");

/** The whole text of a field; invalid UTF-8 becomes U+FFFD. */
const textOf = (field: BytesOrText): string => decode(bytesOf(field));

/** How many line breaks a text holds and how long the text after the last one is. */
function getNumLinesAndLastNewlineLength(text: string): { numLines: number; lastLineLength: number } {
  const lastNewline = text.lastIndexOf("\n");
  return {
    numLines: text.split("\n").length - 1,
    lastLineLength: lastNewline >= 0 ? text.length - lastNewline - 1 : text.length,
  };
}

/** The first line of a text, without its line break. */
function firstLine(text: string): string {
  const end = text.indexOf("\n");
  if (end < 0) return text;
  return text.slice(0, text[end - 1] === "\r" ? end - 1 : end);
}

/** `root` and the path rg printed (`./a/b.txt`) joined with one slash. */
function joinPath(root: string, relative: string): string {
  return `${root.replace(/\/+$/, "")}/${relative.replace(/^(\.\/)+/, "")}`;
}

type MatchedRange = { source: Range; text: string };

const isSingleLine = (matches: readonly MatchedRange[]): boolean =>
  matches.every(
    ({ source }) => source.startLine === matches[0]?.source.startLine && source.endLine === source.startLine,
  );

/** The preview of a line of matches: one line, long stretches between and around the matches cut out; multiline matches keep the whole text. */
function preview(
  text: string,
  matches: readonly MatchedRange[],
  options: PreviewOptions,
): { previewText: string; pairs: RangePair[] } {
  const firstMatchLine = matches[0]?.source.startLine ?? 0;
  if (!isSingleLine(matches)) {
    const pairs = matches.map(({ source, text: matchedText }) => ({
      source,
      preview: {
        startLine: source.startLine - firstMatchLine,
        startColumn: source.startColumn,
        endLine: source.endLine - firstMatchLine,
        endColumn: source.endColumn,
      },
      text: matchedText,
    }));
    return { previewText: text, pairs };
  }

  const oneLine = firstLine(text);
  const leadingChars = Math.floor(options.charsPerLine / 5);
  const pairs: RangePair[] = [];
  let result = "",
    shift = 0,
    lastEnd = 0;
  for (const { source, text: matchedText } of matches) {
    const previewStart = Math.max(source.startColumn - leadingChars, 0);
    const previewEnd = source.startColumn + options.charsPerLine;
    if (previewStart > lastEnd + leadingChars + SEARCH_ELIDED_MIN_LEN) {
      const elision = SEARCH_ELIDED_PREFIX + (previewStart - lastEnd) + SEARCH_ELIDED_SUFFIX;
      result += elision + oneLine.slice(previewStart, previewEnd);
      shift += previewStart - (lastEnd + elision.length);
    } else result += oneLine.slice(lastEnd, previewEnd);
    lastEnd = previewEnd;
    pairs.push({
      source,
      preview: {
        startLine: 0,
        startColumn: source.startColumn - shift,
        endLine: 0,
        endColumn: source.endColumn - shift,
      },
      text: matchedText,
    });
  }
  return { previewText: result, pairs };
}

/**
 * The matches of one rg `--json` match message. `counter` carries the number of submatches counted so far across
 * lines; once it reaches `maxResults` the remaining submatches are dropped, and `counter.hit` says so.
 */
function lineMatch(
  data: RgMatchData,
  path: string,
  counter: { count: number; hit: boolean; max: number },
  options: PreviewOptions,
): LineMatch | undefined {
  const lineNumber = data.line_number - 1;
  const fullBytes = bytesOf(data.lines);
  const fullText = decode(fullBytes);

  // Some regexes match a line yet rg prints no submatch for it: show the first character, or nothing for an empty line
  const submatches = data.submatches.length
    ? data.submatches
    : [
        fullText.length
          ? { start: 0, end: 1, match: { text: fullText[0] ?? "" } }
          : { start: 0, end: 0, match: { text: "" } },
      ];

  let prevEnd = 0,
    prevEndColumn = 0,
    prevEndLine = lineNumber;
  const ranges: MatchedRange[] = [];
  for (const submatch of submatches) {
    if (counter.hit) break;
    counter.count++;
    if (counter.count >= counter.max) counter.hit = true; // finish this line, then stop

    const between = getNumLinesAndLastNewlineLength(decode(fullBytes, prevEnd, submatch.start));
    const startColumn = between.numLines > 0 ? between.lastLineLength : between.lastLineLength + prevEndColumn;
    const matchText = textOf(submatch.match);
    const matched = getNumLinesAndLastNewlineLength(matchText);
    const startLine = between.numLines + prevEndLine;
    const endLine = matched.numLines + startLine;
    const endColumn = matched.numLines > 0 ? matched.lastLineLength : matched.lastLineLength + startColumn;

    prevEnd = submatch.end;
    prevEndColumn = endColumn;
    prevEndLine = endLine;
    ranges.push({ source: { startLine, startColumn, endLine, endColumn }, text: matchText.replace(/\r\n/g, "\n") });
  }
  if (!ranges.length) return undefined;
  const { previewText, pairs } = preview(fullText, ranges, options);
  return { path, ranges: pairs, previewText };
}

/**
 * Reads the `--json` output of an rg run piece by piece. Each piece starts where the earlier pieces' complete lines
 * ended, so a line cut at a piece's edge is read whole in the next one; the work of a piece is proportional to its
 * own bytes.
 */
export class RgParser {
  private readonly root: string;
  private readonly preview: PreviewOptions;
  private readonly counter: { count: number; hit: boolean; max: number };

  /**
   * @param {string} root - The folder rg ran in; each path is joined to it.
   * @param {number} maxResults - The number of submatches to read.
   * @param {PreviewOptions} preview - How long a line preview is.
   */
  constructor(root: string, maxResults: number, preview: PreviewOptions) {
    this.root = root;
    this.preview = preview;
    this.counter = { count: 0, hit: false, max: maxResults };
  }

  /** Whether the limit was reached; the pieces after that add nothing. */
  get truncated(): boolean {
    return this.counter.hit;
  }

  /**
   * The matches in the complete lines of a piece.
   *
   * @param {string} text - The text that follows the bytes already consumed; it may end inside a line.
   * @returns {{ matches: LineMatch[]; consumed: number }} The matches, and the UTF-8 length of the lines read: the amount to move the offset by. A line cut at the end of the piece is not read; once the limit is reached the line that reached it is the last one read.
   * @throws {Error} A complete line is not JSON.
   */
  feed(text: string): { matches: LineMatch[]; consumed: number } {
    const matches: LineMatch[] = [];
    const end = text.lastIndexOf("\n") + 1;
    if (this.counter.hit || end === 0) return { matches, consumed: 0 };
    let read = 0;
    for (const raw of text.slice(0, end - 1).split("\n")) {
      read += raw.length + 1;
      const line = raw.trim();
      if (!line) continue;
      let message: { type: string; data: RgMatchData };
      try {
        message = JSON.parse(line);
      } catch {
        throw new Error(`malformed line from rg: ${line}`);
      }
      if (message.type !== "match") continue;
      const match = lineMatch(message.data, joinPath(this.root, textOf(message.data.path)), this.counter, this.preview);
      if (match) matches.push(match);
      if (this.counter.hit) break;
    }
    return { matches, consumed: Buffer.from(text.slice(0, read), "utf8").length };
  }
}

/**
 * The matches in the `--json` output of an rg run, in rg's order. Counting stops at `maxResults` submatches, keeping
 * the line that reached it; the result is then truncated, as it is when the output ends in a partial line (it was cut).
 *
 * @param output - The text rg printed.
 * @param root - The folder rg ran in; each path is joined to it.
 * @param maxResults - The number of submatches to read.
 * @param previewOptions - How long a line preview is.
 * @throws {Error} A complete line is not JSON.
 */
export function parseRgOutput(
  output: string,
  root: string,
  maxResults: number,
  previewOptions: PreviewOptions,
): ParseResult {
  const parser = new RgParser(root, maxResults, previewOptions);
  const { matches } = parser.feed(output);
  const partial = output.slice(output.lastIndexOf("\n") + 1);
  return { matches, truncated: parser.truncated || partial.trim() !== "" };
}
