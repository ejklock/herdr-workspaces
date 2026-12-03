import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import type { SectionRow } from "../column-rows.ts";
import type { Colors, Hex } from "../view-kit.ts";

/** A small figure, such as a count of added or deleted lines, in `color`. */
export const figure = (text: string, color: Hex) => div().text_size(11).text_color(color).child(text);

/** One drawn element of a section. */
export type SectionElement = ReturnType<typeof div>;

/** The row of `kind` among the sections rows. */
export type RowOf<Kind extends SectionRow["kind"]> = Extract<SectionRow, { kind: Kind }>;

/** A fold header of the sections column, drawn from its row alone: a fold arrow, the title and its count. A click and a right-click are the list's, not the row's. */
export const headerRow = (row: RowOf<"header">, t: Colors) =>
  h_flex().h(26).w_full().items_center().pl(row.indent).pr(8).gap(6).cursor_pointer()
    .child(div().w(12).text_size(10).text_color(t["muted"]!).child(row.folded ? "▸" : "▾"))
    .child(div().font_semibold().truncate().child(row.title))
    .child(div().text_size(10).text_color(t["muted"]!).child(String(row.count)));

/** A "Load more" row of the sections column, drawn from its label alone. */
export const loadMoreRow = (label: string, t: Colors) =>
  div().h(26).w_full().px(8).flex().items_center().rounded(7).text_size(11).text_color(t["muted"]!).cursor_pointer().child(label);
