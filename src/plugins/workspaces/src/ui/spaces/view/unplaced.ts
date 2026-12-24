// The rows under the spaces: the live terminals no space holds, and the row that asks the active workspace to choose a core.

import { div, svg, type Element } from "gpui-kit";
import { h_flex } from "gpui-base";
import { machineOf } from "#kernel/rows.ts";
import { addTarget } from "#kernel/add-target.ts";
import { showsCoreRow } from "#kernel/store.ts";
import { unplacedOf } from "#ui/spaces/listing.ts";
import type { Model, TerminalFacts, Theme } from "#ui/spaces/model.ts";
import { paint, when, type Send } from "#ui/spaces/view/draw.ts";

/** The last folder of a path, a trailing slash ignored. */
const base = (path: string): string => path.replace(/\/+$/, "").split("/").pop() ?? "";

/** A small icon button of an "Unplaced" row, its tooltip saying what it does; a press starts no drag of the row beneath. */
function iconButton(id: string, icon: string, tooltip: string, t: Theme, action: () => void): Element {
  return div()
    .id(id)
    .size(22)
    .flex_none()
    .flex()
    .items_center()
    .justify_center()
    .rounded(5)
    .text_color(paint(t, "dim"))
    .hover((s) => s.bg(paint(t, "hover")).text_color(paint(t, "foreground")))
    .tooltip(tooltip)
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
    .on_click(action)
    .child(svg(`mods/workspaces/${icon}.svg`).size(13));
}

function unplacedRow(model: Model, term: TerminalFacts, send: Send): Element {
  const t = model.theme;
  const machine = machineOf(term.address);
  const target = addTarget(term, model.spaces, model);
  const row = h_flex()
    .id(`unplaced-${term.address}`)
    .h(28)
    .flex_none()
    .px(8)
    .gap(9)
    .items_center()
    .rounded(6)
    .text_size(12.5)
    .hover((s) => s.bg(paint(t, "hover")))
    .child(svg("mods/workspace-chrome/terminal.svg").size(13).flex_none().text_color(paint(t, "dim")))
    .child(
      div()
        .flex_shrink(0)
        .max_w(130)
        .truncate()
        .text_color(paint(t, "foreground"))
        .child(term.name || term.program?.name || term.address),
    )
    .child(
      div()
        .flex_1()
        .truncate()
        .text_color(paint(t, "dim"))
        .child(base(term.cwd ?? "")),
    );
  const placed = when(row, machine !== null, (el) =>
    el.child(
      div()
        .flex_none()
        .text_color(paint(t, "dim"))
        .child(machine ?? ""),
    ),
  );
  const added =
    target === undefined
      ? placed
      : placed.child(
          iconButton(`unplaced-add-${term.address}`, "plus", `Add to ${target.name}`, t, () =>
            send({ type: "unplacedAddRequested", address: term.address }),
          ),
        );
  return added.child(
    iconButton(`unplaced-close-${term.address}`, "x", "Close terminal", t, () =>
      send({ type: "unplacedCloseRequested", address: term.address }),
    ),
  );
}

/**
 * The live terminals no space holds, under a header with their count; each row adds it to its space (see `addTarget`) or closes it. Not
 * drawn in the narrow rail.
 *
 * @param {Model} model - The model.
 * @param {Send} send - Tells the list what the person did.
 * @returns {Element[]} The header and the rows; none when no terminal is unplaced or in the narrow rail.
 */
export function unplacedRows(model: Model, send: Send): Element[] {
  const list = model.narrow ? [] : unplacedOf(model);
  if (list.length === 0) return [];
  const t = model.theme;
  return [
    h_flex()
      .id("unplaced-header")
      .h(26)
      .flex_none()
      .px(8)
      .gap(7)
      .items_center()
      .text_size(11)
      .text_color(paint(t, "dim"))
      .child(div().flex_1().truncate().child("Unplaced"))
      .child(div().flex_none().child(String(list.length))),
    ...list.map((term) => unplacedRow(model, term, send)),
  ];
}

/**
 * One row ahead of the spaces while the active workspace has no core: it opens that workspace in the edit dialog.
 *
 * @param {Model} model - The model.
 * @param {Send} send - Tells the list what the person did.
 * @returns {Element[]} The row; none in the narrow rail or when the active workspace has a core.
 */
export function coreRow(model: Model, send: Send): Element[] {
  if (model.narrow || !showsCoreRow(model.store, model.active)) return [];
  const t = model.theme;
  return [
    h_flex()
      .id("workspace-choose-core")
      .h(28)
      .flex_none()
      .px(8)
      .items_center()
      .rounded(6)
      .text_size(12)
      .text_color(paint(t, "dim"))
      .cursor_pointer()
      .hover((s) => s.bg(paint(t, "hover")).text_color(paint(t, "foreground")))
      .on_click(() => send({ type: "coreRowClicked" }))
      .child("Choose this workspace's core in Edit"),
  ];
}
