// The context menu drawn: a column of items, each with an icon, a label, and a shortcut or a check, with a rule where the
// group of items changes. It builds elements from the model and sends a message for each key and click.
import { div, svg, type FocusHandle } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { TYPE_SCALE } from "@herdr-ade/look";
import type { ViewCtx } from "@herdr-ade/view-program";
import { PROJECTS_MENU } from "#kernel/focus.ts";
import { DEFAULT_ICON } from "#kernel/store.ts";
import { iconPath, workspaceColor, type Theme } from "#ui/switcher/workspace-look.ts";
import { menuIcon, ruledAbove, shortcutOf, type MenuItem, type Shortcut } from "./items.ts";
import { itemsOf, type MenuModel, type MenuMsg } from "./model.ts";

/** What the loop keeps for the menu's view: the focus handle that gives the menu the keyboard. */
export type MenuHandles = { readonly focus: FocusHandle };

/** The menus as long as what the person has, which scroll when they outgrow their popup. */
const SCROLLED: ReadonlySet<string> = new Set(["workspace-move", "group-move", PROJECTS_MENU]);

type Send = ViewCtx<MenuMsg, MenuHandles>["dispatch"];

/** The icon at the start of an item: a workspace's own, in its color, for the move list; the command's, muted, for any other. */
const iconOf = (t: Theme, item: MenuItem) => {
  const [, command, args, , workspace] = item;
  if (command !== "workspaces.assign") return svg(menuIcon(command, args)).size(14).flex_none().text_color(t.muted);
  return svg(iconPath(workspace?.icon ?? DEFAULT_ICON))
    .size(14)
    .flex_none()
    .text_color(workspace === undefined ? t.muted : workspaceColor(t, workspace.color));
};

/** One item: a rule above it where the group of items changes, then the icon, the label and the shortcut or the check. */
function entry(t: Theme, shortcuts: readonly Shortcut[], list: readonly MenuItem[], at: number, i: number, send: Send) {
  const item = list[i] as MenuItem;
  const [label, command, args, checked] = item;
  return v_flex()
    .when(ruledAbove(list, i), (el) => el.child(div().mx(7).my(4).h(1).bg(t.border)))
    .child(
      h_flex()
        .id(`mi-${i}`)
        .h(31)
        .px(8)
        .gap(9)
        .rounded(7)
        .items_center()
        .justify_between()
        .text_color(t.foreground)
        .when(i === at, (el) => el.bg(t.selected))
        .hover((s) => s.bg(t.hover))
        .on_click(() => send({ type: "itemChosen", index: i }))
        .child(iconOf(t, item))
        .child(div().flex_1().child(label))
        .child(
          checked === true
            ? svg("mods/workspaces/check.svg").size(13).flex_none().text_color(t.muted)
            : div()
                .text_size(11)
                .text_color(t.dim)
                .child(shortcutOf(shortcuts, command, args)),
        ),
    );
}

/**
 * Draws the menu from the model.
 *
 * @param {MenuModel} model - The menu's model.
 * @param {ViewCtx<MenuMsg, MenuHandles>} ctx - Sends the message of each key and click, and holds the focus handle.
 * @returns {ReturnType<typeof v_flex>} The menu's element.
 */
export function view(model: MenuModel, ctx: ViewCtx<MenuMsg, MenuHandles>) {
  const t = model.theme;
  const list = itemsOf(model);
  return v_flex()
    .id("menu")
    .track_focus(ctx.handles.focus)
    .w_full()
    .min_h(0)
    .when(SCROLLED.has(model.tab ?? ""), (el) => el.overflow_y_scroll())
    .p(5)
    .bg(t.popover)
    .text_size(TYPE_SCALE.menu)
    .on_key_down((e) => ctx.dispatch({ type: "keyPressed", key: e.key }))
    .children(list.map((_item, i) => entry(t, model.shortcuts, list, model.at, i, ctx.dispatch)));
}
