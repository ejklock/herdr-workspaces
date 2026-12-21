// The lower column of the Changes list drawn from its model: Branches, Commits, Stashes, Worktrees and Graph in one virtual list, below
// the branch name and stash message rows (`view/input-rows.ts`) while one is open. Builds elements only.
import { list } from "gpui-kit";
import type { Element } from "gpui-kit";
import { v_flex, Scrollbar } from "gpui-base";
import type { ViewCtx } from "@herdr-ade/view-program";
import type { SectionRow } from "#list/column-rows.ts";
import { branchRow } from "#list/sections/branches.ts";
import { commitRow, commitsMoreRow, notShownRow } from "#list/sections/commits.ts";
import { graphMoreRow, graphRow } from "#list/sections/graph.ts";
import { headerRow } from "#list/sections/kit.ts";
import { stashRow } from "#list/sections/stashes.ts";
import { worktreeRow } from "#list/sections/worktrees.ts";
import type { Colors } from "#list/view-kit.ts";
import type { ChangesModel, ChangesMsg } from "../model.ts";
import { sectionRowsOf } from "../rows.ts";
import type { ChangesHandles } from "./handles.ts";
import { inputRows } from "./input-rows.ts";

type Ctx = ViewCtx<ChangesMsg, ChangesHandles>;

/** What a row is drawn with besides its data: the colors, the time (Unix seconds) the ages are counted to, the monospace font and the commit whose files the upper column shows. */
type Draw = { t: Colors; now: number; mono: string; open: string | undefined };

/** One row of the sections column, drawn from its data alone: a click and a right-click are the list's, not the row's. */
function sectionRow(row: SectionRow, { t, now, mono, open }: Draw) {
  switch (row.kind) {
    case "header":
      return headerRow(row, t);
    case "branch":
      return branchRow(row, t);
    case "commit":
      return commitRow(row, t, now, { mono, open: open === row.commit.sha });
    case "notShown":
      return notShownRow(row, t);
    case "stash":
      return stashRow(row, t);
    case "worktree":
      return worktreeRow(row, t);
    case "graph":
      return graphRow(row, t, now);
    case "more":
      return row.list === "commits" ? commitsMoreRow(t) : graphMoreRow(t);
  }
}

/**
 * Draws the sections column: a virtual list that draws only the rows on screen, below the input rows while one is open; its one
 * click and one right-click handler send the row's key.
 *
 * @param {ChangesModel} model - What the program holds.
 * @param {Ctx} ctx - How to send a message, and the handles that draw the input rows' fields.
 * @returns {Element} The column's element.
 */
export function sections(model: ChangesModel, ctx: Ctx): Element {
  const { dispatch } = ctx;
  const t = model.colors;
  const rows = sectionRowsOf(model);
  const now = Math.floor(Date.now() / 1000);
  const open = model.commitMode?.sha;
  const inputs = inputRows(model, ctx);
  return v_flex()
    .size_full()
    .min_h(0)
    .when(inputs !== undefined, (el) => el.child(inputs!))
    .child(
      v_flex()
        .relative()
        .flex_1()
        .min_h(0)
        .child(
          list(
            "changes-sections",
            rows.length,
            (i) => rows[i]!.key,
            (i, cx) => sectionRow(rows[i]!, { t, now, mono: cx.theme().typography.mono, open }),
          )
            .on_item_click((key) => dispatch({ type: "sectionClicked", key }))
            .on_item_secondary_click((key) => dispatch({ type: "sectionMenuAsked", key }))
            .size_full()
            .p(6),
        )
        .child(Scrollbar.vertical("changes-sections").absolute().inset_0()),
    );
}
