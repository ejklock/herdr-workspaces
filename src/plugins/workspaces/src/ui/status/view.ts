// The status bar drawn: the project in focus, the active space's machine and branch, how many agents there are and how many need the person, and
// the shortcut of the command palette. It builds elements from the model and sends a message for the click.
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { TYPE_SCALE } from "@herdr-ade/look";
import type { ViewCtx } from "@herdr-ade/view-program";
import type { StatusModel, StatusMsg } from "./model.ts";

/** An icon and a text, side by side. */
const label = (icon: string, text: string, mod = "workspace-chrome") =>
  h_flex()
    .gap(6)
    .items_center()
    .child(svg(`mods/${mod}/${icon}.svg`).size(13))
    .child(text);

/**
 * Draws the status bar from the model.
 *
 * @param {StatusModel} model - The status bar's model.
 * @param {ViewCtx<StatusMsg, unknown>} ctx - Sends the message of the click.
 * @returns {ReturnType<typeof h_flex>} The bar's element.
 */
export function view(model: StatusModel, ctx: ViewCtx<StatusMsg, unknown>) {
  const t = model.theme;
  const { project, machine, branch, total, needs } = model.facts;
  return h_flex()
    .size_full()
    .px(14)
    .gap(16)
    .items_center()
    .bg(t.chrome)
    .border_t(1)
    .border_color(t.border)
    .text_size(TYPE_SCALE.statusBar)
    .text_color(t.muted)
    .child(label(machine ? "server" : "monitor", machine ?? "default"))
    .when(project !== null, (el) => el.child(label("focus", project ?? "", "workspaces").text_color(t.foreground)))
    .when(Boolean(branch), (el) => el.child(label("branch", branch ?? "")))
    .child(
      h_flex()
        .gap(6)
        .items_center()
        .child(div().size(6).rounded(3).bg(t.dim))
        .child(project === null ? `${total} agents` : `${total} ${total === 1 ? "agent" : "agents"} here`)
        .when(needs > 0, (el) => el.child(div().text_color(t.blocked).child(`· ${needs} needs you`))),
    )
    .child(div().flex_1())
    .child(
      div()
        .id("palette")
        .text_color(t.dim)
        .on_click(() => ctx.dispatch({ type: "paletteOpened" }))
        .child(`${model.platform === "macos" ? "⌘" : "Ctrl"} Shift P  commands`),
    );
}
