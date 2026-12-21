import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { relativeAge } from "../age.ts";
import { PAGE, type Row } from "../graph.ts";
import type { Colors } from "../view-kit.ts";
import { loadMoreRow, type RowOf } from "./kit.ts";

/** The graph cell's lane width and the row height, in px. */
const GRAPH_LANE = 12,
  GRAPH_ROW = 28;

/** A 2px bar or join of the graph cell, in the theme color the lane was given. */
const lane = (left: number, top: number, width: number, height: number, color: string, t: Colors) =>
  div()
    .absolute()
    .left(left)
    .top(top)
    .w(width)
    .h(height)
    .bg(t[color] ?? t["foreground"]!);

/** The graph cell of a row: the lanes entering above the middle, the ones leaving below it, a join at the middle where a lane changes column, and the node. */
const graphCell = (row: Row, width: number, t: Colors) => {
  const middle = GRAPH_ROW / 2;
  const bars = [
    ...row.top.map((b) => lane(b.column * GRAPH_LANE + GRAPH_LANE / 2 - 1, 0, 2, middle, b.color, t)),
    ...row.bottom.map((b) => lane(b.column * GRAPH_LANE + GRAPH_LANE / 2 - 1, middle, 2, middle, b.color, t)),
    ...row.joins.map((j) =>
      lane(
        Math.min(j.from, j.to) * GRAPH_LANE + GRAPH_LANE / 2 - 1,
        middle - 1,
        Math.abs(j.to - j.from) * GRAPH_LANE + 2,
        2,
        j.color,
        t,
      ),
    ),
  ];
  const dot = div()
    .absolute()
    .left(row.node * GRAPH_LANE + GRAPH_LANE / 2 - 4)
    .top(middle - 4)
    .w(8)
    .h(8)
    .rounded_full()
    .bg(row.head ? t["accent"]! : (t[row.nodeColor] ?? t["foreground"]!));
  return div()
    .relative()
    .flex_none()
    .w(width * GRAPH_LANE)
    .h(GRAPH_ROW)
    .children(bars)
    .child(dot);
};

/** One history row of the sections column, drawn from its data alone with its lanes: a right-click is the list's, not the row's; `now` is the time (Unix seconds) its age is counted to. */
export const graphRow = ({ row, width }: RowOf<"graph">, t: Colors, now: number) => {
  const { commit } = row;
  return h_flex()
    .h(GRAPH_ROW)
    .w_full()
    .px(8)
    .gap(8)
    .items_center()
    .child(graphCell(row, width, t))
    .child(div().flex_1().min_w(0).truncate().child(commit.subject))
    .children(
      commit.labels.map((l) =>
        div()
          .flex_none()
          .max_w(120)
          .min_w(0)
          .truncate()
          .px(5)
          .rounded(7)
          .bg(t["raised"]!)
          .text_size(10)
          .text_color(
            l.kind === "head"
              ? t["accent"]!
              : l.kind === "tag"
                ? t["ansi3"]!
                : l.kind === "remote"
                  ? t["muted"]!
                  : t["foreground"]!,
          )
          .child(l.name),
      ),
    )
    .child(
      div()
        .flex_none()
        .max_w(160)
        .min_w(0)
        .truncate()
        .text_size(11)
        .text_color(t["dim"]!)
        .child(`${commit.author} · ${relativeAge(commit.time, now)}`),
    );
};

/** The "Load more" row of the graph. */
export const graphMoreRow = (t: Colors) => loadMoreRow(`Load more (${PAGE})`, t);
