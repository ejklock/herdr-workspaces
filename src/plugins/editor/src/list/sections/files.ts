import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import type { ColumnRow, Section } from "../column-rows.ts";
import type { Color } from "@herdr-ade/look";
import type { Colors } from "../view-kit.ts";
import { figure, foldArrow } from "./kit.ts";

const SECTION_TITLES: Record<Section, string> = {
  merge: "Merge Changes",
  staged: "Staged Changes",
  changes: "Changes",
};

/** What a row of the files column is drawn with: the colors, the selection key of the row shown in the diff pane and the text of an empty Changes section. */
export type FilesDraw = { t: Colors; selected: string | null; emptyText: string };

const statColor = (status: string, t: Colors): Color =>
  status === "A" ? t["ansi2"]! : status === "D" || status === "U" ? t["ansi1"]! : t["blocked"]!;

/** One row of the files column, drawn from the model alone: a click and a right-click are the list's, not the row's. */
export function columnRow(row: ColumnRow, { t, selected, emptyText }: FilesDraw) {
  if (row.kind === "header") {
    return h_flex()
      .h(26)
      .w_full()
      .items_center()
      .pl(8)
      .pr(8)
      .gap(6)
      .cursor_pointer()
      .child(foldArrow(row.folded, t["muted"]!))
      .child(div().font_semibold().truncate().child(SECTION_TITLES[row.section]))
      .child(div().text_size(10).text_color(t["muted"]!).child(String(row.count)));
  }
  if (row.kind === "empty") return div().p(8).text_color(t["dim"]!).child(emptyText);
  const parts = row.path.split("/"),
    name = parts.pop(),
    f = row.file;
  return h_flex()
    .h(28)
    .w_full()
    .px(8)
    .gap(8)
    .items_center()
    .rounded(7)
    .cursor_pointer()
    .when(selected === row.key, (el) => el.bg(t["selected"]!))
    .child(div().w(14).text_size(11).text_color(statColor(f.status, t)).child(f.status))
    .child(
      h_flex()
        .flex_1()
        .min_w(0)
        .child(
          div()
            .text_color(t["dim"]!)
            .truncate()
            .child(parts.length ? parts.join("/") + "/" : ""),
        )
        .child(
          div()
            .max_w(260)
            .min_w(0)
            .truncate()
            .child(name ?? ""),
        ),
    )
    .when(f.add > 0, (el) => el.child(figure(`+${f.add}`, t["ansi2"]!)))
    .when(f.del > 0, (el) => el.child(figure(`−${f.del}`, t["ansi1"]!)));
}
