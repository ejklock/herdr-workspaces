// The header while one project is in focus: the project, whose name opens the list of the others, the button that gives it a window
// of its own, and the exit, over the sidebar's views by name.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { TYPE_SCALE, badgeFill, type Color } from "@herdr-ade/look";
import { monogram } from "#kernel/card.ts";
import type { SidebarView } from "#kernel/window.ts";
import type { Theme } from "#ui/switcher/workspace-look.ts";
import { viewsOf, type FocusedProject } from "../focus.ts";
import type { ChromeModel, ChromeMsg } from "../model.ts";
import { isRail } from "../rail.ts";
import { button } from "./button.ts";

type Send = (msg: ChromeMsg) => void;

const WINDOW_TIP = "Open in new window";
const EXIT_TIP = "Show every space";
const PROJECTS_TIP = "Change project";

const icon = (name: string, size: number) => svg(`mods/workspaces/${name}.svg`).size(size).flex_none();

/** The project's badge, as the Spaces list draws it. */
const badge = (t: Theme, project: FocusedProject) =>
  h_flex()
    .size(18)
    .flex_none()
    .rounded(5)
    // The app names the theme's colors, so none is missing; the fill is a stored #rrggbb or one of them.
    .bg(badgeFill(project.color, t as Record<string, string>) as Color)
    .items_center()
    .justify_center()
    .text_size(TYPE_SCALE.badgeOnSpace)
    .font_bold()
    .text_color("#ffffff")
    .child(monogram(project.name));

/** A view of the sidebar by its icon and name; the shown one on the selected background. */
const viewPill = (t: Theme, view: SidebarView, shown: boolean, send: Send) =>
  h_flex()
    .id(`view-${view.id}`)
    .h(26)
    .px(8)
    .gap(6)
    .flex_none()
    .items_center()
    .rounded(6)
    .text_size(TYPE_SCALE.row)
    .text_color(t.muted)
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .cursor_pointer()
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click(() => send({ type: "viewSelected", child: view.id }))
    .child(icon(view.icon, 14))
    .child(view.label)
    .when(shown, (el) => el.bg(t.selected).text_color(t.foreground));

/** The rail's column: the project's badge, the exit, and the shown view's icon, which moves on to the next view. */
function railRows(t: Theme, model: ChromeModel, project: FocusedProject, send: Send) {
  const shown = viewsOf(model.rail, true).filter((view) => view.id === model.rail.shown);
  return v_flex()
    .gap(2)
    .items_center()
    .justify_center()
    .child(
      button(
        t,
        "focus-project",
        badge(t, project),
        () => send({ type: "projectsOpened", id: project.id }),
        project.name,
      ),
    )
    .child(button(t, "focus-leave", icon("focus", 15), () => send({ type: "focusLeft" }), EXIT_TIP))
    .children(
      shown.map((view) =>
        button(t, `view-${view.id}`, icon(view.icon, 15), () => send({ type: "nextViewSelected" }), view.label),
      ),
    );
}

/** The wide sidebar's two rows. */
function wideRows(t: Theme, model: ChromeModel, project: FocusedProject, send: Send) {
  const name = h_flex()
    .id("focus-project")
    .h(28)
    .px(6)
    .gap(8)
    .min_w(0)
    .items_center()
    .rounded(6)
    .text_color(t.foreground)
    .hover((s) => s.bg(t.hover))
    .cursor_pointer()
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click(() => send({ type: "projectsOpened", id: project.id }))
    .tooltip(PROJECTS_TIP)
    .child(badge(t, project))
    .child(div().min_w(0).truncate().text_size(TYPE_SCALE.base).child(project.name))
    .child(icon("chevron-down", 14).text_color(t.muted));
  const window = button(
    t,
    "focus-window",
    icon("window", 14),
    () => send({ type: "windowAsked", space: project.id }),
    WINDOW_TIP,
  );
  const exit = h_flex()
    .id("focus-leave")
    .h(24)
    .px(7)
    .gap(5)
    .flex_none()
    .items_center()
    .rounded(6)
    .bg(t.selected)
    .text_color(t.accent)
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .cursor_pointer()
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click(() => send({ type: "focusLeft" }))
    .tooltip(EXIT_TIP)
    .child(icon("focus", 14))
    .child(icon("x", 12));
  return v_flex()
    .justify_center()
    .gap(6)
    .px(8)
    .child(
      h_flex()
        .h(30)
        .gap(8)
        .items_center()
        .justify_between()
        .child(name)
        .child(h_flex().gap(2).flex_none().items_center().child(window).child(exit)),
    )
    .child(
      h_flex()
        .gap(2)
        .items_center()
        .children(viewsOf(model.rail, true).map((view) => viewPill(t, view, view.id === model.rail.shown, send))),
    );
}

/**
 * Draws the header of the project in focus.
 *
 * @param {ChromeModel} model - The chrome's model.
 * @param {FocusedProject} project - The project in focus.
 * @param {Send} send - Sends the message of each click.
 * @returns {ReturnType<typeof v_flex>} The header's element.
 */
export function focusHeader(model: ChromeModel, project: FocusedProject, send: Send) {
  const t = model.theme;
  const rows = isRail(model.sidebarPx) ? railRows(t, model, project, send) : wideRows(t, model, project, send);
  return rows.size_full().bg(t.chrome).border_b(1).border_color(t.border);
}
