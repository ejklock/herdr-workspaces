// The fold rows of the spaces list: a group's header and another machine's header.

import { div, svg, type Element } from "gpui-kit";
import { h_flex } from "gpui-base";
import { machineFoldKey } from "#kernel/rows.ts";
import type { Group } from "#kernel/store.ts";
import type { Model, Theme } from "#ui/spaces/model.ts";
import { paint, when, type Send } from "#ui/spaces/view/draw.ts";

const chevron = (folded: boolean): Element =>
  svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`)
    .size(11)
    .flex_none();

/**
 * The fold row of a group: chevron, name and count. Click folds it; releasing a dragged space on it moves the space in;
 * right-click opens its menu.
 *
 * @param {Group} group - The group.
 * @param {number} count - How many rows the group holds.
 * @param {boolean} folded - Whether the group is folded.
 * @param {Theme} t - The app's named theme colors.
 * @param {Send} send - Tells the list what the person did.
 * @returns {Element} The header.
 */
export function groupHeader(group: Group, count: number, folded: boolean, t: Theme, send: Send): Element {
  return h_flex()
    .id(`group-${group.id}`)
    .h(26)
    .flex_none()
    .px(8)
    .gap(7)
    .items_center()
    .text_size(11)
    .text_color(paint(t, "dim"))
    .cursor_pointer()
    .hover((s) => s.bg(paint(t, "hover")))
    .on_mouse_up("left", () => send({ type: "groupHeaderReleased", groupId: group.id }))
    .on_mouse_down("right", () => send({ type: "groupMenuAsked", id: group.id }))
    .child(chevron(folded))
    .child(div().flex_1().truncate().child(group.name))
    .child(div().flex_none().child(String(count)));
}

/**
 * The fold row of another machine: its name, state, a + that makes a space there, and the fold chevron.
 *
 * @param {Model} model - The model.
 * @param {string} machineName - The machine.
 * @param {boolean} collapsed - Whether the sidebar is the narrow rail.
 * @param {string | undefined} scope - The group whose section the header is in; none for the rows in no group.
 * @param {Send} send - Tells the list what the person did.
 * @returns {Element} The header.
 */
export function machineHeader(
  model: Model,
  machineName: string,
  collapsed: boolean,
  scope: string | undefined,
  send: Send,
): Element {
  const t = model.theme;
  const machine = model.machines.find((k) => k.name === machineName);
  const connected = machine?.state === "connected";
  const key = machineFoldKey(scope, machineName);
  const folded = model.folded.has(key);
  const at = scope ? `${machineName}-in-${scope}` : machineName;
  const row = h_flex()
    .id(`machine-${at}`)
    .h(26)
    .flex_none()
    .px(collapsed ? 2 : 8)
    .gap(7)
    .items_center()
    .text_size(11)
    .text_color(paint(t, "dim"))
    .cursor_pointer()
    .hover((s) => s.bg(paint(t, "hover")))
    .on_click(() => send({ type: "machineHeaderClicked", key }))
    .child(svg("mods/workspace-chrome/server.svg").size(13).flex_none());
  return when(row, !collapsed, (el) => {
    const named = el.child(div().flex_1().truncate().child(machineName));
    const stated = when(named, !connected, (e) =>
      e.child(
        div()
          .flex_none()
          .child((machine?.state ?? "asleep").replace(/_/g, " ")),
      ),
    );
    const added = when(stated, connected, (e) =>
      e.child(
        div()
          .id(`machine-add-${at}`)
          .flex_none()
          .px(4)
          .rounded(4)
          .hover((s) => s.bg(paint(t, "hover")).text_color(paint(t, "foreground")))
          .on_click((_event, cx) => {
            cx.stop_propagation();
            send({ type: "machineSpaceRequested", machine: machineName });
          })
          .child("+"),
      ),
    );
    return added
      .child(
        div()
          .size(6)
          .rounded(3)
          .flex_none()
          .bg(paint(t, connected ? "ansi2" : "dim")),
      )
      .child(chevron(folded));
  });
}
