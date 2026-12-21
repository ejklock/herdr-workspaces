import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import type { Colors } from "../view-kit.ts";
import type { RowOf } from "./kit.ts";

/** One stash row of the sections column, drawn from its data alone: a right-click is the list's, not the row's. */
export const stashRow = ({ stash }: RowOf<"stash">, t: Colors) =>
  h_flex()
    .h(26)
    .w_full()
    .pl(26)
    .pr(8)
    .gap(6)
    .items_center()
    .rounded(7)
    .child(div().flex_1().min_w(0).truncate().child(stash.message))
    .child(div().flex_none().text_size(11).text_color(t["dim"]!).child(stash.age));
