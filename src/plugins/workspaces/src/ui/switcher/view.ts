// The workspace popup drawn: Default, every workspace (a check on the active one, an edit control), "New workspace…" and
// "Open in new window". It builds elements from the model and sends a message for each click.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { TYPE_SCALE } from "@herdr-ade/look";
import type { ViewCtx } from "@herdr-ade/view-program";
import { DEFAULT_ICON, activeWorkspace, type Workspace } from "#kernel/store.ts";
import type { SwitcherModel, SwitcherMsg } from "./model.ts";
import { ROW_HEIGHT, iconPath, workspaceColor, type Theme } from "./workspace-look.ts";

type Send = ViewCtx<SwitcherMsg, unknown>["dispatch"];

/** A row that does something: an icon, a label and a click. */
const actionRow = (t: Theme, id: string, icon: string, label: string, pick: () => void) =>
  h_flex()
    .id(id)
    .h(ROW_HEIGHT)
    .px(8)
    .gap(9)
    .items_center()
    .rounded(7)
    .text_color(t.foreground)
    .hover((s) => s.bg(t.hover))
    .cursor_pointer()
    .on_click(pick)
    .child(svg(`mods/workspaces/${icon}.svg`).size(14).flex_none().text_color(t.muted))
    .child(div().flex_1().child(label));

/** The control at the end of a workspace's row that opens its dialog. */
const editControl = (t: Theme, workspace: Workspace, send: Send) =>
  div()
    .id(`ws-edit-${workspace.id}`)
    .size(22)
    .flex_none()
    .flex()
    .items_center()
    .justify_center()
    .rounded(5)
    .text_color(t.dim)
    .hover((s) => s.bg(t.selected).text_color(t.foreground))
    .on_click((_e, cx) => {
      cx.stop_propagation();
      send({ type: "editRequested", workspace });
    })
    .child(svg("mods/workspaces/square-pen.svg").size(13));

/** One choice: an icon in its color, a name, a check when it is the active one, and what follows. */
const row = (
  t: Theme,
  choice: { id: string; icon: string; color: ReturnType<typeof workspaceColor>; name: string; on: boolean },
  pick: () => void,
  extra: readonly ReturnType<typeof editControl>[] = [],
) =>
  h_flex()
    .id(choice.id)
    .h(ROW_HEIGHT)
    .px(8)
    .gap(9)
    .items_center()
    .rounded(7)
    .text_color(t.foreground)
    .hover((s) => s.bg(t.hover))
    .cursor_pointer()
    .on_click(pick)
    .child(svg(iconPath(choice.icon)).size(14).flex_none().text_color(choice.color))
    .child(div().flex_1().truncate().child(choice.name))
    .child(
      svg("mods/workspaces/check.svg")
        .size(13)
        .flex_none()
        .text_color(t.muted)
        .opacity(choice.on ? 1 : 0),
    )
    .children([...extra]);

/**
 * Draws the popup from the model.
 *
 * @param {SwitcherModel} model - The popup's model.
 * @param {ViewCtx<SwitcherMsg, unknown>} ctx - Sends the message of each click.
 * @returns {ReturnType<typeof v_flex>} The popup's element.
 */
export function view(model: SwitcherModel, ctx: ViewCtx<SwitcherMsg, unknown>) {
  const t = model.theme;
  const send = ctx.dispatch;
  const active = activeWorkspace(model.store, model.activeId);
  return v_flex()
    .id("switcher")
    .w_full()
    .min_h(0)
    .overflow_y_scroll()
    .p(5)
    .bg(t.popover)
    .text_size(TYPE_SCALE.menu)
    .child(
      row(t, { id: "ws-all", icon: DEFAULT_ICON, color: t.muted, name: "Default", on: !active }, () =>
        send({ type: "workspaceChosen", id: null }),
      ),
    )
    .children(
      model.store.workspaces.map((w) =>
        row(
          t,
          { id: `ws-${w.id}`, icon: w.icon, color: workspaceColor(t, w.color), name: w.name, on: active?.id === w.id },
          () => send({ type: "workspaceChosen", id: w.id }),
          [editControl(t, w, send)],
        ),
      ),
    )
    .child(div().mx(7).my(4).h(1).bg(t.border))
    .child(actionRow(t, "ws-new", "plus", "New workspace…", () => send({ type: "editRequested", workspace: {} })))
    .child(
      actionRow(t, "ws-window", "window", "Open in new window", () =>
        send({ type: "windowRequested", id: active?.id ?? null }),
      ).tooltip("Open this workspace in a new Herdr window"),
    );
}
