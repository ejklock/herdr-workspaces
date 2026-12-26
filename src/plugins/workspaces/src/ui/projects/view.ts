// The list of projects drawn: a field that filters, over the rows. A row is the project's badge, its name and branch, and how
// many of its agents wait for the person, are done and work, each in its state's color; the shown project has a check.
import { div, svg, type Element } from "gpui-kit";
import type { ScrollHandle } from "gpui-base";
import { h_flex, v_flex } from "gpui-base";
import { TYPE_SCALE, badgeFill, type Color } from "@herdr-ade/look";
import type { ViewCtx } from "@herdr-ade/view-program";
import { monogram } from "#kernel/card.ts";
import { COUNTED, type Project } from "#kernel/projects.ts";
import type { FieldHandles } from "#ui/field/index.ts";
import type { Theme } from "#ui/switcher/workspace-look.ts";
import { rowsOf, type ProjectsModel, type ProjectsMsg } from "./model.ts";

/** What the loop keeps for the list's view: its field and frame, and the scroll of its rows. */
export type ProjectsHandles = FieldHandles & { readonly scroll: ScrollHandle };

type Send = ViewCtx<ProjectsMsg, ProjectsHandles>["dispatch"];

/** The project's badge, as the sidebar draws it. */
const badge = (t: Theme, project: Project): Element =>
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

/** How many of the project's agents are in each state that is worth telling, as a dot and a number in the state's color. */
const marks = (t: Theme, project: Project): Element[] =>
  COUNTED.filter((state) => project.agents[state] > 0).map((state) =>
    h_flex()
      .id(`project-${state}-${project.id}`)
      .flex_none()
      .gap(3)
      .items_center()
      .text_size(TYPE_SCALE.small)
      .text_color(t[state] ?? t.muted)
      .child(
        div()
          .size(6)
          .rounded(3)
          .bg(t[state] ?? t.muted),
      )
      .child(String(project.agents[state])),
  );

/** One project: a click shows it. */
const row = (t: Theme, project: Project, picked: boolean, send: Send): Element =>
  h_flex()
    .id(`project-${project.id}`)
    .h(32)
    .flex_none()
    .px(8)
    .gap(9)
    .items_center()
    .rounded(7)
    .cursor_pointer()
    .text_color(t.foreground)
    .when(picked, (el) => el.bg(t.selected))
    .hover((s) => s.bg(t.hover))
    .on_click(() => send({ type: "projectChosen", id: project.id }))
    .child(badge(t, project))
    .child(
      h_flex()
        .flex_1()
        .min_w(0)
        .gap(7)
        .items_center()
        .child(div().flex_shrink_1().min_w(0).truncate().child(project.name))
        .when(project.branch !== undefined, (el) =>
          el.child(
            div()
              .flex_shrink_1()
              .min_w(0)
              .truncate()
              .text_size(TYPE_SCALE.small)
              .text_color(t.dim)
              .child(project.branch ?? ""),
          ),
        ),
    )
    .children(marks(t, project))
    .when(project.shown, (el) => el.child(svg("mods/workspaces/check.svg").size(13).flex_none().text_color(t.muted)));

/**
 * Draws the list from the model.
 *
 * @param {ProjectsModel} model - The list's model.
 * @param {ViewCtx<ProjectsMsg, ProjectsHandles>} ctx - Sends the message of each key and click, and holds the handles.
 * @returns {ReturnType<typeof v_flex>} The popup's element.
 */
export function view(model: ProjectsModel, ctx: ViewCtx<ProjectsMsg, ProjectsHandles>) {
  const t = model.theme;
  const { list, at } = rowsOf(model);
  return v_flex()
    .id("projects")
    .track_focus(ctx.handles.frame)
    .on_key_down((e, cx) => {
      if (e.key === "escape") {
        ctx.dispatch({ type: "left" });
        cx.stop_propagation();
      } else if (e.key === "down" || e.key === "up") ctx.dispatch({ type: "arrowPressed", direction: e.key });
    })
    .size_full()
    .min_h(0)
    .bg(t.popover)
    .text_size(TYPE_SCALE.menu)
    .text_color(t.foreground)
    .child(
      h_flex()
        .h(38)
        .flex_none()
        .px(12)
        .gap(8)
        .items_center()
        .border_b(1)
        .border_color(t.border)
        .child(svg("mods/workspaces/search.svg").size(14).flex_none().text_color(t.muted))
        .child(ctx.handles.field.element().flex_1().min_w(0).text_color(t.foreground)),
    )
    .child(
      v_flex()
        .id("projects-list")
        .flex_1()
        .min_h(0)
        .p(5)
        .overflow_y_scroll()
        .track_scroll(ctx.handles.scroll)
        .children(list.map((project, i) => row(t, project, i === at, ctx.dispatch)))
        .when(list.length === 0, (el) =>
          el.child(div().id("projects-none").px(8).py(7).text_color(t.dim).child("No project found")),
        ),
    );
}
