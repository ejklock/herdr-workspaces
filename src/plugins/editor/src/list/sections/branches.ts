import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { rowCounts } from "../branches.ts";
import type { Colors } from "../view-kit.ts";
import { countsChip, type RowOf } from "./kit.ts";

/** One branch row of the sections column, drawn from its data alone: a click and a right-click are the list's, not the row's. */
export const branchRow = ({ label, branch, indent }: RowOf<"branch">, t: Colors) => {
  const counts = rowCounts(branch);
  return h_flex()
    .h(26)
    .w_full()
    .pl(indent)
    .pr(8)
    .gap(6)
    .items_center()
    .rounded(7)
    .cursor_pointer()
    .child(
      div()
        .w(10)
        .text_size(10)
        .text_color(t["accent"]!)
        .child(branch.current ? "●" : ""),
    )
    .child(
      div()
        .flex_1()
        .min_w(0)
        .truncate()
        .when(branch.current, (el) => el.font_semibold())
        .child(label),
    )
    .when(counts !== undefined, (el) => el.child(countsChip(counts!, t["dim"]!)));
};
