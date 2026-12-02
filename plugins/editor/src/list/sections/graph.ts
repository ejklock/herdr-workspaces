import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import type { Context } from "gpui-kit";
import { relativeAge } from "../age.ts";
import { PAGE, hasMore, type Commit, type Row } from "../graph.ts";
import { commitMenu } from "../menus.ts";
import type { Colors } from "../view-kit.ts";
import type { SectionKit } from "./kit.ts";

/** The graph cell's lane width and the row height, in px. */
const GRAPH_LANE = 12, GRAPH_ROW = 28;

/** What the Graph section shows: the commits read, their laid-out rows, how many columns the widest row needs, how many pages were asked for, and the time now (Unix seconds) that the rows' ages are counted to. */
export type GraphData = { commits: readonly Commit[]; rows: readonly Row[]; width: number; pages: number; now: number };

/** What the Graph section triggers: the "Load more" row. */
export type GraphActions = { loadMore: (cx: Context) => void };

/** A 2px bar or join of the graph cell, in the theme color the lane was given. */
const lane = (left: number, top: number, width: number, height: number, color: string, t: Colors) =>
  div().absolute().left(left).top(top).w(width).h(height).bg(t[color] ?? t["foreground"]!);

/** The graph cell of a row: the lanes entering above the middle, the ones leaving below it, a join at the middle where a lane changes column, and the node. */
const graphCell = (row: Row, width: number, t: Colors) => {
  const middle = GRAPH_ROW / 2;
  const bars = [
    ...row.top.map(b => lane(b.column * GRAPH_LANE + GRAPH_LANE / 2 - 1, 0, 2, middle, b.color, t)),
    ...row.bottom.map(b => lane(b.column * GRAPH_LANE + GRAPH_LANE / 2 - 1, middle, 2, middle, b.color, t)),
    ...row.joins.map(j => lane(Math.min(j.from, j.to) * GRAPH_LANE + GRAPH_LANE / 2 - 1, middle - 1, Math.abs(j.to - j.from) * GRAPH_LANE + 2, 2, j.color, t)),
  ];
  const dot = div().absolute().left(row.node * GRAPH_LANE + GRAPH_LANE / 2 - 4).top(middle - 4).w(8).h(8).rounded_full().bg(row.head ? t["accent"]! : t[row.nodeColor] ?? t["foreground"]!);
  return div().relative().flex_none().w(width * GRAPH_LANE).h(GRAPH_ROW).children(bars).child(dot);
};

const graphRow = (kit: SectionKit, row: Row, width: number, now: number) => {
  const { t } = kit, { commit } = row;
  return h_flex().id(`graph-${commit.sha}`).h(GRAPH_ROW).flex_none().px(8).gap(8).items_center().hover(s => s.bg(t["hover"]!))
    .on_mouse_down("right", () => kit.openMenu({ kind: "commit", sha: commit.sha }, commitMenu(commit.sha)))
    .child(graphCell(row, width, t))
    .child(div().flex_1().min_w(0).truncate().child(commit.subject))
    .children(commit.labels.map(l => div().flex_none().max_w(120).min_w(0).truncate().px(5).rounded(7).bg(t["raised"]!).text_size(10)
      .text_color(l.kind === "head" ? t["accent"]! : l.kind === "tag" ? t["ansi3"]! : l.kind === "remote" ? t["muted"]! : t["foreground"]!).child(l.name)))
    .child(div().flex_none().max_w(160).min_w(0).truncate().text_size(11).text_color(t["dim"]!).child(`${commit.author} · ${relativeAge(commit.time, now)}`));
};

/** The Graph section: its fold header, the history rows with their lanes, and "Load more" while the history may hold more. */
export const graphSection = (kit: SectionKit, { commits, rows, width, pages, now }: GraphData, { loadMore }: GraphActions) => {
  const { t } = kit, open = !kit.isFolded("graph");
  const more = div().id("graph-more").h(26).flex_none().px(8).flex().items_center().rounded(7).text_size(11).text_color(t["muted"]!)
    .when(kit.idle(), el => el.cursor_pointer().hover(s => s.bg(t["hover"]!))).on_click((_e, cx) => loadMore(cx)).child(`Load more (${PAGE})`);
  return [kit.fold("graph", "Graph", open ? commits.length : 0, 8)]
    .concat(open ? rows.map(r => graphRow(kit, r, width, now)) : [])
    .concat(open && hasMore(commits.length, pages) ? [more] : []);
};
