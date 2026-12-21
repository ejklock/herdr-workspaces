import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import type { Colors } from "../view-kit.ts";
import { baseName, worktreeLabel, worktreeMarkers } from "../worktrees.ts";
import type { RowOf } from "./kit.ts";

/** One worktree row of the sections column, drawn from its data alone: a click and a right-click are the list's, not the row's. */
export const worktreeRow = ({ worktree: w }: RowOf<"worktree">, t: Colors) =>
  h_flex()
    .h(26)
    .w_full()
    .pl(26)
    .pr(8)
    .gap(6)
    .items_center()
    .rounded(7)
    .cursor_pointer()
    .child(
      div()
        .flex_none()
        .max_w(200)
        .min_w(0)
        .truncate()
        .when(w.current, (el) => el.font_semibold())
        .child(baseName(w.path)),
    )
    .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t["dim"]!).child(worktreeLabel(w)))
    .children(
      worktreeMarkers(w).map((m) =>
        div()
          .flex_none()
          .text_size(m === "●" ? 10 : 11)
          .text_color(m === "●" ? t["accent"]! : t["muted"]!)
          .child(m),
      ),
    );
