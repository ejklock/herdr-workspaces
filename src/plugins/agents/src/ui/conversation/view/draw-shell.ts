// Draws a shell block as a terminal shows it, black in every theme: the command after a dim "$ ", colored by its syntax
// with the theme's bright ANSI colors lightened until they read on the black, broken before its top-level &&, ||, |
// and ; when it does not fit the block; then what it printed, light, or in the blocked color when it failed, over a
// "… +N lines" that shows the rest. A button at the top right copies the command as it ran. The agent's sh, bash,
// shell, zsh and console fences draw in the same block.
import { div, svg } from "gpui-kit";
import type { Element } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import {
  SHELL_BLACK,
  SHELL_DIM_BASE,
  SHELL_TEXT,
  SHELL_TOKEN_THEME_KEYS,
  type Color,
  type Palette,
} from "@herdr-ade/look";
import { commandOutputLines, type CallContent, type Disclosure, type ToolCallRow } from "#chat-view/rows.ts";
import {
  consoleLines,
  legibleOn,
  lineWidth,
  shellLines,
  shellTokens,
  type ShellToken,
  type ShellTokenKind,
} from "#chat-view/shell-syntax.ts";
import { scrollBox } from "#ui/conversation/view/scroll-box.ts";
import type { BlockScrolls } from "#ui/blocks/view/block-view.ts";

/** The prompt, the comments and the "…": the text at half strength. */
const SHELL_DIM: Color = legibleOn(SHELL_BLACK, SHELL_DIM_BASE);

/** The theme's color each kind of token takes; a kind left out is drawn in the block's text color. */
const SYNTAX: Partial<Record<ShellTokenKind, string>> = SHELL_TOKEN_THEME_KEYS;

const CODE_TEXT = 12;
/** A character's width in the code font, as a share of its size. */
const CHARACTER_WIDTH = 0.6;
const RADIUS = 8;
const PAD_X = 12;
const PAD_Y = 8;
const STACK = 2;
const GAP = 8;
const COPY_ICON = 13;
const OUTPUT_MAX_HEIGHT = 240;
const PROMPT = "$ ";
/** The fewest columns a command breaks for, however narrow the block. */
const MIN_COLUMNS = 20;

/** What the block needs from the view: the colors, the code font, the column's width and the rows kept open. */
export type ShellDrawEnv = {
  palette: Palette;
  /** The font for code; empty for the app's own. */
  mono: string;
  /** The conversation column's width, in pixels. */
  column: number;
  disclosure: Disclosure;
  /** Where the call's input and output are scrolled, which its own view keeps; none for a call drawn in place. */
  scrolls?: BlockScrolls | undefined;
  toggle(row: { id: string; defaultOpen: boolean }): void;
};

/** What a command printed: its lines, whether it failed, and how many more lines show once "… +N lines" is pressed. */
export type ShellOutput = {
  lines: readonly string[];
  failed: boolean;
  fold: { id: string; defaultOpen: boolean };
  more: number;
};

/** A run of text in the code font, on one line, in a color of its own. */
function code(env: Pick<ShellDrawEnv, "mono">, text: string, color: Color): Element {
  const run = div().text_size(CODE_TEXT).text_color(color).whitespace_nowrap().child(text);
  return env.mono === "" ? run : run.font_family(env.mono);
}

/** The theme's colors made legible on the black, by name, kept for as long as the draw that made the palette. */
const legible = new WeakMap<Palette, Map<string, Color>>();

/** A theme color made legible on the black, worked out once per palette: a long conversation asks for it thousands of times. */
function onBlack(palette: Palette, name: string): Color {
  const known = legible.get(palette) ?? new Map<string, Color>();
  legible.set(palette, known);
  const color = known.get(name) ?? legibleOn(SHELL_BLACK, palette.get(name));
  known.set(name, color);
  return color;
}

/** The color a token takes on the black: its kind's theme color made legible, the dim gray for a comment. */
function tokenColor(palette: Palette, kind: ShellTokenKind): Color {
  if (kind === "comment") return SHELL_DIM;
  const name = SYNTAX[kind];
  return name === undefined ? SHELL_TEXT : onBlack(palette, name);
}

/** How many characters fit on a line of a block whose sides sit `inset` pixels in from the column's. */
function columnsFor(env: Pick<ShellDrawEnv, "column">, inset: number): number {
  const room = env.column - inset - 2 * PAD_X - COPY_ICON - GAP - PROMPT.length * CODE_TEXT * CHARACTER_WIDTH;
  return Math.max(MIN_COLUMNS, Math.floor(room / (CODE_TEXT * CHARACTER_WIDTH)));
}

/** A run of a line's text in one color. */
type Run = { text: string; color: Color };

/** Characters that may take two columns, so a line's length says less than its width: from Hangul on, emoji included. */
const WIDE = /[\u1100-\uffff]/;

/**
 * The runs a line is drawn in: each blank with the run before it, and neighbors of one color together when the line fits.
 * A line too wide, or whose characters may be, keeps a run per token, since it wraps between runs.
 */
function lineRuns(palette: Palette, tokens: readonly ShellToken[], prompt: string, columns: number): Run[] {
  const fits = lineWidth(tokens) <= columns && !tokens.some(({ text }) => WIDE.test(text));
  const runs: Run[] = prompt === "" ? [] : [{ text: prompt, color: SHELL_DIM }];
  for (const { kind, text } of tokens) {
    const last = runs.at(-1);
    const color = tokenColor(palette, kind);
    if (last !== undefined && (kind === "space" || (fits && color === last.color))) last.text += text;
    else runs.push({ text, color });
  }
  return runs;
}

/**
 * A line of a command: its runs in their colors, wrapped when too wide. The line holds the font and the block's text
 * color, which its runs inherit, so a run in that color is only its text: each call to the kit costs in a long
 * conversation.
 */
function codeLine(env: Pick<ShellDrawEnv, "mono">, runs: readonly Run[]): Element {
  const line = h_flex()
    .w_full()
    .flex_wrap()
    .items_start()
    .gap(0)
    .text_size(CODE_TEXT)
    .text_color(SHELL_TEXT)
    .whitespace_nowrap()
    .children(runs.map(({ text, color }) => (color === SHELL_TEXT ? text : div().text_color(color).child(text))));
  return env.mono === "" ? line : line.font_family(env.mono);
}

/** A command's lines, colored and broken to fit, the first after the prompt when `prompt` is set. */
function commandLines(
  env: Pick<ShellDrawEnv, "palette" | "mono" | "column">,
  command: string,
  inset: number,
  prompt: string,
): Element[] {
  const columns = columnsFor(env, inset);
  return shellLines(shellTokens(command), columns).map((line, index) =>
    codeLine(env, lineRuns(env.palette, line, index === 0 ? prompt : " ".repeat(prompt.length), columns)),
  );
}

/** The button at the block's top right that copies the command as it ran. */
function copyButton(id: string, text: string): Element {
  return div()
    .id(`${id}-copy`)
    .flex_shrink_0()
    .cursor_pointer()
    .opacity(0.6)
    .hover((style) => style.opacity(1))
    .on_click((_event, cx) => cx.write_to_clipboard(text))
    .child(svg("mods/chat-view/copy.svg").size(COPY_ICON).text_color(SHELL_TEXT));
}

/** The black box: the code beside its copy button, then whatever comes under it. */
function block(id: string, copied: string, code: Element[], under: Element[]): Element {
  return v_flex()
    .id(id)
    .w_full()
    .rounded(RADIUS)
    .bg(SHELL_BLACK)
    .px(PAD_X)
    .py(PAD_Y)
    .gap(STACK)
    .overflow_x_hidden()
    .child(
      h_flex()
        .w_full()
        .items_start()
        .gap(GAP)
        .child(v_flex().flex_1().min_w(0).gap(STACK).children(code))
        .child(copyButton(id, copied)),
    )
    .children(under);
}

/** "… +N lines" inside the block, pressed once to show the rest; nothing when there is no rest or it shows. */
function shellMore(env: ShellDrawEnv, output: ShellOutput): Element[] {
  if (output.more === 0 || env.disclosure.isOpen(output.fold)) return [];
  const label = `+${output.more} ${output.more === 1 ? "line" : "lines"}`;
  return [
    h_flex()
      .id(`${output.fold.id}-toggle`)
      .gap(STACK * 2)
      .cursor_pointer()
      .on_click(() => env.toggle(output.fold))
      .child(code(env, "…", SHELL_DIM))
      .child(code(env, label, onBlack(env.palette, "accent"))),
  ];
}

/** What the command printed, wrapped, scrolling past a height, and the toggle that shows the rest. */
function outputLines(env: ShellDrawEnv, id: string, output: ShellOutput): Element[] {
  const color = output.failed ? onBlack(env.palette, "blocked") : SHELL_TEXT;
  const lines = scrollBox(
    `${id}-output`,
    v_flex()
      .gap(0)
      .children(output.lines.map((line) => code(env, line, color).whitespace_normal())),
    { most: OUTPUT_MAX_HEIGHT, scroll: env.scrolls?.output },
  );
  return [...(output.lines.length === 0 ? [] : [lines]), ...shellMore(env, output)];
}

/**
 * A shell tool's call in its black block: the command after the prompt, colored and broken to fit, then its output.
 *
 * @param {ShellDrawEnv} env - The colors, the code font, the column's width and the rows kept open.
 * @param {string} id - The block's id, unique in the conversation.
 * @param {string} command - The command as it ran; the copy button copies it.
 * @param {ShellOutput | undefined} output - What it printed; undefined while it runs.
 * @param {number} inset - How far the block's sides sit in from the column's, in pixels.
 * @returns {Element} The block.
 */
export function commandBlock(
  env: ShellDrawEnv,
  id: string,
  command: string,
  output: ShellOutput | undefined,
  inset: number,
): Element {
  return block(
    id,
    command,
    commandLines(env, command, inset, PROMPT),
    output === undefined ? [] : outputLines(env, id, output),
  );
}

/** The fold of a command's output past its first lines. */
export const outputFold = (row: { id: string }): { id: string; defaultOpen: boolean } => ({
  id: `${row.id}#output`,
  defaultOpen: false,
});

/**
 * A shell tool's call in its black block: its command, then its first lines of output and "… +N lines", or its error
 * when it failed; the command alone while it runs.
 *
 * @param {ShellDrawEnv} env - The colors, the code font, the column's width and the rows kept open.
 * @param {ToolCallRow} row - The call and its result.
 * @param {Extract<CallContent, { kind: "command" }>} content - The command and its output's first lines and rest.
 * @param {number} inset - How far the block's sides sit in from the column's, in pixels.
 * @returns {Element} The block.
 */
export function shellCallBlock(
  env: ShellDrawEnv,
  row: ToolCallRow,
  content: Extract<CallContent, { kind: "command" }>,
  inset: number,
): Element {
  const fold = outputFold(row);
  const { result } = row;
  const output: ShellOutput | undefined =
    result === undefined
      ? undefined
      : result.failed
        ? { lines: result.text.split("\n"), failed: true, fold, more: 0 }
        : {
            lines: commandOutputLines(content, result, env.disclosure.isOpen(fold)),
            failed: false,
            fold,
            more: content.more,
          };
  return commandBlock(env, `${row.id}-shell`, content.command, output, inset);
}

/**
 * An sh, bash, shell, zsh or console fence of the agent's text in the black block: a script colored and broken to fit;
 * a console fence's prompt lines as commands after their prompt, its other lines as output.
 *
 * @param {Pick<ShellDrawEnv, "palette" | "mono" | "column">} env - The colors, the code font and the column's width.
 * @param {string} id - The block's id, unique in the conversation.
 * @param {{ code: string; console: boolean }} fence - The fence's code and whether it is a console fence.
 * @returns {Element} The block; its copy button copies the script, or a console fence's commands.
 */
export function fenceBlock(
  env: Pick<ShellDrawEnv, "palette" | "mono" | "column">,
  id: string,
  fence: { code: string; console: boolean },
): Element {
  if (!fence.console) return block(id, fence.code, commandLines(env, fence.code, 0, ""), []);
  const lines = consoleLines(fence.code);
  const drawn = lines.flatMap((line) =>
    line.kind === "command"
      ? commandLines(env, line.text, 0, PROMPT)
      : [code(env, line.text, SHELL_TEXT).whitespace_normal()],
  );
  const commands = lines
    .filter((line) => line.kind === "command")
    .map((line) => line.text)
    .join("\n");
  return block(id, commands, drawn, []);
}
