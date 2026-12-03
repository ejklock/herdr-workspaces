import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { relativeAge } from "../age.ts";
import { COMMITS_PAGE } from "../commits.ts";
import type { Colors } from "../view-kit.ts";
import { loadMoreRow, type RowOf } from "./kit.ts";

/** One commit row of the sections column, drawn from its data alone; `now` is the time (Unix seconds) its age is counted to. */
export const commitRow = ({ commit, indent }: RowOf<"commit">, t: Colors, now: number) =>
  h_flex().h(26).w_full().pl(indent).pr(8).gap(8).items_center().rounded(7)
    .child(div().flex_1().min_w(0).truncate().child(commit.subject))
    .child(div().flex_none().text_size(11).text_color(t["muted"]!).child(commit.short))
    .child(div().flex_none().max_w(160).min_w(0).truncate().text_size(11).text_color(t["dim"]!).child(`${commit.author} · ${relativeAge(commit.time, now)}`));

/** The dim line under a subgroup that lists fewer commits than the branch is ahead or behind. */
export const notShownRow = ({ text }: RowOf<"notShown">, t: Colors) =>
  div().h(22).w_full().pl(44).flex().items_center().text_size(11).text_color(t["dim"]!).child(text);

/** The "Load more" row of the commits history. */
export const commitsMoreRow = (t: Colors) => loadMoreRow(`Load more (${COMMITS_PAGE})`, t);
