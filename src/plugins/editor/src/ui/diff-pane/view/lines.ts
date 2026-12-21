// The elements of one row of the diff: the number and text of each side, the band between them, the folded run and the
// ruler's marks. Elements only: a row is built from the model's rows and the colors of the draw.
import { div } from "gpui-kit";
import type { Element } from "gpui-kit";
import { h_flex } from "gpui-base";
import { CHANGE_RULER_THEME_KEYS, type ChangeTint, type DiffTints } from "@herdr-ade/look";
import type { Cell } from "#changes/diff.ts";
import type { RulerMark } from "#changes/nav.ts";
import type { DisplayRow, RowMark } from "#changes/rows.ts";
import type { SyntaxSpan } from "#changes/syntax.ts";
import { mergeSpans, rowSpans, wrapPieces, type Segment, type Span } from "#changes/words.ts";
import type { Tokens } from "../model.ts";
import { color, icon, type Paint } from "./paint.ts";

/** The height of one row in the list that builds only the rows in view, in pixels. */
export const ROW_HEIGHT = 20;
const BAND_WIDTH = 18;
const RULER_WIDTH = 12;

type Tint = Pick<ChangeTint, "line" | "word">;
type ShownRow = Exclude<DisplayRow, { kind: "hidden" }>;

/** What every row of one draw shares. */
export type RowSurface = {
  readonly paint: Paint;
  readonly tokens: Tokens;
  readonly marks: ReadonlyMap<number, RowMark>;
  /** The change block the cursor is on. */
  readonly current: number | undefined;
  /** Whether long lines wrap, so a row grows with its text. */
  readonly wrap: boolean;
  /** Whether the file is a new one, drawn as one column. */
  readonly single: boolean;
};

/** The syntax spans of a line when they still join back to the line's text; plain otherwise, so a line whose text changed is not mis-coloured. */
function spansOf(cell: Cell | undefined, side: SyntaxSpan[][]): SyntaxSpan[] {
  if (!cell) return [];
  const spans = side[cell.line - 1];
  if (spans && spans.map((span) => span.text).join("") === cell.text) return spans;
  return cell.text === "" ? [] : [{ text: cell.text }];
}

function segment(piece: Segment, tint: Tint | undefined, paint: Paint): Element {
  const tone = (piece.color && paint.palette[piece.color]) ?? color(paint, "foreground");
  const el = div().flex_none().whitespace_nowrap().text_color(tone).child(piece.text);
  return piece.changed && tint ? el.bg(tint.word) : el;
}

function segments(pieces: Segment[], tint: Tint | undefined, paint: Paint, wrap: boolean): Element {
  const shown = wrap ? wrapPieces(pieces) : pieces;
  const row = h_flex()
    .flex_1()
    .min_w(0)
    .px(6)
    .overflow_hidden()
    .children(shown.map((piece) => segment(piece, tint, paint)));
  return wrap ? row.flex_wrap() : row;
}

/** What one side of a row draws: the line's number cell and its text cell. */
type Side = {
  readonly cell: Cell | undefined;
  readonly tokens: SyntaxSpan[][];
  readonly marker: string;
  readonly tint: Tint | undefined;
  readonly words: Span[] | undefined;
  /** Colors the changed words; the line's own tint when absent. */
  readonly wordTint?: Tint | undefined;
};

/** The number cell and the text cell of one side of a row. */
function cellsOf(side: Side, paint: Paint, wrap: boolean): [Element, Element] {
  const { cell, tint } = side;
  const wordTint = side.wordTint ?? tint;
  const shade = (el: Element): Element => {
    const washed = tint && cell ? el.bg(tint.line) : el;
    return wrap ? washed.self_stretch() : washed;
  };
  const number = h_flex()
    .w(58)
    .flex_none()
    .px(6)
    .gap(4)
    .text_color(color(paint, "dim"))
    .child(
      div()
        .flex_1()
        .text_right()
        .child(cell ? String(cell.line) : ""),
    )
    .child(
      div()
        .w(8)
        .flex_none()
        .child(cell ? side.marker : ""),
    );
  const merged = mergeSpans(spansOf(cell, side.tokens), wordTint ? side.words : undefined);
  return [shade(number), shade(segments(merged, wordTint, paint, wrap))];
}

/** The folded run: its label, clicked to unfold it. */
function hiddenRow(row: Extract<DisplayRow, { kind: "hidden" }>, paint: Paint): Element {
  return h_flex()
    .w_full()
    .h(ROW_HEIGHT)
    .flex_none()
    .px(12)
    .gap(6)
    .items_center()
    .bg(color(paint, "raised"))
    .text_color(color(paint, "dim"))
    .cursor_pointer()
    .child(icon("chevrons-up-down", 12, color(paint, "dim")))
    .child(row.label);
}

/** The strip between the two sides, tinted for a change. */
function band(row: DisplayRow, tints: DiffTints, wrap: boolean): Element {
  const strip = wrap ? div().w(BAND_WIDTH).self_stretch().flex_none() : div().w(BAND_WIDTH).h_full().flex_none();
  if (row.kind !== "change") return strip;
  return strip.bg((row.right ? tints.added : tints.removed).line);
}

/** The line a row of a file shown at a line is: its number and text, with the match range on it in the added words' tint. */
function plainLine(row: ShownRow, index: number, surface: RowSurface): Element {
  const { paint, wrap } = surface;
  const cell = row.kind === "same" ? row.right : undefined;
  const mark = surface.marks.get(index);
  const words: Span[] | undefined =
    cell && mark
      ? [
          { text: cell.text.slice(0, mark.start), changed: false },
          { text: cell.text.slice(mark.start, mark.end), changed: true },
          { text: cell.text.slice(mark.end), changed: false },
        ]
      : undefined;
  const [no, text] = cellsOf(
    { cell, tokens: surface.tokens.new, marker: "", tint: undefined, words, wordTint: paint.tints.added },
    paint,
    wrap,
  );
  const columns = h_flex().w_full().flex_none();
  return (wrap ? columns.min_h(ROW_HEIGHT).items_start() : columns.h(ROW_HEIGHT)).child(no).child(text);
}

/** The line a row of a diff is: the cursor's bar, the removed side, the band and the added side. */
function diffLine(row: ShownRow, surface: RowSurface): Element {
  const { paint, wrap, tokens } = surface;
  const { tints } = paint;
  const changed = row.kind === "change";
  const words = rowSpans(row);
  const [leftNo, leftText] = cellsOf(
    {
      cell: row.left,
      tokens: tokens.old,
      marker: changed ? "\u2212" : "",
      tint: changed ? tints.removed : undefined,
      words: words?.left,
    },
    paint,
    wrap,
  );
  const [rightNo, rightText] = cellsOf(
    {
      cell: row.right,
      tokens: tokens.new,
      marker: changed ? "+" : "",
      tint: changed ? tints.added : undefined,
      words: words?.right,
    },
    paint,
    wrap,
  );
  const bar = wrap ? div().w(3).self_stretch().flex_none() : div().w(3).h_full().flex_none();
  const marked = changed && row.block === surface.current;
  const columns = h_flex().w_full().flex_none();
  return (wrap ? columns.min_h(ROW_HEIGHT).items_start() : columns.h(ROW_HEIGHT))
    .child(marked ? bar.bg(color(paint, "accent")) : bar)
    .when(!surface.single, (el) =>
      el
        .child(leftNo)
        .child(leftText)
        .child(band(row, tints, wrap)),
    )
    .child(rightNo)
    .child(rightText);
}

/**
 * One row of the list.
 *
 * @param {DisplayRow} row - The row to draw.
 * @param {number} index - The row's index among the rows drawn, which keys its marks.
 * @param {RowSurface} surface - What every row of this draw shares.
 * @param {boolean} plain - Whether the file is shown at a line rather than as a diff.
 * @returns {Element} The row's element.
 */
export function drawRow(row: DisplayRow, index: number, surface: RowSurface, plain: boolean): Element {
  if (row.kind === "hidden") return hiddenRow(row, surface.paint);
  return plain ? plainLine(row, index, surface) : diffLine(row, surface);
}

/**
 * The ruler beside the rows: one mark for each change block, clicked to go to it.
 *
 * @param {readonly RulerMark[]} marks - The marks, placed within the body's height.
 * @param {number | undefined} current - The stop the cursor is on.
 * @param {Paint} paint - The colors of the draw.
 * @param {(stop: number) => void} choose - What a click on a mark asks for.
 * @returns {Element} The ruler's element.
 */
export function ruler(
  marks: readonly RulerMark[],
  current: number | undefined,
  paint: Paint,
  choose: (stop: number) => void,
): Element {
  return div()
    .w(RULER_WIDTH)
    .h_full()
    .flex_none()
    .relative()
    .bg(color(paint, "surface"))
    .border_l(1)
    .border_color(color(paint, "border"))
    .children(
      marks.map((mark) =>
        div()
          .id(`diff-mark-${mark.stop}`)
          .absolute()
          .top(mark.top)
          .left(1)
          .w(RULER_WIDTH - 2)
          .h(mark.size)
          .bg(color(paint, CHANGE_RULER_THEME_KEYS[mark.kind]))
          .cursor_pointer()
          .when(mark.stop === current, (el) => el.border_1().border_color(color(paint, "foreground")))
          .on_click(() => choose(mark.stop)),
      ),
    );
}
