import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import type { RowCounts } from "../branches.ts";
import type { SectionRow } from "../column-rows.ts";
import type { Color } from "@herdr-ade/look";
import type { Colors } from "../view-kit.ts";

/** A small figure, such as a count of added or deleted lines, in `color`. */
export const figure = (text: string, color: Color) => div().text_size(11).text_color(color).child(text);

/** A Lucide icon of this mod's folder, `size` pixels square and drawn in `color`. */
export const icon = (name: string, size: number, color: Color) =>
  svg(`mods/editor-changes/${name}.svg`).size(size).flex_none().text_color(color);

/** The arrow of a fold header: right while folded, down while open. */
export const foldArrow = (folded: boolean, color: Color) => icon(folded ? "chevron-right" : "chevron-down", 12, color);

/** A branch row's counts after its name: the commits behind and ahead of its upstream, each beside its arrow, or that the upstream is gone. */
export const countsChip = (counts: RowCounts, color: Color) =>
  "gone" in counts
    ? div().flex_none().text_size(11).text_color(color).child("upstream gone")
    : h_flex()
        .flex_none()
        .gap(3)
        .items_center()
        .text_size(11)
        .text_color(color)
        .child(String(counts.behind))
        .child(icon("arrow-down", 11, color))
        .child(String(counts.ahead))
        .child(icon("arrow-up", 11, color));

/** One drawn element of a section. */
export type SectionElement = ReturnType<typeof div>;

/** The row of `kind` among the sections rows. */
export type RowOf<Kind extends SectionRow["kind"]> = Extract<SectionRow, { kind: Kind }>;

/** A fold header of the sections column, drawn from its row alone: a fold arrow, the title and its count. A click and a right-click are the list's, not the row's. */
export const headerRow = (row: RowOf<"header">, t: Colors) =>
  h_flex()
    .h(26)
    .w_full()
    .items_center()
    .pl(row.indent)
    .pr(8)
    .gap(6)
    .cursor_pointer()
    .child(foldArrow(row.folded, t["muted"]!))
    .child(div().font_semibold().truncate().child(row.title))
    .child(div().text_size(10).text_color(t["muted"]!).child(String(row.count)));

/** A "Load more" row of the sections column, drawn from its label alone. */
export const loadMoreRow = (label: string, t: Colors) =>
  div()
    .h(26)
    .w_full()
    .px(8)
    .flex()
    .items_center()
    .rounded(7)
    .text_size(11)
    .text_color(t["muted"]!)
    .cursor_pointer()
    .child(label);
