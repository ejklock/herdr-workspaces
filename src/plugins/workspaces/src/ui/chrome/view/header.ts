// The workspace header: the chip that opens the workspace popup, and the icons of the sidebar's views.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { TYPE_SCALE } from "@herdr-ade/look";
import { DEFAULT_ICON, activeWorkspace } from "#kernel/store.ts";
import { iconPath, workspaceColor, type Theme } from "#ui/switcher/workspace-look.ts";
import type { ChromeModel, ChromeMsg } from "../model.ts";
import { isRail } from "../rail.ts";
import { button } from "./button.ts";
import { focusHeader } from "./focus-header.ts";

type Send = (msg: ChromeMsg) => void;

/** The icon of a view of the rail. */
const icon = (view: { icon: string }) => svg(`mods/workspaces/${view.icon}.svg`).size(15);

/** The wide sidebar draws every view icon; the narrow rail draws only the shown view's, which moves on to the next view. */
function viewButtons(t: Theme, model: ChromeModel, collapsed: boolean, send: Send) {
  const { views, shown } = model.rail;
  return collapsed
    ? views
        .filter((view) => view.id === shown)
        .map((view) => button(t, `view-${view.id}`, icon(view), () => send({ type: "nextViewSelected" }), view.label))
    : views.map((view) =>
        button(t, `view-${view.id}`, icon(view), () => send({ type: "viewSelected", child: view.id }), view.label).when(
          view.id === shown,
          (el) => el.bg(t.selected).text_color(t.foreground),
        ),
      );
}

/**
 * Draws the header from the model.
 *
 * @param {ChromeModel} model - The chrome's model.
 * @param {Send} send - Sends the message of each click.
 * @returns {ReturnType<typeof h_flex>} The header's element.
 */
export function header(model: ChromeModel, send: Send) {
  const project = model.focus?.project;
  return project === undefined ? workspaceHeader(model, send) : focusHeader(model, project, send);
}

/** The header of a window that shows every space of its workspace. */
function workspaceHeader(model: ChromeModel, send: Send) {
  const t = model.theme;
  const collapsed = isRail(model.sidebarPx);
  const active = activeWorkspace(model.store, model.activeId);
  const icon = svg(iconPath(active?.icon ?? DEFAULT_ICON))
    .size(14)
    .flex_none()
    .text_color(active ? workspaceColor(t, active.color) : t.muted);
  const frame = collapsed
    ? v_flex().gap(4).items_center().justify_center()
    : h_flex().px(8).items_center().justify_between();
  const openSwitcher = () => send({ type: "switcherOpened" });
  const workspace = collapsed
    ? button(t, "workspace-switcher", icon, openSwitcher, "Switch workspace")
    : h_flex()
        .id("workspace-switcher")
        .h(28)
        .px(8)
        .gap(7)
        .min_w(0)
        .items_center()
        .rounded(6)
        .text_size(TYPE_SCALE.base)
        .text_color(t.muted)
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .cursor_pointer()
        .on_click(openSwitcher)
        .tooltip("Switch workspace")
        .child(icon)
        .child(
          div()
            .truncate()
            .child(active?.name ?? "Default"),
        )
        .child(svg("mods/workspaces/chevron-down.svg").size(14).flex_none());
  return frame
    .size_full()
    .bg(t.chrome)
    .border_b(1)
    .border_color(t.border)
    .child(workspace)
    .child(
      h_flex()
        .gap(4)
        .flex_none()
        .items_center()
        .children(viewButtons(t, model, collapsed, send)),
    );
}
