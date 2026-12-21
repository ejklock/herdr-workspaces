// The diff pane drawn from its model: the header, the notice, and the rows in the list that builds only the rows in view, or in the
// wrapped list when long lines wrap, with the scrollbar and the ruler beside them. Builds elements only.
import { div, list } from "gpui-kit";
import type { Element } from "gpui-kit";
import { Scrollbar, h_flex, v_flex, v_virtual_list } from "gpui-base";
import type { ViewCtx } from "@herdr-ade/view-program";
import { currentBlock, isNewFile, rulerMarks } from "#changes/nav.ts";
import type { DisplayRow } from "#changes/rows.ts";
import type { DiffPaneModel, DiffPaneMsg } from "./model.ts";
import { header } from "./view/header.ts";
import type { DiffPaneHandles } from "./view/handles.ts";
import { ROW_HEIGHT, drawRow, ruler, type RowSurface } from "./view/lines.ts";
import { color, makePaint, type Paint } from "./view/paint.ts";

type Ctx = ViewCtx<DiffPaneMsg, DiffPaneHandles>;

/** What lets a click on a hidden-lines row find its run: that row's id, and each other row's place. */
function keyOf(shown: readonly DisplayRow[], index: number): string {
  const row = shown[index];
  return row?.kind === "hidden" ? `hidden:${row.id}` : `row:${index}`;
}

/** The rows' list: every row built at once when lines wrap, since a row's height is its text's; only the rows in view otherwise. */
function rows(model: DiffPaneModel, surface: RowSurface, ctx: Ctx): Element {
  const { shown } = model;
  const plain = model.target?.kind === "at";
  const toggle = (key: string): void => ctx.dispatch({ type: "rowToggled", key });
  if (model.wrap) {
    return list(
      "diff-rows-wrap",
      shown.length,
      (i) => keyOf(shown, i),
      (i) => drawRow(shown[i]!, i, surface, plain),
    )
      .on_item_click((key) => toggle(key))
      .track_scroll(ctx.handles.scroller)
      .size_full();
  }
  return v_virtual_list(
    "diff-rows",
    shown.length,
    ROW_HEIGHT,
    (i) => keyOf(shown, i),
    (range) => shown.slice(range.start, range.end).map((row, i) => drawRow(row, range.start + i, surface, plain)),
  )
    .on_item_click((key) => toggle(key))
    .track_scroll(ctx.handles.scroller)
    .size_full();
}

/** The body: the rows with their scrollbar and the ruler, or the message that stands in their place. */
function body(model: DiffPaneModel, paint: Paint, ctx: Ctx): Element {
  if (model.message !== undefined) return div().p(12).text_color(color(paint, "dim")).child(model.message);
  const surface: RowSurface = {
    paint,
    tokens: model.tokens,
    marks: model.marks,
    current: currentBlock(model.shown, model.cursor),
    wrap: model.wrap,
    single: isNewFile(model.rows),
  };
  const marks = rulerMarks(model.shown, model.bodyHeight);
  return h_flex()
    .id("diff-body")
    .flex_1()
    .min_h(0)
    .on_size_change((size) => ctx.dispatch({ type: "resized", height: size.height }))
    .child(
      div()
        .flex_1()
        .min_w(0)
        .h_full()
        .relative()
        .child(rows(model, surface, ctx))
        .child(
          Scrollbar.vertical(model.wrap ? "diff-rows-wrap" : "diff-rows")
            .viewport_from_layout()
            .absolute()
            .inset_0(),
        ),
    )
    .child(ruler(marks, model.cursor, paint, (stop) => ctx.dispatch({ type: "stopChosen", stop })));
}

/**
 * Draws the pane.
 *
 * @param {DiffPaneModel} model - The pane's model.
 * @param {Ctx} ctx - How to send a message, and the scroll handle both lists track.
 * @returns {Element} The pane's element.
 */
export function view(model: DiffPaneModel, ctx: Ctx): Element {
  const paint = makePaint(model.theme);
  return v_flex()
    .id("diff")
    .size_full()
    .min_h(0)
    .overflow_hidden()
    .bg(color(paint, "background"))
    .text_color(color(paint, "foreground"))
    .text_size(12)
    .font_family(model.font)
    .child(header(model, paint, ctx.dispatch))
    .when(model.notice !== undefined, (el) =>
      el.child(
        div()
          .px(12)
          .py(6)
          .flex_none()
          .text_color(color(paint, "dim"))
          .child(model.notice ?? ""),
      ),
    )
    .child(body(model, paint, ctx));
}
