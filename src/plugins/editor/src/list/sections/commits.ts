import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { commitTooltip, shortAge, subjectParts } from "../age.ts";
import type { CommitColumnRow } from "../column-rows.ts";
import { COMMITS_PAGE } from "../commits.ts";
import type { Color } from "@herdr-ade/look";
import type { Colors } from "../view-kit.ts";
import { icon, loadMoreRow, type RowOf } from "./kit.ts";

/** How a commit row is drawn besides its data: the monospace font of its id and whether it is the commit whose files the upper list shows. */
export type CommitDraw = { mono: string; open: boolean };

/**
 * One commit row of the sections column, drawn from its data alone, in two lines: the subject across the whole width in the
 * foreground color with its conventional-commit type (`feat:`, `fix(list):`) in a softer tone, then the short id in monospace,
 * the short age and the author, smaller and dimmer. A hover tints the row and shows the full subject wrapped to a narrow column, then the author and date;
 * the open commit is marked with the selection color. `now` is the time (Unix seconds) its age is counted to.
 */
export const commitRow = (
  { key, commit, indent }: RowOf<"commit">,
  t: Colors,
  now: number,
  { mono, open }: CommitDraw,
) => {
  const { prefix, rest } = subjectParts(commit.subject);
  const tint = open ? t["selected"]! : t["hover"]!;
  return v_flex()
    .id(key)
    .h(44)
    .w_full()
    .pl(indent)
    .pr(8)
    .py(4)
    .gap(2)
    .rounded(7)
    .cursor_pointer()
    .when(open, (el) => el.bg(t["selected"]!))
    .hover((s) => s.bg(tint))
    .tooltip(commitTooltip(commit))
    .child(
      h_flex()
        .w_full()
        .min_w(0)
        .gap(4)
        .items_center()
        .text_color(t["foreground"]!)
        .when(prefix !== "", (el) => el.child(div().flex_none().text_color(t["muted"]!).child(prefix)))
        .child(div().flex_1().min_w(0).truncate().child(rest.trimStart())),
    )
    .child(
      h_flex()
        .w_full()
        .min_w(0)
        .gap(6)
        .items_center()
        .text_size(11)
        .child(div().flex_none().font_family(mono).text_color(t["muted"]!).child(commit.short))
        .child(
          div()
            .flex_1()
            .min_w(0)
            .truncate()
            .text_color(t["dim"]!)
            .child(`${shortAge(commit.time, now)} · ${commit.author}`),
        ),
    );
};

const statColor = (status: string, t: Colors): Color =>
  status === "A" ? t["ansi2"]! : status === "D" ? t["ansi1"]! : t["blocked"]!;

const RENAMED_FROM: Record<string, string> = { R: "renamed from", C: "copied from" };

/**
 * One row of the files column in the commit mode, drawn from its data alone: a click is the list's, not the row's. The heading
 * names the commit (and a merge's first parent); the Back row returns to the working-tree changes; a file row has its status letter,
 * its path, and for a rename the old path beneath; `selected` is the key of the file shown in the diff pane.
 */
export function commitModeRow(row: CommitColumnRow, t: Colors, selected: string | null) {
  if (row.kind === "commit-head") {
    return v_flex()
      .w_full()
      .px(8)
      .py(6)
      .gap(2)
      .child(div().font_semibold().child(row.title))
      .when(row.note !== undefined, (el) =>
        el.child(
          div()
            .text_size(11)
            .text_color(t["dim"]!)
            .child(row.note ?? ""),
        ),
      );
  }
  if (row.kind === "back") {
    return h_flex()
      .id(row.key)
      .h(28)
      .w_full()
      .px(8)
      .items_center()
      .rounded(7)
      .cursor_pointer()
      .text_color(t["accent"]!)
      .hover((s) => s.bg(t["hover"]!))
      .child(
        h_flex()
          .gap(6)
          .items_center()
          .child(icon("arrow-left", 14, t["accent"]!))
          .child("Back to changes"),
      );
  }
  if (row.kind === "empty") return div().p(8).text_color(t["dim"]!).child(row.text);
  const { file } = row;
  const parts = file.path.split("/"),
    name = parts.pop();
  return v_flex()
    .id(row.key)
    .w_full()
    .min_h(28)
    .px(8)
    .py(4)
    .justify_center()
    .rounded(7)
    .cursor_pointer()
    .when(selected === row.key, (el) => el.bg(t["selected"]!))
    .hover((s) => s.bg(selected === row.key ? t["selected"]! : t["hover"]!))
    .child(
      h_flex()
        .w_full()
        .gap(8)
        .items_center()
        .child(div().w(14).flex_none().text_size(11).text_color(statColor(file.status, t)).child(file.status))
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
        ),
    )
    .when(file.oldPath !== undefined, (el) =>
      el.child(
        div()
          .pl(22)
          .min_w(0)
          .truncate()
          .text_size(11)
          .text_color(t["dim"]!)
          .child(`${RENAMED_FROM[file.status] ?? "from"} ${file.oldPath ?? ""}`),
      ),
    );
}

/** The dim line under a subgroup that lists fewer commits than the branch is ahead or behind. */
export const notShownRow = ({ text }: RowOf<"notShown">, t: Colors) =>
  div().h(22).w_full().pl(44).flex().items_center().text_size(11).text_color(t["dim"]!).child(text);

/** The "Load more" row of the commits history. */
export const commitsMoreRow = (t: Colors) => loadMoreRow(`Load more (${COMMITS_PAGE})`, t);
