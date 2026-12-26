// The sidebar's footer: Settings, with a dot when an update is ready, and Add machine, which gives its place to the agents of
// other spaces that need the person while a project is in focus.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { TYPE_SCALE, type Color } from "@herdr-ade/look";
import type { NeedsElsewhere } from "#kernel/focus.ts";
import type { ChromeModel, ChromeMsg } from "../model.ts";
import { isRail } from "../rail.ts";

type Send = (msg: ChromeMsg) => void;

/** One row of the footer: an icon, and its label on the wide sidebar. */
function row(model: ChromeModel, id: string, icon: string, label: string, color: Color, action: () => void) {
  const t = model.theme;
  return h_flex()
    .id(id)
    .h(28)
    .px(8)
    .gap(9)
    .items_center()
    .rounded(8)
    .text_color(color)
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .cursor_pointer()
    .on_click(action)
    .child(svg(`mods/workspaces/${icon}.svg`).size(14).flex_none())
    .when(!isRail(model.sidebarPx), (el) => el.child(label));
}

const settingsRow = (model: ChromeModel, send: Send) =>
  row(model, "settings", "settings", "Settings", model.theme.muted, () => send({ type: "settingsOpened" })).when(
    model.updateReady,
    (el) => el.child(div().size(6).rounded_full().bg(model.theme.accent)),
  );

/** The agents of other spaces that need the person; a click goes to the first. */
function needsRow(model: ChromeModel, needs: NeedsElsewhere, send: Send) {
  const t = model.theme;
  const { count, place } = needs;
  const said = count === 1 ? "1 agent needs you" : `${count} agents need you`;
  return row(model, "focus-needs", "circle-alert", said, t.blocked, () => send({ type: "needsOpened", needs }))
    .tooltip(`${said} in ${place}`)
    .when(!isRail(model.sidebarPx), (el) =>
      el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(`in ${place}`)),
    );
}

/** The footer's two rows. */
const rows = (model: ChromeModel, send: Send) => [
  settingsRow(model, send),
  model.focus?.project === undefined || model.needs === undefined
    ? row(model, "machine", "plus", "Add machine", model.theme.dim, () => send({ type: "machineAddOpened" }))
    : needsRow(model, model.needs, send),
];

/**
 * Draws the footer from the model.
 *
 * @param {ChromeModel} model - The chrome's model.
 * @param {Send} send - Sends the message of each click.
 * @returns {ReturnType<typeof v_flex>} The footer's element.
 */
export function footer(model: ChromeModel, send: Send) {
  const t = model.theme;
  return v_flex()
    .size_full()
    .bg(t.chrome)
    .border_t(1)
    .border_color(t.border)
    .px(8)
    .pt(6)
    .pb(8)
    .text_size(TYPE_SCALE.base)
    .children(rows(model, send));
}
