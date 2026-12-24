// Claude Code's prompt, read off the text of its screen. Claude Code draws its input box between two rules of `─`; the
// first line of the box starts with the prompt mark, and the lines of a draft that follow are indented under it. Above
// the box lies the conversation, whose own lines may start with the same mark, and below it one line of footer.
import type { PromptReading } from "@herdr-ade/agent-port";

const RULE = /^\s*─{10,}\s*$/;
/** The rule above the box while the terminal is open on a sub-agent, which ends in what the sub-agent was asked for. */
const TITLED_RULE = /^\s*─{10,} .+ ─+\s*$/;
/**
 * The mark that starts the box's first line: the arrow (`>` in older builds), or `!` while shell mode is on. The gap
 * Claude Code draws after it is a no-break space, so any white space is taken as the gap.
 */
const MARK = /^([❯>!])(?:\s(.*))?$/;
/** How far the lines of a draft after its first are indented under the mark. */
const INDENT = "  ";
/**
 * What Claude Code 2.1.357 draws in its empty prompt while messages wait in its queue. The screen's text has no color,
 * so only the exact words tell a hint from a draft.
 */
const QUEUE_HINTS: readonly string[] = [
  "Press up to edit queued messages",
  "Press up to edit queued messages, Enter to send them now",
];
/** How Claude Code ends a hint that a narrow terminal has no room for, and the fewest characters of one that still tell it. */
const CUT_MARK = "…";
const CUT_HINT_MIN = 8;
/** What Claude Code 2.1.357 draws in its empty prompt while the terminal is open on a sub-agent, which gets what is sent. */
const SUB_AGENT_HINT = /^Message @(.+)…$/;
const UNKNOWN: PromptReading = { kind: "unknown" };

/** The rows between the last two rules of the screen, of which only the upper one may carry a title; undefined with no such pair. */
function boxOn(screen: string): readonly string[] | undefined {
  const lines = screen.split("\n");
  const edges = lines.flatMap((line, index) => (RULE.test(line) || TITLED_RULE.test(line) ? [index] : []));
  const [top, bottom] = edges.slice(-2);
  if (top === undefined || bottom === undefined || !RULE.test(lines[bottom] ?? "")) return undefined;
  return lines.slice(top + 1, bottom);
}

/**
 * The text of the box's lines: the first line without its mark and the others without their indent, joined by line
 * breaks, with no space or line break at its end.
 */
function draftOf(box: readonly string[], mark: string, firstLine: string): string {
  const rest = box.slice(1).map((line) => (line.startsWith(INDENT) ? line.slice(INDENT.length) : line));
  const first = mark === "!" ? `!${firstLine === "" ? "" : ` ${firstLine}`}` : firstLine;
  return [first, ...rest].join("\n").trimEnd();
}

/** Whether the box holds nothing a person typed: only spaces, or a hint of Claude Code's own, whole or cut at its end. */
function holdsNothing(text: string): boolean {
  const words = text.trim();
  if (words === "" || QUEUE_HINTS.includes(words)) return true;
  if (!words.endsWith(CUT_MARK)) return false;
  const start = words.slice(0, -CUT_MARK.length);
  return start.length >= CUT_HINT_MIN && QUEUE_HINTS.some((hint) => hint.startsWith(start));
}

/**
 * Claude Code's prompt, read off its screen. Only the box between the last two rules is read, so an arrow line of the
 * conversation above it never counts. A screen with fewer than two rules, or whose box does not start with the prompt
 * mark (a dialog, a picker), is unknown. A draft is not appendable when Claude Code reads it by its start: the bang
 * mark of bash mode, or a first character `/`, a slash command. The reading's `box` is the box's rows exactly as
 * drawn, joined by line breaks, nothing trimmed. A draft may be a suggestion Claude Code drew (a grey line in the empty
 * box) only when its text is on the box's first row alone: a row of text after the first, or an empty first row with
 * text below it, is a person's draft. While the terminal is open on a sub-agent the empty prompt names it.
 *
 * @param {string} screen - The terminal's screen as text.
 * @returns {PromptReading} Empty when the box holds nothing but spaces or Claude Code's hint about its queue, the sub-agent it writes to, a draft with its text when it holds any, else unknown.
 */
export function readClaudeCodePrompt(screen: string): PromptReading {
  const box = boxOn(screen);
  if (box === undefined) return UNKNOWN;
  const marked = MARK.exec((box[0] ?? "").trimEnd());
  if (marked === null) return UNKNOWN;
  const mark = marked[1] ?? "";
  const text = draftOf(box, mark, (marked[2] ?? "").trimEnd());
  const exact = box.join("\n");
  if (holdsNothing(text)) return { kind: "empty", box: exact };
  const subAgent = mark === "!" ? undefined : SUB_AGENT_HINT.exec(text)?.[1];
  if (subAgent !== undefined) return { kind: "sub-agent", name: subAgent, box: exact };
  const textBelow = box.slice(1).some((line) => line.trim() !== "");
  return {
    kind: "draft",
    text,
    appendable: mark !== "!" && !text.startsWith("/"),
    mayBeSuggestion: !textBelow,
    box: exact,
  };
}
