// The brand row: the Herdr name, the search button and the button that turns the sidebar into the rail.
import { div, image, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { TYPE_SCALE } from "@herdr-ade/look";
import type { ChromeModel, ChromeMsg } from "../model.ts";
import { isRail } from "../rail.ts";
import { button } from "./button.ts";

/**
 * Draws the brand row from the model.
 *
 * @param {ChromeModel} model - The chrome's model.
 * @param {(msg: ChromeMsg) => void} send - Sends the message of each click.
 * @returns {ReturnType<typeof h_flex>} The row's element.
 */
export function brand(model: ChromeModel, send: (msg: ChromeMsg) => void) {
  const t = model.theme;
  const collapsed = isRail(model.sidebarPx);
  const macos = model.platform === "macos";
  return (
    h_flex()
      .size_full()
      .bg(t.chrome)
      .pl(collapsed ? 6 : 14)
      .pr(10)
      .gap(4)
      .items_center()
      .text_size(TYPE_SCALE.title)
      .when(macos && !collapsed, (el) => el.pl(76))
      .when(!collapsed, (el) =>
        el.child(
          h_flex()
            .flex_1()
            .gap(8)
            .items_center()
            .child(image("frame/welcome/herdr.png").size(20).rounded(5))
            .child(div().font_semibold().text_color(t.foreground).child("Herdr")),
        ),
      )
      .when(!collapsed, (el) =>
        el.child(button(t, "search", svg("mods/workspaces/search.svg").size(15), () => send({ type: "searchOpened" }))),
      )
      // On the macOS rail the traffic lights fill the row; the agents list's » unfolds it.
      .when(!(collapsed && macos), (el) =>
        el.child(
          button(t, "sidebar-toggle", svg("mods/workspaces/sidebar.svg").size(15), () =>
            send({ type: "sidebarToggled" }),
          ),
        ),
      )
  );
}
