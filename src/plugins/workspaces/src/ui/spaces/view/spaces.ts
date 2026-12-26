// Workspace spaces as two-line cards under a title bar. The spaces in no group come first and then each group of the workspace
// under a header that folds; a worktree goes under its checkout, and spaces of a machine no workspace owns under a header of
// that machine. The narrow rail keeps numbered rows. Agent state lives in the agents list, not here.

import { div, svg, type Element } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { Drawn } from "@herdr-ade/view-program";
import { machineFoldKey, sidebarMachines, sidebarSections, spaceListState, type Section } from "#kernel/rows.ts";
import { activeWorkspace, visibleSpaces } from "#kernel/store.ts";
import { isLoading, listedRows, type ListedRow } from "#ui/spaces/listing.ts";
import type { Model } from "#ui/spaces/model.ts";
import { compactRow, spaceCard } from "#ui/spaces/view/card.ts";
import { paint, when, type Send } from "#ui/spaces/view/draw.ts";
import { groupHeader, machineHeader } from "#ui/spaces/view/headers.ts";
import { coreRow, unplacedRows } from "#ui/spaces/view/unplaced.ts";

/** A section's rows; a header only for another machine (one no workspace owns) that holds one of them, so a machine appears under each group that holds its spaces. */
function machineRows(
  model: Model,
  rows: readonly ListedRow[],
  draw: (row: ListedRow) => Element,
  scope: string | undefined,
  send: Send,
): Element[] {
  const headed = sidebarMachines(
    model.store,
    rows.map((r) => r.w),
  );
  const drawn = rows.filter((r) => !headed.includes(r.w.machine ?? "")).map(draw);
  for (const machine of headed) {
    drawn.push(machineHeader(model, machine, model.narrow, scope, send));
    if (!model.folded.has(machineFoldKey(scope, machine)))
      drawn.push(...rows.filter((r) => r.w.machine === machine).map(draw));
  }
  return drawn;
}

/** One section: its group's header (not in the narrow rail, which has no room for it), then its rows unless the group is folded, in the narrow rail too. */
function section(model: Model, { group, rows }: Section<ListedRow>, send: Send): Element[] {
  const draw = (row: ListedRow): Element =>
    model.narrow ? compactRow(model, row, send) : spaceCard(model, row, group?.id, send);
  const folded = group !== undefined && model.foldedGroups.has(group.id);
  if (!group) return machineRows(model, rows, draw, undefined, send);
  const body = folded ? [] : machineRows(model, rows, draw, group.id, send);
  return model.narrow ? body : [groupHeader(group, rows.length, folded, model.theme, send), ...body];
}

/** The rows in sections, or the line that says the list is loading or empty. */
function grouped(model: Model, send: Send): Element[] {
  const t = model.theme;
  const rows = listedRows(model);
  const active = activeWorkspace(model.store, model.active);
  const state = spaceListState(rows.length === 0 && isLoading(model, active?.machine ?? null), rows.length);
  if (state === "loading")
    return [
      div()
        .id("machine-loading-local")
        .h(28)
        .flex_none()
        .px(8)
        .text_size(12)
        .text_color(paint(t, "dim"))
        .child(model.narrow ? "…" : "Loading…"),
    ];
  if (state === "empty" && active)
    return [
      h_flex()
        .id("workspace-empty")
        .h(28)
        .flex_none()
        .px(8)
        .items_center()
        .text_size(12)
        .text_color(paint(t, "dim"))
        .child(model.narrow ? "…" : `No spaces in ${active.name}`),
    ];
  return sidebarSections(model.store, model.active, rows).flatMap((s) => section(model, s, send));
}

/** A button of the title bar, lit under the pointer. */
const titleButton = (model: Model, id: string, click: () => void): Element =>
  div()
    .id(id)
    .p(4)
    .rounded(5)
    .hover((s) => s.bg(paint(model.theme, "hover")).text_color(paint(model.theme, "foreground")))
    .on_click(click);

/** The title bar's buttons: the focus on the shown space, when the list holds it and has room for the button, and the +. */
function titleButtons(model: Model, send: Send): Element {
  const add = titleButton(model, "space-new", () => send({ type: "newSpaceMenuAsked" })).child("+");
  const shown = model.narrow
    ? undefined
    : visibleSpaces(model.store, model.active, model.spaces).find((space) => space.active);
  if (shown === undefined) return add;
  const focus = titleButton(model, "shown-space-focus", () => send({ type: "focusAsked", id: shown.id }))
    .tooltip("Focus on this space")
    .child(svg("mods/workspaces/focus.svg").size(14));
  return h_flex().gap(2).items_center().child(focus).child(add);
}

/**
 * The spaces list: the title bar with its buttons, and under it the core row, the sections and the unplaced terminals.
 *
 * @param {Model} model - The model.
 * @param {Send} send - Tells the list what the person did.
 * @returns {Drawn} The list.
 */
export function spacesView(model: Model, send: Send): Drawn {
  const t = model.theme;
  const title = h_flex()
    .h(31)
    .pl(16)
    .pr(10)
    .items_center()
    .justify_between()
    .text_size(11.5)
    .text_color(paint(t, "dim"));
  const bar = when(title, !model.narrow, (el) => el.child("Spaces")).child(titleButtons(model, send));
  return v_flex()
    .size_full()
    .min_h(0)
    .bg(paint(t, "chrome"))
    .text_size(13)
    .child(bar)
    .child(
      v_flex()
        .flex_1()
        .min_h(0)
        .px(8)
        .pb(14)
        .overflow_y_scrollbar()
        .mode("always")
        .on_mouse_up("left", () => send({ type: "listReleased" }))
        .children([...coreRow(model, send), ...grouped(model, send), ...unplacedRows(model, send)]),
    );
}
