// A square icon button of the chrome, which stops the press from reaching what is behind it.
import { div } from "gpui-kit";
import type { Element } from "gpui-kit";
import type { Theme } from "#ui/switcher/workspace-look.ts";

/**
 * A button that holds an icon (or a label) and does something when clicked.
 *
 * @param {Theme} t - The theme's colors.
 * @param {string} id - The element's id.
 * @param {Element | string} label - What the button shows.
 * @param {() => void} action - What a click does.
 * @param {string} [tip] - The tooltip, when the button has one.
 * @returns {ReturnType<typeof div>} The button's element.
 */
export const button = (t: Theme, id: string, label: Element | string, action: () => void, tip?: string) =>
  div()
    .id(id)
    .size(26)
    .flex_none()
    .flex()
    .items_center()
    .justify_center()
    .rounded(6)
    .text_color(t.muted)
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click(action)
    .child(label)
    .when(Boolean(tip), (el) => el.tooltip(tip ?? ""));
