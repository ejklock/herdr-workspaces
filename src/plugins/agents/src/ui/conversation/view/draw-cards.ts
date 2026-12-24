// Draws the conversation's cards look, chosen in Settings > Look beside the terminal's: a tool group is a rounded card
// whose header opens it, its calls inside under a line, each with its kind's icon, its name in the app's font and a
// command's output in a sunken well; a change to a file is a card whose header bar holds its file and its counts in
// pills, and whose lines sit under two gutters (the old file's number and the new file's) with a bar in the change's
// color at the left of each changed line; the person's message is a bubble in the theme's accent color. The texts,
// folds and "… +N lines" are draw-tools.ts's, so both looks read the same rows.
import { div, svg } from "gpui-kit";
import type { Element } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { STATUS_PULSE, type ChangeTint, type Palette } from "@herdr-ade/look";
import {
  clipped,
  editTints,
  lineWords,
  mono,
  moreFold,
  moreLines,
  showMore,
  tintOf,
  type ToolDrawEnv,
} from "./draw-tools.ts";
import { shellCallBlock } from "./draw-shell.ts";
import {
  callResultLines,
  type CallContent,
  type DiffLineRow,
  type EditRow,
  type ToolCallRow,
  type ToolResultRow,
} from "#chat-view/rows.ts";
import { scrollBox } from "#ui/conversation/view/scroll-box.ts";
import type { BlockScrolls } from "#ui/blocks/view/block-view.ts";

const CARD_RADIUS = 12;
const WELL_RADIUS = 8;
const BUBBLE_TAIL = 6;
const PAD_X = 12;
const PAD_Y = 9;
const GAP = 8;
const STACK = 6;
const ICON = 13;
const NAME_TEXT = 12;
const GUTTER = 34;
const SIGN = 16;
const BAR = 3;
const PILL_PAD_X = 7;
const OUTPUT_MAX_HEIGHT = 240;
/** How far a command's block sits in from the conversation's column: the card's sides and padding. */
const CARD_INSET = 2 * (PAD_X + 1);
/** The line height of a change's lines, as a multiple of the text size. */
const DIFF_LINE_HEIGHT = 1.7;

const icon = (palette: Palette, name: string, color: string): Element =>
  svg(`mods/chat-view/${name}.svg`).size(ICON).flex_shrink_0().text_color(palette.get(color));

/**
 * The person's message as the cards look draws it: the bubble in the accent color, its text in the accent's own ink,
 * its corner by the free side squarer, as a speech bubble's tail.
 *
 * @param {Palette} palette - The theme's colors.
 * @param {Element} bubble - The bubble's box with its size and padding.
 * @returns {Element} The bubble, colored.
 */
export function accentBubble(palette: Palette, bubble: Element): Element {
  return bubble
    .rounded_br(BUBBLE_TAIL)
    .bg(palette.get("accent"))
    .text_color(palette.get("accent_foreground"))
    .shadow_sm();
}

/**
 * A tool group as a card: its header with room around it and a tint when the pointer is over it, then its folding
 * content, all in a rounded box on the raised color.
 *
 * @param {Palette} palette - The theme's colors.
 * @param {(header: (element: Element) => Element, body: (calls: Element[]) => Element[]) => Element} fold - Draws the group's folding row from the card's header and body.
 * @returns {Element} The card.
 */
export function groupCard(
  palette: Palette,
  fold: (header: (element: Element) => Element, body: (calls: Element[]) => Element[]) => Element,
): Element {
  const header = (element: Element): Element => element.px(PAD_X).hover((style) => style.bg(palette.get("hover")));
  const body = (calls: Element[]): Element[] => [
    v_flex()
      .w_full()
      .gap(GAP)
      .px(PAD_X)
      .pt(GAP)
      .pb(PAD_Y + 1)
      .border_t(1)
      .border_color(palette.get("border"))
      .children(calls),
  ];
  return v_flex()
    .w_full()
    .rounded(CARD_RADIUS)
    .border(1)
    .border_color(palette.get("border"))
    .bg(palette.get("raised"))
    .overflow_hidden()
    .child(fold(header, body));
}

/** The icon a call shows by what it did: a terminal for a command, a magnifier for a search, a file for a read, a wrench for any other. */
function callIcon(content: CallContent): string {
  if (content.kind === "command") return "square-terminal";
  if (content.kind === "input") return "wrench";
  return content.folder === "" ? "search" : "file";
}

/** The icon's color: muted once the call ran, the blocked color for a failure, the working color pulsing while it runs. */
function callIconOf(env: ToolDrawEnv, row: ToolCallRow): Element {
  const color = row.result === undefined ? "working" : row.result.failed ? "blocked" : "muted";
  const mark = div()
    .id(`${row.id}-mark`)
    .flex_shrink_0()
    .child(icon(env.palette, callIcon(row.content), color));
  return row.result === undefined ? mark.loop("opacity", STATUS_PULSE) : mark;
}

/** A call's line: its icon, its name in the app's font, what it acted on cut at the right edge, and a detail at the right. */
function callLine(env: ToolDrawEnv, row: ToolCallRow, target: Element[], detail: string | undefined): Element {
  return h_flex()
    .w_full()
    .items_center()
    .gap(GAP)
    .child(callIconOf(env, row))
    .child(
      div()
        .flex_shrink_0()
        .text_size(NAME_TEXT)
        .font_semibold()
        .text_color(env.palette.get("foreground"))
        .child(row.name),
    )
    .child(h_flex().flex_1().min_w(0).overflow_x_hidden().children(target))
    .children(
      detail === undefined
        ? []
        : [
            div()
              .flex_shrink_0()
              .text_size(NAME_TEXT - 1)
              .text_color(env.palette.get("dim"))
              .child(detail),
          ],
    );
}

/** What a well holds: a call's input, or what it answered, in the blocked color when it failed. */
type WellContent = { lines: readonly string[]; failed: boolean; part: keyof BlockScrolls };

/** Lines in a sunken, rounded well, each wrapped when it is wider than the well, scrolling past a height. */
function well(env: ToolDrawEnv, id: string, { lines, failed, part }: WellContent): Element {
  const column = v_flex()
    .px(PAD_X - 2)
    .py(GAP)
    .gap(0)
    .rounded(WELL_RADIUS)
    .bg(env.palette.get("background"))
    .border(1)
    .border_color(env.palette.get("border"))
    .children(lines.map((line) => mono(env, line, failed ? "blocked" : "muted").whitespace_normal()));
  return scrollBox(id, column, { most: OUTPUT_MAX_HEIGHT, scroll: env.scrolls?.[part] });
}

/** A failed call's error in a well under its line; nothing for a call that ran well or still runs. */
const failure = (env: ToolDrawEnv, row: ToolCallRow, result: ToolResultRow | undefined): Element[] =>
  result?.failed === true
    ? [well(env, `${row.id}-error`, { lines: result.text.split("\n"), failed: true, part: "output" })]
    : [];

/** Another tool's input in a well, as indented JSON, and its result in a second well. */
function inputAndResult(env: ToolDrawEnv, row: ToolCallRow, input: string): Element[] {
  const given = (input === "{}" ? "(no input)" : input).split("\n");
  const parts = [well(env, `${row.id}-input`, { lines: given, failed: false, part: "input" })];
  if (row.result === undefined) return parts;
  const lines = callResultLines(row.result);
  return lines.length === 0
    ? parts
    : [...parts, well(env, `${row.id}-result`, { lines, failed: row.result.failed, part: "output" })];
}

/**
 * One call of a tool group, in the cards look.
 *
 * @param {ToolDrawEnv} env - The colors, the code font and the rows kept open.
 * @param {ToolCallRow} row - The call: its name, what it did and its result.
 * @returns {Element} The call's line, and under it a command's output, another tool's input and result, or a failure.
 */
export function drawCardsToolCall(env: ToolDrawEnv, row: ToolCallRow): Element {
  const { content } = row;
  const column = v_flex().w_full().gap(STACK);
  switch (content.kind) {
    case "command":
      return column.child(callLine(env, row, [], content.status)).child(shellCallBlock(env, row, content, CARD_INSET));
    case "line": {
      const target =
        content.folder === ""
          ? [clipped(env, content.target, "muted")]
          : [clipped(env, content.folder, "dim"), clipped(env, content.target, "muted")];
      return column.child(callLine(env, row, target, content.detail)).children(failure(env, row, row.result));
    }
    case "input":
      return column.child(callLine(env, row, [], undefined)).children(inputAndResult(env, row, content.input));
  }
}

/** A gutter of line numbers: right-aligned, in the change's accent on a changed line and dim on a kept one. */
function gutter(env: ToolDrawEnv, tint: ChangeTint | undefined, value: number | undefined, width: number): Element {
  const text = value === undefined ? "" : String(value);
  const run = tint === undefined ? mono(env, text, "dim") : mono(env, text).text_color(tint.accent);
  return div().w(width).flex_none().flex().justify_end().pr(STACK).child(run);
}

/** One line of a change: the old and the new number, the - or + mark, the words; a changed line on its tint with a bar at its left. */
function diffLine(env: ToolDrawEnv, tints: ReturnType<typeof editTints>, line: DiffLineRow): Element {
  const tint = tintOf(tints, line);
  const sign = line.op === "remove" ? "-" : line.op === "add" ? "+" : "";
  const row = h_flex()
    .w_full()
    .items_center()
    .line_height(DIFF_LINE_HEIGHT)
    .border_l(BAR)
    .child(gutter(env, tint, line.oldNumber, GUTTER))
    .child(gutter(env, tint, line.newNumber, GUTTER))
    .child(
      div()
        .w(SIGN)
        .flex_none()
        .flex()
        .justify_center()
        .child(tint === undefined ? mono(env, sign, "dim") : mono(env, sign).text_color(tint.accent)),
    )
    .child(
      h_flex()
        .flex_1()
        .min_w(0)
        .pr(PAD_X)
        .overflow_x_hidden()
        .children(lineWords(env, tint, line)),
    );
  return tint === undefined ? row.border_color(env.palette.get("raised")) : row.bg(tint.line).border_color(tint.accent);
}

/** Hunks as lines, a "⋮" between two of them. */
function hunkLines(env: ToolDrawEnv, tints: ReturnType<typeof editTints>, hunks: EditRow["hunks"]): Element[] {
  const between = (): Element =>
    h_flex()
      .w_full()
      .pl(BAR + 2 * GUTTER)
      .py(2)
      .child(mono(env, "⋮", "dim"));
  return hunks.flatMap((hunk, index) => [
    ...(index === 0 ? [] : [between()]),
    ...hunk.map((line) => diffLine(env, tints, line)),
  ]);
}

/** A count in a small pill on its tint: "+3" on the added tint, "−1" on the removed one. */
function pill(env: ToolDrawEnv, text: string, tint: ChangeTint): Element {
  return div().px(PILL_PAD_X).rounded_full().bg(tint.line).child(mono(env, text).text_color(tint.accent));
}

/** What a change did, in pills at the right of its header; "no changes" for one that left the file as it was. */
function counts(env: ToolDrawEnv, row: EditRow, tints: ReturnType<typeof editTints>): Element {
  const shown =
    row.hunks.length === 0 && row.added === 0 && row.removed === 0
      ? [mono(env, "no changes", "dim")]
      : [pill(env, `+${row.added}`, tints.added), pill(env, `−${row.removed}`, tints.removed)];
  return h_flex().flex_shrink_0().gap(STACK).children(shown);
}

/** The header bar of a change: the pen, "Update", the folder dim and the file in bold, cut at the right, and the counts. */
function editHeader(env: ToolDrawEnv, row: EditRow, tints: ReturnType<typeof editTints>): Element {
  const file = div()
    .min_w(0)
    .truncate()
    .text_size(NAME_TEXT)
    .font_semibold()
    .text_color(env.palette.get("foreground"))
    .child(row.file);
  const folder =
    row.folder === ""
      ? []
      : [div().min_w(0).truncate().text_size(NAME_TEXT).text_color(env.palette.get("dim")).child(row.folder)];
  const color = row.result === undefined ? "working" : row.result.failed ? "blocked" : "accent";
  return h_flex()
    .w_full()
    .items_center()
    .gap(GAP)
    .px(PAD_X)
    .py(PAD_Y)
    .bg(env.palette.get("hover"))
    .border_b(1)
    .border_color(env.palette.get("border"))
    .child(icon(env.palette, "square-pen", color))
    .child(
      div()
        .flex_shrink_0()
        .text_size(NAME_TEXT)
        .font_semibold()
        .text_color(env.palette.get("foreground"))
        .child(row.title),
    )
    .child(
      h_flex()
        .flex_1()
        .min_w(0)
        .overflow_x_hidden()
        .children([...folder, file]),
    )
    .child(counts(env, row, tints));
}

/**
 * A change to a file in the cards look, drawn open: a card with its header bar and its first lines, the rest behind
 * "… +N lines".
 *
 * @param {ToolDrawEnv} env - The colors, the code font and the rows kept open.
 * @param {EditRow} row - The change: the file, the counts, the numbered lines and the result.
 * @returns {Element} The card; the count of the lines left out, and the error of a failed change, inside it.
 */
export function drawCardsEdit(env: ToolDrawEnv, row: EditRow): Element {
  const tints = editTints(env);
  const fold = moreFold(row);
  const lines = hunkLines(env, tints, row.more > 0 && !env.disclosure.isOpen(fold) ? row.head : row.hunks);
  const omitted =
    row.omitted === 0
      ? []
      : [
          h_flex()
            .pl(BAR + 2 * GUTTER + SIGN)
            .child(mono(env, `… ${moreLines(row.omitted)}`, "dim")),
        ];
  // A change with no line to show (an empty file made, a file written with what it held) is its header alone.
  const body = row.hunks.every((hunk) => hunk.length === 0)
    ? []
    : [
        v_flex()
          .w_full()
          .py(STACK)
          .children([...lines, ...showMore(env, fold, row.more, BAR + 2 * GUTTER + SIGN), ...omitted]),
      ];
  const error =
    row.result?.failed === true
      ? [
          div()
            .w_full()
            .p(GAP)
            .child(well(env, `${row.id}-error`, { lines: row.result.text.split("\n"), failed: true, part: "output" })),
        ]
      : [];
  return v_flex()
    .id(`edit-${row.id}`)
    .w_full()
    .rounded(CARD_RADIUS)
    .border(1)
    .border_color(env.palette.get("border"))
    .bg(env.palette.get("raised"))
    .overflow_hidden()
    .child(editHeader(env, row, tints))
    .children(body)
    .children(error);
}
