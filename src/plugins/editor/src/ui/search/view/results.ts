// The results in their own scrolling column: a virtual list drawing only the rows on screen. Builds elements only.
import { div, list } from "gpui-kit";
import type { Element } from "gpui-kit";
import { Scrollbar, h_flex, v_flex } from "gpui-base";
import { segmentsOf, type PanelRow } from "#search/panel.ts";
import { foldArrow, type Colors } from "./controls.ts";

/**
 * One row: a file with its match count, or a match with its line number and its preview, the matched spans highlighted.
 *
 * @param {PanelRow} row - The row to draw.
 * @param {boolean} selected - Whether the row is the selected one.
 * @param {Colors} t - The theme's colours.
 * @returns {Element} The row.
 */
function rowOf(row: PanelRow, selected: boolean, t: Colors): Element {
  if (row.kind === "file") {
    return h_flex()
      .h(26)
      .w_full()
      .items_center()
      .px(8)
      .gap(6)
      .rounded(5)
      .cursor_pointer()
      .when(selected, (el) => el.bg(t["selected"]!))
      .child(foldArrow(row.collapsed, t["muted"]!))
      .child(div().flex_1().min_w(0).font_semibold().truncate().child(row.path))
      .child(div().px(5).text_size(10).text_color(t["muted"]!).child(String(row.count)));
  }
  return h_flex()
    .h(22)
    .w_full()
    .items_center()
    .pl(26)
    .pr(8)
    .gap(8)
    .rounded(5)
    .cursor_pointer()
    .when(selected, (el) => el.bg(t["selected"]!))
    .child(div().flex_none().text_size(11).text_color(t["dim"]!).child(String(row.line)))
    .child(
      h_flex()
        .flex_1()
        .min_w(0)
        .overflow_hidden()
        .text_size(12)
        .children(
          segmentsOf(row.text, row.marks).map((piece) =>
            piece.hit
              ? div().flex_none().bg(t["selection"]!).text_color(t["foreground"]!).child(piece.text)
              : div().flex_none().text_color(t["muted"]!).child(piece.text),
          ),
        ),
    );
}

/** What the results list reports: a click on a row, a right click on a row. */
export type ResultsEvents = {
  readonly clicked: (key: string) => void;
  readonly secondaryClicked: (key: string) => void;
};

/**
 * The results in their own scrolling column; the list's click and right-click handlers report the row's key.
 *
 * @param {readonly PanelRow[]} rows - The rows to draw.
 * @param {string | undefined} selectedKey - The key of the selected row.
 * @param {ResultsEvents} events - Where a click on a row is reported.
 * @param {Colors} t - The theme's colours.
 * @returns {Element} The column.
 */
export function results(
  rows: readonly PanelRow[],
  selectedKey: string | undefined,
  events: ResultsEvents,
  t: Colors,
): Element {
  return v_flex()
    .relative()
    .flex_1()
    .min_h(0)
    .child(
      list(
        "search-list",
        rows.length,
        (i) => rows[i]!.key,
        (i) => rowOf(rows[i]!, rows[i]!.key === selectedKey, t),
      )
        .on_item_click((key) => events.clicked(key))
        .on_item_secondary_click((key) => events.secondaryClicked(key))
        .size_full()
        .p(6),
    )
    .child(Scrollbar.vertical("search-list").absolute().inset_0());
}
