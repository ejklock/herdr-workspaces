// Draws tool calls the way the agent's terminal draws them: a round mark and the tool's name, monospace lines, ⎿ before
// what came back. A command is its mark and "<tool> <command>" with its exit status at the right and its first lines of output,
// wrapped, over a "… +N lines" that shows the rest once pressed. A read is its file name after its muted folder, a
// search its pattern, each with its detail at the right. A change to a file is its "Update <folder>/<file> +A −R" line
// over its diff: one gutter of line numbers (the old file's for a kept or removed line, the new file's for an added
// one), the - or + mark, the lines and their changed words on the colors of the look package's `diffTints`. A line cut at the right
// edge ends in "…".
import { div } from "gpui-kit";
import type { Element } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import {
  diffTints,
  STATUS_PULSE,
  TOOL_RAN_THEME_KEY,
  type ChangeTint,
  type DiffTints,
  type Palette,
} from "@herdr-ade/look";
import { shellCallBlock } from "./draw-shell.ts";
import {
  callResultLines,
  type DiffLineRow,
  type Disclosure,
  type EditRow,
  type ToolCallRow,
  type ToolResultRow,
} from "#chat-view/rows.ts";
import { scrollBox } from "#ui/conversation/view/scroll-box.ts";
import type { BlockScrolls } from "#ui/blocks/view/block-view.ts";

/** What the drawing of a tool call needs from the view: the colors, the font for code, and the rows it keeps open. */
export type ToolDrawEnv = {
  palette: Palette;
  /** The font for code and tool output; empty for the app's own. */
  mono: string;
  /** The conversation column's width, in pixels, which a command's block breaks its lines to. */
  column: number;
  disclosure: Disclosure;
  /** Where the call's input and output are scrolled, which its own view keeps; none for a call drawn in place. */
  scrolls?: BlockScrolls | undefined;
  toggle(row: { id: string; defaultOpen: boolean }): void;
};

/** The size of a tool's name line, and of a group's title. */
export const TOOL_TEXT = 13;
const LINE_TEXT = 12;
const GAP = 6;
const STACK = 2;
/** How far a call's output, and a picture its result returned, sit in from the call's line. */
export const INDENT = 18;
const GUTTER = 38;
const SIGN = 16;
const HUNK_PAD = 8;
const WORD_RADIUS = 3;
const OUTPUT_MAX_HEIGHT = 240;
/** How far a command's block sits in from the conversation's column: the call's indent in the column, then its own. */
const TERMINAL_INSET = 22 + INDENT;
/** The line height of a diff's lines, as a multiple of the text size. */
const DIFF_LINE_HEIGHT = 1.7;

/**
 * The mark before a tool's name: a circle where the "⏺" of the code font drew its own, measured on a shot of the window. The
 * box is as wide as that character, and the circle stands 1 pixel in from its left and 1 above the middle of the line.
 */
const MARK = { dot: 8, box: 11, left: 1, below: 2 } as const;
const RESULT_MARK = "⎿";

/** A run of monospace text in the env's code font, on one line. */
export function mono(env: ToolDrawEnv, text: string, color = "foreground"): Element {
  const line = div().text_size(LINE_TEXT).text_color(env.palette.get(color)).whitespace_nowrap().child(text);
  return env.mono === "" ? line : line.font_family(env.mono);
}

/** Monospace text that ends in "…" when the space left is too narrow for it. */
export const clipped = (env: ToolDrawEnv, text: string, color = "foreground"): Element =>
  mono(env, text, color).min_w(0).truncate();

/** "+N lines", the count after the "…" of something cut. */
export const moreLines = (count: number): string => `+${count} ${count === 1 ? "line" : "lines"}`;

/**
 * The mark before a tool's name: the theme's terminal green, its blocked color for a failure, pulsing while the call runs. It
 * is a box with a background and nothing in it, which Herdr can fade without drawing the conversation again; a "⏺" is text.
 */
function mark(env: ToolDrawEnv, id: string, result: ToolResultRow | undefined): Element {
  const color = result === undefined ? "working" : result.failed ? "blocked" : TOOL_RAN_THEME_KEY;
  const dot = div().id(`${id}-mark`).size(MARK.dot).flex_shrink_0().rounded_full().bg(env.palette.get(color));
  return h_flex()
    .w(MARK.box)
    .pl(MARK.left)
    .pb(MARK.below)
    .flex_shrink_0()
    .child(result === undefined ? dot.loop("opacity", STATUS_PULSE) : dot);
}

/** The first line of a call, after its mark: its name in bold, what it acted on, cut at the right edge, and a detail at the right. */
function nameLine(
  env: ToolDrawEnv,
  row: { id: string; result: ToolResultRow | undefined },
  name: string,
  target: Element[],
  detail: Element[],
): Element {
  return h_flex()
    .w_full()
    .items_center()
    .gap(GAP)
    .child(mark(env, row.id, row.result))
    .child(mono(env, name).flex_shrink_0().font_bold())
    .child(h_flex().flex_1().min_w(0).overflow_x_hidden().gap(0).children(target))
    .children(detail.map((element) => element.flex_shrink_0()));
}

/** What came back, after ⎿: lines of text in the result's color, each wrapped when it is wider than the space. */
function resultLines(env: ToolDrawEnv, lines: readonly string[], failed: boolean): Element {
  return h_flex()
    .w_full()
    .pl(INDENT)
    .gap(GAP)
    .items_start()
    .child(mono(env, RESULT_MARK, "dim"))
    .child(
      v_flex()
        .flex_1()
        .min_w(0)
        .gap(0)
        .children(lines.map((line) => mono(env, line, failed ? "blocked" : "muted").whitespace_normal())),
    );
}

/** A failed call's error under its line; nothing for a call that ran well or still runs. */
const failure = (env: ToolDrawEnv, result: ToolResultRow | undefined): Element[] =>
  result?.failed === true ? [resultLines(env, result.text.split("\n"), true)] : [];

/**
 * "… +N lines" under the first lines of something long, pressed once to show the rest; it is gone once the rest shows.
 *
 * @param {ToolDrawEnv} env - The colors, the code font and the rows kept open.
 * @param {{ id: string; defaultOpen: boolean }} fold - The row that keeps whether the rest shows.
 * @param {number} count - How many lines are hidden.
 * @param {number} indent - How far the button sits in, in pixels.
 * @returns {Element[]} The button while the rest is hidden; nothing when there is no rest or it shows.
 */
export function showMore(
  env: ToolDrawEnv,
  fold: { id: string; defaultOpen: boolean },
  count: number,
  indent: number,
): Element[] {
  if (count === 0 || env.disclosure.isOpen(fold)) return [];
  return [
    h_flex()
      .id(`${fold.id}-toggle`)
      .pl(indent)
      .gap(STACK * 2)
      .cursor_pointer()
      .on_click(() => env.toggle(fold))
      .child(mono(env, "…", "dim"))
      .child(mono(env, moreLines(count), "accent")),
  ];
}

/** Another tool's input, as indented JSON, and its result. */
function inputAndResult(env: ToolDrawEnv, row: ToolCallRow, input: string): Element[] {
  const parts = [
    h_flex()
      .w_full()
      .pl(INDENT)
      .child(mono(env, input === "{}" ? "(no input)" : input, "dim").whitespace_normal()),
  ];
  if (row.result === undefined) return parts;
  const lines = callResultLines(row.result);
  if (lines.length === 0) return parts;
  return [
    ...parts,
    scrollBox(`${row.id}-output`, v_flex().child(resultLines(env, lines, row.result.failed)), {
      most: OUTPUT_MAX_HEIGHT,
      scroll: env.scrolls?.output,
    }),
  ];
}

/** A file's folder, muted, and its name: what a read or a change acted on. */
const fileTarget = (env: ToolDrawEnv, folder: string, file: string): Element[] =>
  folder === "" ? [clipped(env, file)] : [clipped(env, folder, "muted"), clipped(env, file)];

/**
 * One call of a tool group, in the terminal's look.
 *
 * @param {ToolDrawEnv} env - The colors, the code font and the rows kept open.
 * @param {ToolCallRow} row - The call: its name, what it did and its result.
 * @returns {Element} The call's first line, and under it a command's output, another tool's input and result, or a failure.
 */
export function drawToolCall(env: ToolDrawEnv, row: ToolCallRow): Element {
  const { content } = row;
  const column = v_flex().w_full().gap(STACK);
  switch (content.kind) {
    case "command": {
      const status = content.status === undefined ? [] : [mono(env, content.status, "dim")];
      return column.child(nameLine(env, row, row.name, [], status)).child(
        h_flex()
          .w_full()
          .pl(INDENT)
          .child(shellCallBlock(env, row, content, TERMINAL_INSET)),
      );
    }
    case "line": {
      const detail = content.detail === undefined ? [] : [mono(env, content.detail, "dim")];
      return column
        .child(nameLine(env, row, row.name, fileTarget(env, content.folder, content.target), detail))
        .children(failure(env, row.result));
    }
    case "input":
      return column.child(nameLine(env, row, row.name, [], [])).children(inputAndResult(env, row, content.input));
  }
}

/**
 * The tint of a changed line; none for a line kept as it was.
 *
 * @param {DiffTints} tints - The colors of added and removed lines.
 * @param {DiffLineRow} line - The line.
 * @returns {ChangeTint | undefined} The removed or added tint, or undefined for a kept line.
 */
export const tintOf = (tints: DiffTints, line: DiffLineRow): ChangeTint | undefined =>
  line.op === "remove" ? tints.removed : line.op === "add" ? tints.added : undefined;

/**
 * The colors of a change's lines, mixed from the theme's background, text and terminal red and green.
 *
 * @param {ToolDrawEnv} env - The colors.
 * @returns {DiffTints} The tints of added and removed lines.
 */
export function editTints(env: ToolDrawEnv): DiffTints {
  const names = ["background", "foreground", "ansi1", "ansi2"] as const;
  return diffTints(Object.fromEntries(names.map((name) => [name, env.palette.get(name)])));
}

/**
 * A changed line's text as runs in the code font, its changed words on the tint's word color; the last run gives way
 * to the edge and ends in "…", the runs before it keep their width.
 *
 * @param {ToolDrawEnv} env - The colors and the code font.
 * @param {ChangeTint | undefined} tint - The line's tint; undefined for a kept line.
 * @param {DiffLineRow} line - The line.
 * @returns {Element[]} The runs, in order.
 */
export function lineWords(env: ToolDrawEnv, tint: ChangeTint | undefined, line: DiffLineRow): Element[] {
  const last = line.segments.length - 1;
  return line.segments.map((segment, index) => {
    const run = tint === undefined ? mono(env, segment.text) : mono(env, segment.text).text_color(tint.text);
    const sized = index === last ? run.min_w(0).truncate() : run.flex_shrink_0();
    return segment.changed && tint !== undefined ? sized.bg(tint.word).rounded(WORD_RADIUS) : sized;
  });
}

function diffLine(env: ToolDrawEnv, tints: DiffTints, line: DiffLineRow): Element {
  const tint = tintOf(tints, line);
  const words = lineWords(env, tint, line);
  const accent = (value: string): Element =>
    tint === undefined ? mono(env, value, "dim") : mono(env, value).text_color(tint.accent);
  const row = h_flex()
    .w_full()
    .items_center()
    .line_height(DIFF_LINE_HEIGHT)
    .child(
      div()
        .w(GUTTER)
        .flex_none()
        .flex()
        .justify_end()
        .child(accent(line.number === undefined ? "" : String(line.number))),
    )
    .child(
      div()
        .w(SIGN)
        .flex_none()
        .flex()
        .justify_center()
        .child(accent(line.op === "remove" ? "-" : line.op === "add" ? "+" : " ")),
    )
    .child(h_flex().flex_1().min_w(0).overflow_x_hidden().children(words));
  return tint === undefined ? row : row.bg(tint.line);
}

/** Hunks as lines, a "⋮" between two of them. */
function hunkLines(env: ToolDrawEnv, tints: DiffTints, hunks: EditRow["hunks"]): Element[] {
  return hunks.flatMap((hunk, index) => [
    ...(index === 0
      ? []
      : [
          h_flex()
            .pl(GUTTER)
            .child(mono(env, "⋮", "dim")),
        ]),
    ...hunk.map((line) => diffLine(env, tints, line)),
  ]);
}

/** What a change did, at the right of its line: "+A −R", or "no changes" for one that left the file as it was. */
function changeCounts(env: ToolDrawEnv, row: EditRow, tints: DiffTints): Element {
  const counts =
    row.hunks.length === 0 && row.added === 0 && row.removed === 0
      ? [mono(env, "no changes", "dim")]
      : [
          mono(env, `+${row.added}`).text_color(tints.added.accent),
          mono(env, `−${row.removed}`).text_color(tints.removed.accent),
        ];
  return h_flex().gap(GAP).children(counts);
}

/** The fold of a change's lines past its first ones. */
export const moreFold = (row: { id: string }): { id: string; defaultOpen: boolean } => ({
  id: `${row.id}#more`,
  defaultOpen: false,
});

/**
 * A change to a file, drawn open: "Update <folder>/<file> +A −R" and its first lines, the rest behind "… +N lines".
 *
 * @param {ToolDrawEnv} env - The colors, the code font and the rows kept open.
 * @param {EditRow} row - The change: the file, the counts, the numbered lines and the result.
 * @returns {Element} The change's first line over the diff; the count of the lines left out, and the error of a failed change, under it.
 */
export function drawEdit(env: ToolDrawEnv, row: EditRow): Element {
  const tints = editTints(env);
  const fold = moreFold(row);
  const lines = hunkLines(env, tints, row.more > 0 && !env.disclosure.isOpen(fold) ? row.head : row.hunks);
  const omitted =
    row.omitted === 0
      ? []
      : [
          h_flex()
            .pl(GUTTER + SIGN)
            .child(mono(env, `… ${moreLines(row.omitted)}`, "dim")),
        ];
  // A change with no line to show (an empty file made, a file written with what it held) is its header alone.
  const body = row.hunks.every((hunk) => hunk.length === 0)
    ? []
    : [
        h_flex()
          .w_full()
          .pl(GAP)
          .child(
            v_flex()
              .flex_1()
              .min_w(0)
              .pl(HUNK_PAD)
              .border_l(1)
              .border_color(env.palette.get("border"))
              .children([...lines, ...showMore(env, fold, row.more, GUTTER + SIGN), ...omitted]),
          ),
      ];
  return v_flex()
    .id(`edit-${row.id}`)
    .w_full()
    .gap(STACK)
    .child(nameLine(env, row, row.title, fileTarget(env, row.folder, row.file), [changeCounts(env, row, tints)]))
    .children(body)
    .children(failure(env, row.result));
}
