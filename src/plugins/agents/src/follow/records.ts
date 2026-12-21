// Reads what the reader helper's `follow` command prints: one tab-separated record per line.
//   L <index> <start> <end> <text>                  a delivered line; `end` is the byte after its newline
//   F <index> <next> <size> <more> <first> <id>     where the file continues, the size seen, whether the budget
//                                                   stopped it (1 or 0), where its first whole line starts (empty: none),
//                                                   and which file it is (`<volume>:<file id>`, lowercase hex)
//   S <index> <size>                                the file is shorter than the offset asked, or is not the file the
//                                                   offset was read from: a reset means a shorter or replaced file
// Offsets are bytes of the file and come only from these records: a JavaScript string's length is not a byte count.

/** One whole transcript line the helper delivered: the byte range it holds in the file, and its text without the newline. */
export type FollowLine = { start: number; end: number; text: string };

/** What the helper said about one file it was asked for. */
export type FileAnswer = {
  index: number;
  lines: FollowLine[];
  /** The byte offset the file continues from: the end of the last line the helper looked at. */
  next: number;
  size: number;
  /** True when the helper's output budget stopped it before the end of the file. */
  more: boolean;
  /** The start of the first whole line in the range it looked at; undefined when no line starts there. */
  first: number | undefined;
  /** Which file it is, as the helper names it; passed back with the offset so the helper can tell a replaced file. */
  identity: string;
};

/** A file that is shorter than the offset it was asked from, or is not the file the offset was read from. */
export type ShrunkFile = { index: number; size: number };

/** What `parseFollowOutput` answers: the records, or why the output cannot be trusted. */
export type ParsedFollow =
  | { kind: "records"; files: FileAnswer[]; shrunk: ShrunkFile[] }
  | { kind: "malformed"; reason: string };

const MAX_DIGITS = 15;
const WHOLE_NUMBER = new RegExp(`^[0-9]{1,${MAX_DIGITS}}$`);
const TAB = "\t";
const FIELDS_BEFORE_TEXT = 4;
const FIELDS_OF_CONTINUATION = 7;
const FILE_IDENTITY = /^[0-9a-f]{1,16}:[0-9a-f]{1,32}$/;
const FIELDS_OF_SHRUNK = 3;

class Malformed extends Error {}

const refuse = (reason: string): never => {
  throw new Malformed(reason);
};

function wholeNumber(text: string | undefined): number {
  if (text === undefined || !WHOLE_NUMBER.test(text)) return refuse(`not a whole number: ${JSON.stringify(text)}`);
  return Number(text);
}

/** The file index of a record, which has to be one of the `asked` files. */
function indexOf(text: string | undefined, asked: number): number {
  const index = wholeNumber(text);
  if (index >= asked) refuse(`the answer is for file ${index}, which was not asked (${asked} asked)`);
  return index;
}

/** The text of a line record: everything after its fourth tab, tabs included. */
function textAfterFourthTab(record: string): string {
  let at = -1;
  for (let tab = 0; tab < FIELDS_BEFORE_TEXT; tab += 1) at = record.indexOf(TAB, at + 1);
  return record.slice(at + 1);
}

function lineOf(record: string, asked: number): { index: number; line: FollowLine } {
  const fields = record.split(TAB, FIELDS_BEFORE_TEXT + 1);
  if (fields.length <= FIELDS_BEFORE_TEXT) return refuse(`a line record has too few fields: ${record}`);
  const index = indexOf(fields[1], asked);
  const start = wholeNumber(fields[2]);
  const end = wholeNumber(fields[3]);
  if (end <= start) refuse(`a line ends at ${end}, which is not above its start ${start}`);
  return { index, line: { start, end, text: textAfterFourthTab(record) } };
}

function continuationOf(record: string, asked: number): Omit<FileAnswer, "lines"> {
  const fields = record.split(TAB);
  if (fields.length !== FIELDS_OF_CONTINUATION)
    return refuse(`a continuation record has the wrong number of fields: ${record}`);
  const index = indexOf(fields[1], asked);
  const next = wholeNumber(fields[2]);
  const size = wholeNumber(fields[3]);
  const flag = fields[4];
  if (flag !== "0" && flag !== "1") refuse(`the more flag is neither 0 nor 1: ${JSON.stringify(flag)}`);
  const first = fields[5] === "" ? undefined : wholeNumber(fields[5]);
  const identity = fields[6] ?? "";
  if (!FILE_IDENTITY.test(identity)) refuse(`not a file identity: ${JSON.stringify(identity)}`);
  return { index, next, size, more: flag === "1", first, identity };
}

function shrunkOf(record: string, asked: number): ShrunkFile {
  const fields = record.split(TAB);
  if (fields.length !== FIELDS_OF_SHRUNK) return refuse(`a shrunk record has the wrong number of fields: ${record}`);
  return { index: indexOf(fields[1], asked), size: wholeNumber(fields[2]) };
}

/** The records of an output, each without its newline; refuses an output that stops inside a record. */
function recordsOf(stdout: string): string[] {
  if (stdout === "") return refuse("the helper printed nothing");
  if (!stdout.endsWith("\n")) return refuse("the answer ends inside a record");
  return stdout.slice(0, -1).split("\n");
}

function readRecords(stdout: string, asked: number): { files: FileAnswer[]; shrunk: ShrunkFile[] } {
  const lines = new Map<number, FollowLine[]>();
  const continuations = new Map<number, Omit<FileAnswer, "lines">>();
  const shrunk: ShrunkFile[] = [];
  for (const record of recordsOf(stdout)) {
    switch (record[0]) {
      case "L": {
        const { index, line } = lineOf(record, asked);
        lines.set(index, [...(lines.get(index) ?? []), line]);
        break;
      }
      case "F": {
        const continuation = continuationOf(record, asked);
        if (continuations.has(continuation.index)) refuse(`file ${continuation.index} is answered twice`);
        continuations.set(continuation.index, continuation);
        break;
      }
      case "S":
        shrunk.push(shrunkOf(record, asked));
        break;
      case undefined:
        refuse("an empty record");
        break;
      default:
        refuse(`an unknown record: ${record}`);
    }
  }
  for (const index of lines.keys())
    if (!continuations.has(index)) refuse(`file ${index} has lines but no continuation record`);
  const files = [...continuations.values()].map((continuation) => ({
    ...continuation,
    lines: lines.get(continuation.index) ?? [],
  }));
  return { files: files.sort((a, b) => a.index - b.index), shrunk };
}

/**
 * Reads the records of one `follow` answer.
 *
 * @param {string} stdout - What the helper printed: every record ends with a newline, so an output that does not is cut short.
 * @param {number} asked - How many files the call asked for; an index at or above it is refused.
 * @returns {ParsedFollow} The files that answered, in index order, and the files that shrank; or `malformed` with the
 *   reason, for an empty output, a record with too few fields, a number that is not a plain whole number of at most 15
 *   digits, an identity that is not a hex volume and file id, an index not asked for, a line whose end is not above its start, or lines with no continuation record.
 */
export function parseFollowOutput(stdout: string, asked: number): ParsedFollow {
  try {
    return { kind: "records", ...readRecords(stdout, asked) };
  } catch (error) {
    if (error instanceof Malformed) return { kind: "malformed", reason: error.message };
    throw error;
  }
}
