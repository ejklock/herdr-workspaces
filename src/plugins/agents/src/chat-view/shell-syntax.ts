// How the chat reads a shell command to draw it in its black block: the command split into tokens by kind (its name,
// flags, strings, variables, substitutions, operators, redirections, comments, heredocs) that join back into the
// command as written; its lines broken before each top-level &&, ||, | and ; when a line does not fit the block; the
// agent's Markdown cut around its shell fences; and a syntax color lightened until it reads on the black. Pure: the
// view draws what this answers.
import type { Color } from "@herdr-ade/look";

/** What a run of a shell command is, which picks its color. */
export type ShellTokenKind =
  | "command"
  | "word"
  | "flag"
  | "string"
  | "variable"
  | "substitution"
  | "operator"
  | "symbol"
  | "comment"
  | "heredoc"
  | "space"
  | "newline";

/** A run of a shell command and its kind; the runs of a command join back into it. */
export type ShellToken = { kind: ShellTokenKind; text: string };

/** A heredoc whose body starts at the next line: the line that ends it, and whether that line may start with tabs. */
type PendingHeredoc = { terminator: string; stripTabs: boolean };

/** The tokenizer's place in the command. */
type Scan = { src: string; at: number; tokens: ShellToken[]; commandNext: boolean; heredocs: PendingHeredoc[] };

/*
 * Sticky, each matched in place by `matchAt`. Herdr runs this in an interpreter that copies a slice and starts a pattern
 * slowly: 29 commands of a real sub-agent took it 75 to 90 ms when each token was matched on a copy of the rest of the
 * command, and it stops a draw at about 50 ms.
 */
const OPERATOR = /(?:&&|\|\||\|&|;;|\||;)/y;
const HEREDOC = /<<(?!<)(-?)[ \t]*(['"]?)([\w.-]+)\2/y;
const SYMBOL = /(?:\d*(?:>&|<&)(?:\d+|-)?|\d*(?:>>|>\||<<<|<>|>|<)|&>>|&>|&|\(|\))/y;
/** Any whitespace but a line end, the carriage return of a CRLF and a no-break space included. */
const BLANK = /[^\S\n]+/y;
const PLAIN = /[^\s'"`$\\&|;<>()]+/y;
const ASSIGNMENT = /[A-Za-z_]\w*=/y;
const NAMED_VARIABLE = /\$(?:[A-Za-z_]\w*|\d|[?@#$!*-])/y;
const WORD_END = /[\s&|;<>()]/;
/** The characters a token that is not a word can start with; any other starts a word, with no reader tried. */
const CONTROL_START = /[\s#&|;<>()\d]/;

/** What a sticky pattern matches at a place in the command; null when it matches nothing there. */
function matchAt(pattern: RegExp, src: string, at: number): RegExpExecArray | null {
  pattern.lastIndex = at;
  return pattern.exec(src);
}

/**
 * Where a quoted or nested run that starts at `from` ends: the index just after its closing character, or the end of
 * the text when it never closes.
 *
 * @param {string} src - The command.
 * @param {number} from - The index of the run's first character (a quote, a backtick, or the `$` of `$(` or `${`).
 * @returns {number} The index after the run.
 */
function runEnd(src: string, from: number): number {
  if (src.startsWith("$(", from)) return closingParen(src, from + 2);
  if (src.startsWith("${", from)) return closingAt(src, src.indexOf("}", from + 2));
  if (src.startsWith("$'", from)) return quoteEnd(src, from + 2, "'", true);
  const quote = src[from] ?? "";
  return quoteEnd(src, from + 1, quote, quote !== "'");
}

/** The index after a closing character found at `index`, or the text's end when it was not found. */
const closingAt = (src: string, index: number): number => (index === -1 ? src.length : index + 1);

/** The index after the character at `at` inside a quoted run: past an escaped character, or past a `$(…)` or backtick run nested in double quotes. */
function quotedStep(src: string, at: number, quote: string, escapes: boolean): number {
  if (escapes && src[at] === "\\") return at + 2;
  if (quote === '"' && (src.startsWith("$(", at) || src[at] === "`")) return runEnd(src, at);
  return at + 1;
}

/** The index after the quote that closes a quoted run whose text starts at `from`; a backslash escapes when `escapes`. */
function quoteEnd(src: string, from: number, quote: string, escapes: boolean): number {
  let at = from;
  while (at < src.length && src[at] !== quote) at = quotedStep(src, at, quote, escapes);
  return Math.min(src.length, at + 1);
}

/** How a parenthesis changes the depth of a `$(…)`. */
const DEPTH: Readonly<Record<string, number>> = { "(": 1, ")": -1 };
const QUOTES = new Set(["'", '"', "`"]);

/** The index after the character at `at` inside a `$(…)`: past an escaped character or a quoted run. */
function parenStep(src: string, at: number): number {
  const char = src[at] ?? "";
  if (char === "\\") return at + 2;
  return QUOTES.has(char) ? runEnd(src, at) : at + 1;
}

/** The index after the `)` that closes a `$(` whose inside starts at `from`, past quotes and nested parentheses. */
function closingParen(src: string, from: number): number {
  let depth = 1;
  let at = from;
  while (at < src.length && depth > 0) {
    depth += DEPTH[src[at] ?? ""] ?? 0;
    at = parenStep(src, at);
  }
  return Math.min(src.length, at);
}

/** The kind and the end of the word segment at the scan's place that is not plain text, or undefined when it is plain. */
function quotedSegment(src: string, at: number): { kind: ShellTokenKind; end: number } | undefined {
  const char = src[at];
  if (char === "'" || char === '"' || src.startsWith("$'", at)) return { kind: "string", end: runEnd(src, at) };
  if (char === "`" || src.startsWith("$(", at)) return { kind: "substitution", end: runEnd(src, at) };
  if (src.startsWith("${", at)) return { kind: "variable", end: runEnd(src, at) };
  const named = char === "$" ? matchAt(NAMED_VARIABLE, src, at) : null;
  return named === null ? undefined : { kind: "variable", end: at + named[0].length };
}

/** The end of the plain text at `at`: a run of ordinary characters, an escaped character, or a lone `$`. */
function plainEnd(src: string, at: number): number {
  if (src[at] === "\\") return Math.min(src.length, at + 2);
  const plain = matchAt(PLAIN, src, at);
  return plain === null ? at + 1 : at + plain[0].length;
}

const PLAIN_KINDS: ReadonlySet<ShellTokenKind> = new Set(["command", "flag", "word"]);

/**
 * The kind of a word's plain run: the kind of the plain run just before it in the same word, which it extends; a
 * command's name or a flag when it starts the word; a word otherwise.
 */
function plainKind(scan: Scan, previous: ShellTokenKind | undefined, text: string): ShellTokenKind {
  if (previous !== undefined) return PLAIN_KINDS.has(previous) ? previous : "word";
  if (text.startsWith("-")) return "flag";
  return scan.commandNext ? "command" : "word";
}

/** Reads one word: its plain runs, strings, variables and substitutions up to a blank or an operator. */
function readWord(scan: Scan): void {
  const { src } = scan;
  const assignment = scan.commandNext ? matchAt(ASSIGNMENT, src, scan.at) : null;
  if (assignment !== null) {
    scan.tokens.push({ kind: "variable", text: assignment[0] });
    scan.at += assignment[0].length;
  }
  let previous: ShellTokenKind | undefined = assignment === null ? undefined : "variable";
  while (scan.at < src.length && !WORD_END.test(src[scan.at] ?? "")) {
    const segment = quotedSegment(src, scan.at);
    const end = segment?.end ?? plainEnd(src, scan.at);
    const text = src.slice(scan.at, end);
    const kind: ShellTokenKind = segment?.kind ?? plainKind(scan, previous, text);
    const last = scan.tokens.at(-1);
    if (segment === undefined && kind === previous && last !== undefined) last.text += text;
    else scan.tokens.push({ kind, text });
    previous = kind;
    scan.at = end;
  }
  if (assignment === null) scan.commandNext = false;
}

/** Whether a heredoc's line is its terminator. */
const terminates = (heredoc: PendingHeredoc, line: string): boolean =>
  (heredoc.stripTabs ? line.replace(/^\t+/, "") : line) === heredoc.terminator;

/** Reads one line of a heredoc's body and its line end; true when it was the terminator or the text's last line. */
function readHeredocLine(scan: Scan, heredoc: PendingHeredoc): boolean {
  const newline = scan.src.indexOf("\n", scan.at);
  const line = scan.src.slice(scan.at, newline === -1 ? scan.src.length : newline);
  if (line !== "") scan.tokens.push({ kind: "heredoc", text: line });
  scan.at += line.length;
  if (newline === -1 || terminates(heredoc, line)) return true;
  scan.tokens.push({ kind: "newline", text: "\n" });
  scan.at += 1;
  return false;
}

/** Reads the bodies of the heredocs opened on the line just ended, each up to its terminator line, which it keeps. */
function readHeredocBodies(scan: Scan): void {
  for (const heredoc of scan.heredocs.splice(0)) {
    let ended = false;
    while (!ended && scan.at < scan.src.length) ended = readHeredocLine(scan, heredoc);
  }
}

/** Reads a token that a pattern at the scan's place matches; false when none matches. */
function readPattern(scan: Scan, pattern: RegExp, kind: ShellTokenKind): RegExpExecArray | undefined {
  const match = matchAt(pattern, scan.src, scan.at);
  if (match === null) return undefined;
  scan.tokens.push({ kind, text: match[0] });
  scan.at += match[0].length;
  return match;
}

/** Reads a line end, then the bodies of the heredocs its line opened; false when no line ends here. */
function readNewline(scan: Scan): boolean {
  if (scan.src[scan.at] !== "\n") return false;
  scan.tokens.push({ kind: "newline", text: "\n" });
  scan.at += 1;
  scan.commandNext = true;
  readHeredocBodies(scan);
  return true;
}

/** Reads a comment, from its `#` to the end of its line; false when none starts here. */
function readComment(scan: Scan): boolean {
  if (scan.src[scan.at] !== "#") return false;
  const newline = scan.src.indexOf("\n", scan.at);
  const end = newline === -1 ? scan.src.length : newline;
  scan.tokens.push({ kind: "comment", text: scan.src.slice(scan.at, end) });
  scan.at = end;
  return true;
}

/** Reads blanks; false when none are here. */
const readBlank = (scan: Scan): boolean => readPattern(scan, BLANK, "space") !== undefined;

/** Reads an operator, after which a command starts; false when none is here. */
function readOperator(scan: Scan): boolean {
  if (readPattern(scan, OPERATOR, "operator") === undefined) return false;
  scan.commandNext = true;
  return true;
}

/** The readers of the tokens that are not words, in the order they are tried. */
const CONTROL_READERS: readonly ((scan: Scan) => boolean)[] = [
  readNewline,
  readComment,
  readBlank,
  readOperator,
  readRedirection,
];

/** Reads the token at the scan's place that is not a word; false when a word starts there. */
const readControl = (scan: Scan): boolean =>
  CONTROL_START.test(scan.src[scan.at] ?? "") && CONTROL_READERS.some((read) => read(scan));

/** Reads a heredoc marker or a redirection; false when neither starts at the scan's place. */
function readRedirection(scan: Scan): boolean {
  const heredoc = readPattern(scan, HEREDOC, "heredoc");
  if (heredoc !== undefined) {
    scan.heredocs.push({ terminator: heredoc[3] ?? "", stripTabs: heredoc[1] === "-" });
    return true;
  }
  const symbol = readPattern(scan, SYMBOL, "symbol");
  if (symbol !== undefined && symbol[0] === "(") scan.commandNext = true;
  return symbol !== undefined;
}

/**
 * A shell command split into tokens by kind. The first word of the command, and of each command after an operator, a
 * `(` or a line end, is the command's name; a `NAME=value` before it is a variable. A quote, a `$(…)` or a backtick
 * run holds whatever it contains, operators included; one that never closes runs to the end.
 *
 * @param {string} command - The command as the agent ran or wrote it.
 * @returns {ShellToken[]} Its tokens, which join back into the command.
 */
export function shellTokens(command: string): ShellToken[] {
  const scan: Scan = { src: command, at: 0, tokens: [], commandNext: true, heredocs: [] };
  while (scan.at < command.length) {
    const before = scan.at;
    if (!readControl(scan)) readWord(scan);
    // A character no reader takes stays a word of its own, so the scan always moves on.
    if (scan.at === before) {
      scan.tokens.push({ kind: "word", text: command[before] ?? "" });
      scan.at += 1;
    }
  }
  return scan.tokens;
}

/** The indent before each line after a break. */
const CONTINUATION: ShellToken = { kind: "space", text: "  " };

/**
 * The width of a line of tokens.
 *
 * @param {readonly ShellToken[]} line - The line's tokens.
 * @returns {number} Its width, in characters.
 */
export const lineWidth = (line: readonly ShellToken[]): number =>
  line.reduce((width, token) => width + token.text.length, 0);

/** A line without the blanks at its end. */
function trimEnd(line: ShellToken[]): ShellToken[] {
  let end = line.length;
  while (end > 0 && line[end - 1]?.kind === "space") end -= 1;
  return line.slice(0, end);
}

/** How a token changes the depth of subshells and brace groups: +1 for `(` or `{`, -1 for `)` or `}`, else 0. */
function nesting(token: ShellToken): number {
  if (token.text === "(" || (token.text === "{" && token.kind !== "string")) return 1;
  if (token.text === ")" || (token.text === "}" && token.kind !== "string")) return -1;
  return 0;
}

/** One of the command's own lines, broken before each top-level operator when it is wider than `columns`. */
function breakLine(line: ShellToken[], columns: number): ShellToken[][] {
  if (lineWidth(line) <= columns || !line.some((token) => token.kind === "operator")) return [line];
  const lines: ShellToken[][] = [];
  let current: ShellToken[] = [];
  let depth = 0;
  for (const token of line) {
    depth = Math.max(0, depth + nesting(token));
    if (token.kind === "operator" && depth === 0 && current.some((kept) => kept.kind !== "space")) {
      lines.push(trimEnd(current));
      current = [CONTINUATION];
    }
    current.push(token);
  }
  return [...lines, current];
}

/**
 * The lines a command is drawn on: each of its own lines, and a line wider than the block broken before each of its
 * top-level operators, the lines after a break indented by two spaces. An operator inside a quote, a `$(…)` or a heredoc
 * is part of a token, so it never breaks.
 *
 * @param {readonly ShellToken[]} tokens - The command's tokens, from `shellTokens`.
 * @param {number} columns - How many characters fit on a line of the block.
 * @returns {ShellToken[][]} The tokens of each line, without the line ends.
 */
export function shellLines(tokens: readonly ShellToken[], columns: number): ShellToken[][] {
  const own: ShellToken[][] = [[]];
  for (const token of tokens) {
    if (token.kind === "newline") own.push([]);
    else own.at(-1)?.push(token);
  }
  return own.flatMap((line) => breakLine(line, columns));
}

/** A part of the agent's Markdown: text drawn as Markdown, or a shell fence's code drawn in the black block. */
export type MarkdownPart = { kind: "markdown"; text: string } | { kind: "shell"; code: string; console: boolean };

const SHELL_LANGUAGES = new Set(["sh", "bash", "shell", "zsh", "console"]);
const FENCE_OPEN = /^(\s*)(`{3,}|~{3,})([^`]*)$/;

/** An open fence: its marker, and the shell fence's lines when it is a shell fence at the left edge. */
type OpenFence = { marker: string; shell: { lines: string[]; console: boolean } | undefined };

/** Whether a line closes a fence opened with `marker`: the same character, at least as many, and nothing after. */
function closes(line: string, marker: string): boolean {
  const close = /^\s*(`{3,}|~{3,})\s*$/.exec(line);
  return close !== null && (close[1] ?? "")[0] === marker[0] && (close[1] ?? "").length >= marker.length;
}

/** The fence a line opens: a shell fence when it sits at the left edge and its info string starts with a shell's name. */
function opens(line: string): OpenFence | undefined {
  const open = FENCE_OPEN.exec(line);
  if (open === null) return undefined;
  const language = (open[3] ?? "").trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  const shell =
    open[1] === "" && SHELL_LANGUAGES.has(language) ? { lines: [], console: language === "console" } : undefined;
  return { marker: open[2] ?? "", shell };
}

/** A shell fence's part: a console part when the fence is a console fence or one of its lines starts with a `$ ` prompt. */
function shellPart(shell: { lines: string[]; console: boolean }): MarkdownPart {
  const prompted = shell.lines.some((line) => line.startsWith("$ "));
  return { kind: "shell", code: shell.lines.join("\n"), console: shell.console || prompted };
}

/** The fence splitter's place: the parts so far, the Markdown lines not yet a part, and the fence open now. */
type FenceScan = { parts: MarkdownPart[]; text: string[]; fence: OpenFence | undefined };

/** Ends the Markdown part so far, which is dropped when it is only blank. */
function flushMarkdown(scan: FenceScan): void {
  const joined = scan.text.join("\n");
  if (joined.trim() !== "") scan.parts.push({ kind: "markdown", text: joined });
  scan.text = [];
}

/** A line outside a fence: Markdown, or the opening of a fence, which ends the Markdown part when it is a shell fence. */
function readOutsideFence(scan: FenceScan, line: string): void {
  scan.fence = opens(line);
  if (scan.fence?.shell === undefined) scan.text.push(line);
  else flushMarkdown(scan);
}

/** A line inside a fence: its code, or its closing line, which makes a shell fence a part. */
function readInsideFence(scan: FenceScan, fence: OpenFence, line: string): void {
  const closing = closes(line, fence.marker);
  if (fence.shell === undefined) scan.text.push(line);
  else if (!closing) fence.shell.lines.push(line);
  else scan.parts.push(shellPart(fence.shell));
  if (closing) scan.fence = undefined;
}

/**
 * The agent's Markdown cut around its shell fences: a fence at the left edge whose info string starts with sh, bash,
 * shell, zsh or console becomes a shell part, read as a console fence when it is one or a line starts with a `$ `
 * prompt; the text around it stays Markdown. A fence of another language, a shell
 * fence inside it, and an indented fence (one inside a list) stay in the Markdown. A shell fence that never closes runs
 * to the end.
 *
 * @param {string} markdown - The agent's text.
 * @returns {MarkdownPart[]} Its parts in order; no Markdown part that is only blank.
 */
export function shellFences(markdown: string): MarkdownPart[] {
  const scan: FenceScan = { parts: [], text: [], fence: undefined };
  for (const line of markdown.split("\n")) {
    if (scan.fence === undefined) readOutsideFence(scan, line);
    else readInsideFence(scan, scan.fence, line);
  }
  if (scan.fence?.shell !== undefined) scan.parts.push(shellPart(scan.fence.shell));
  flushMarkdown(scan);
  return scan.parts;
}

/** A line of a console fence: a command after its `$ ` or `% ` prompt, or what it printed. */
export type ConsoleLine = { kind: "command" | "output"; text: string };

/**
 * A console fence's lines: one after a `$ ` or `% ` prompt is a command, without its prompt; any other is output.
 *
 * @param {string} code - The fence's code.
 * @returns {ConsoleLine[]} Its lines in order.
 */
export function consoleLines(code: string): ConsoleLine[] {
  return code
    .split("\n")
    .map((line) => (/^[$%] /.test(line) ? { kind: "command", text: line.slice(2) } : { kind: "output", text: line }));
}

/** A color's red, green and blue, 0 to 255; a short `#rgb` is read as `#rrggbb`, and an alpha is ignored. */
function channels(color: Color): [number, number, number] {
  // oxlint-disable-next-line unicorn/no-useless-spread -- `color` is a string, so the spread splits it into its characters
  const hex = color.length === 4 ? [...color.slice(1)].map((digit) => digit + digit).join("") : color.slice(1, 7);
  return [0, 2, 4].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) || 0) as [number, number, number];
}

/** A color's relative luminance, as WCAG 2 defines it. */
function luminance(color: Color): number {
  const [red, green, blue] = channels(color).map((channel) => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/**
 * The contrast ratio between two colors, as WCAG 2 defines it: from 1 (the same) to 21 (black on white).
 *
 * @param {Color} one - A color.
 * @param {Color} other - The other color.
 * @returns {number} The ratio of the lighter's luminance to the darker's, each plus 0.05.
 */
export function contrast(one: Color, other: Color): number {
  const [lighter, darker] = [luminance(one), luminance(other)].sort((a, b) => b - a) as [number, number];
  return (lighter + 0.05) / (darker + 0.05);
}

/** The ratio a syntax color keeps against the block's black, which WCAG asks of body text. */
const LEGIBLE = 4.5;
const STEP = 0.05;

/** A color moved toward white by `amount`, 0 to 1. */
function towardWhite(color: Color, amount: number): Color {
  const mixed = channels(color).map((channel) => Math.round(channel + (255 - channel) * amount));
  return `#${mixed.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * A theme's color as the black block draws it: as it is when it reads at 4.5:1 on the background, otherwise lightened
 * toward white, in steps of 5%, until it does.
 *
 * @param {Color} background - The block's black.
 * @param {Color} color - The theme's color.
 * @returns {Color} The color, lightened as little as it takes.
 */
export function legibleOn(background: Color, color: Color): Color {
  for (let amount = 0; amount < 1; amount += STEP) {
    const shade = amount === 0 ? color : towardWhite(color, amount);
    if (contrast(background, shade) >= LEGIBLE) return shade;
  }
  return "#ffffff";
}
