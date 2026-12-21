// The sidebar's footer: Settings, with a dot when an update is ready, and Add machine.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { TYPE_SCALE } from "@herdr-ade/look";
import type { Theme } from "#ui/switcher/workspace-look.ts";
import type { ChromeModel, ChromeMsg } from "../model.ts";
import { isRail } from "../rail.ts";

/**
 * Draws the footer from the model.
 *
 * @param {ChromeModel} model - The chrome's model.
 * @param {(msg: ChromeMsg) => void} send - Sends the message of each click.
 * @returns {ReturnType<typeof v_flex>} The footer's element.
 */
export function footer(model: ChromeModel, send: (msg: ChromeMsg) => void) {
  const t: Theme = model.theme;
  const collapsed = isRail(model.sidebarPx);
  const row = (id: string, icon: string, label: string, dim: boolean, action: () => void) =>
    h_flex()
      .id(id)
      .h(28)
      .px(8)
      .gap(9)
      .items_center()
      .rounded(8)
      .text_color(dim ? t.dim : t.muted)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .cursor_pointer()
      .on_click(action)
      .child(svg(`mods/workspaces/${icon}.svg`).size(14))
      .when(!collapsed, (el) => el.child(label));
  return v_flex()
    .size_full()
    .bg(t.chrome)
    .border_t(1)
    .border_color(t.border)
    .px(8)
    .pt(6)
    .pb(8)
    .text_size(TYPE_SCALE.base)
    .child(
      row("settings", "settings", "Settings", false, () => send({ type: "settingsOpened" })).when(
        model.updateReady,
        (el) => el.child(div().size(6).rounded_full().bg(t.accent)),
      ),
    )
    .child(row("machine", "plus", "Add machine", true, () => send({ type: "machineAddOpened" })));
}
