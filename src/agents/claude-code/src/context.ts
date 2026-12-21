// The context a Claude Code session is using, read from the lines of its transcript: the model of its latest reply and
// the tokens that reply took in. Claude Code's own status line counts a context the same way.
import { isFields, isName, type Fields } from "@herdr-ade/agent-port";
import { isMainChain } from "./main-chain.ts";

/** What a session's latest reply says about its context: the model that answered and the tokens it took in. */
export type ContextReading = { model: string; used: number };

/**
 * What a transcript's newest sign of the context is: a reply's reading, `"compacted"` when the conversation was
 * compacted after its last reply (the context is empty until the next reply), or undefined when there is neither.
 */
export type LatestContext = ContextReading | "compacted" | undefined;

/** The model name Claude Code gives a line it writes itself, which no model answered. */
const WRITTEN_BY_THE_AGENT = "<synthetic>";

/** A count of tokens: a number that is finite and not negative. */
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

/** The tokens a reply's usage says the model took in, or undefined when a count it reports is not a number. */
function tokensTakenIn(usage: unknown): number | undefined {
  if (!isFields(usage)) return undefined;
  const { input_tokens: input, cache_read_input_tokens: read, cache_creation_input_tokens: written } = usage;
  if (!isCount(input) || !(read === undefined || isCount(read)) || !(written === undefined || isCount(written)))
    return undefined;
  return input + (read ?? 0) + (written ?? 0);
}

/** The reading of an assistant line; undefined when its model is missing or the agent's own, or its usage is unreadable. */
function replyReading(line: Fields): ContextReading | undefined {
  if (!isFields(line.message)) return undefined;
  const { model, usage } = line.message;
  if (!isName(model) || model === WRITTEN_BY_THE_AGENT) return undefined;
  const used = tokensTakenIn(usage);
  return used === undefined ? undefined : { model, used };
}

/** What one transcript line says about the context; undefined when it is neither a main-chain reply with a readable usage nor a main-chain compaction boundary. */
function contextOfLine(text: string): LatestContext {
  let line: unknown;
  try {
    line = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isFields(line) || !isMainChain(line)) return undefined;
  if (line.type === "system" && line.subtype === "compact_boundary") return "compacted";
  return line.type === "assistant" ? replyReading(line) : undefined;
}

/**
 * Reads the context a session is using from its transcript lines.
 *
 * @param {readonly string[]} lines - The transcript's lines, oldest first.
 * @returns {LatestContext} The model and the input, cache read and cache creation tokens of the last reply of the main
 *   conversation (the last block's numbers when a reply is written as several lines); `"compacted"` when the main
 *   conversation's last compaction boundary is newer than every such reply; undefined when there is neither. A
 *   sub-agent's or a teammate's reply or boundary, a line Claude Code wrote itself, a line that is not JSON or not an
 *   object and a reply whose usage holds a count that is not a number are skipped.
 */
export function latestContextOf(lines: readonly string[]): LatestContext {
  for (let at = lines.length - 1; at >= 0; at -= 1) {
    const reading = contextOfLine(lines[at] ?? "");
    if (reading !== undefined) return reading;
  }
  return undefined;
}
