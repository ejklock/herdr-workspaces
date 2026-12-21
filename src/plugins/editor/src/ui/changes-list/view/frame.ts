// The frame of the Changes list drawn from its model: the header with the count of changed files and their added and deleted lines, the
// branch line with the current branch, what is in progress, the commits ahead and behind and the fetch, pull and push buttons.
// Builds elements only.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import type { ViewCtx } from "@herdr-ade/view-program";
import { rowCounts } from "#list/branches.ts";
import { progressChip, type Progress } from "#list/progress.ts";
import { countsChip, figure, icon } from "#list/sections/kit.ts";
import { distinctFiles, totals } from "#list/target.ts";
import type { Colors } from "#list/view-kit.ts";
import type { ChangesModel, ChangesMsg } from "../model.ts";
import { everyChange } from "../rows.ts";
import { idle } from "../steps.ts";
import { SYNC_BUTTONS } from "../sync.ts";
import type { ChangesHandles } from "./handles.ts";

type Ctx = ViewCtx<ChangesMsg, ChangesHandles>;

/** The header: the title, how many distinct files changed and the added and deleted lines of every listed file. */
export function header(model: ChangesModel) {
  const t = model.colors;
  const files = everyChange(model);
  const { add, del } = totals(files);
  return h_flex()
    .h(42)
    .flex_none()
    .px(14)
    .gap(8)
    .items_center()
    .border_b(1)
    .border_color(t["border"]!)
    .child(div().font_semibold().child("Changes"))
    .child(
      div()
        .px(5)
        .py(1)
        .rounded(4)
        .border_1()
        .border_color(t["border"]!)
        .text_size(10)
        .text_color(t["muted"]!)
        .child(`${distinctFiles([files])} files`),
    )
    .child(div().flex_1())
    .child(figure(`+${add}`, t["ansi2"]!))
    .child(figure(`−${del}`, t["ansi1"]!));
}

/** The chip that says a merge, cherry-pick or revert is unfinished. */
function progressBadge(kind: Progress, t: Colors) {
  const { label, tooltip } = progressChip(kind);
  return div()
    .id("branch-progress")
    .flex_none()
    .px(6)
    .h(18)
    .flex()
    .items_center()
    .rounded(9)
    .bg(t["raised"]!)
    .text_size(11)
    .text_color(t["ansi1"]!)
    .tooltip(tooltip)
    .child(label);
}

/** One of the fetch, pull and push buttons: disabled unless the list is idle, marked while its own command runs. */
function syncButton(
  { kind, icon: name, label, busy }: (typeof SYNC_BUTTONS)[number],
  model: ChangesModel,
  { dispatch }: Ctx,
) {
  const t = model.colors;
  const running = model.working?.type === "sync" && model.working.kind === kind,
    enabled = idle(model);
  return div()
    .id(`sync-${kind}`)
    .w(26)
    .h(26)
    .flex_none()
    .flex()
    .items_center()
    .justify_center()
    .rounded(6)
    .bg(running ? t["raised"]! : t["background"]!)
    .accessibility_label(label)
    .tooltip(running ? busy : label)
    .disabled(!enabled)
    .when(enabled, (el) => el.cursor_pointer().hover((s) => s.opacity(0.7)))
    .on_click(() => dispatch({ type: "syncClicked", kind }))
    .child(icon(name, 16, running ? t["accent"]! : enabled ? t["foreground"]! : t["dim"]!));
}

/** The branch line: none until a repository is read. */
export function branchLine(model: ChangesModel, ctx: Ctx) {
  const t = model.colors;
  const { head, branches, progress } = model.repository;
  const current = branches.find((b) => b.current);
  if (head === undefined) return [];
  const counts = current === undefined ? undefined : rowCounts(current);
  return [
    h_flex()
      .id("branch-line")
      .h(28)
      .flex_none()
      .px(14)
      .gap(8)
      .items_center()
      .border_b(1)
      .border_color(t["border"]!)
      .child(div().font_semibold().truncate().min_w(0).child(head))
      .when(progress !== undefined, (el) => el.child(progressBadge(progress!, t)))
      .when(counts !== undefined, (el) => el.child(countsChip(counts!, t["muted"]!)))
      .child(div().flex_1())
      .children(current === undefined ? [] : SYNC_BUTTONS.map((b) => syncButton(b, model, ctx))),
  ];
}
