// The small pieces the panel is drawn from: a field's box, a toggle that stays down and a button. Builds elements only.
import { div, svg } from "gpui-kit";
import type { Context, Element } from "gpui-kit";
import { Button, Toggle } from "gpui-base";
import type { Color } from "@herdr-ade/look";

/** The colours of the theme by name. */
export type Colors = Record<string, Color>;

/** The arrow of a fold: a Lucide icon of this mod's folder, right while folded and down while open, drawn in `color`. */
export const foldArrow = (folded: boolean, color: Color): Element =>
  svg(`mods/editor-search/chevron-${folded ? "right" : "down"}.svg`)
    .size(12)
    .flex_none()
    .text_color(color);

/**
 * A text field in its bordered box.
 *
 * @param {string} id - The box's id.
 * @param {Element} field - The element that draws the field's text.
 * @param {Colors} t - The theme's colours.
 * @returns {Element} The box.
 */
export function inputBox(id: string, field: Element, t: Colors): Element {
  return div()
    .id(id)
    .flex_1()
    .min_w(0)
    .h(26)
    .px(8)
    .flex()
    .items_center()
    .rounded(6)
    .border_1()
    .border_color(t["border"]!)
    .cursor_text()
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .child(field.h_full().text_size(12).text_color(t["foreground"]!));
}

/**
 * A button that stays down while its option is on.
 *
 * @param {string} id - The button's id.
 * @param {string | Element} label - Its text or its icon.
 * @param {string} title - What it says to a reader of the screen and in its tooltip.
 * @param {boolean} on - Whether it is down.
 * @param {(next: boolean, cx: Context) => void} onChange - Called with the state a press asks for.
 * @param {Colors} t - The theme's colours.
 * @returns {Element} The toggle.
 */
export function toggle(
  id: string,
  label: string | Element,
  title: string,
  on: boolean,
  onChange: (next: boolean, cx: Context) => void,
  t: Colors,
): Element {
  return Toggle.new(id)
    .pressed(on)
    .accessibility_label(title)
    .tooltip(title)
    .on_change(onChange)
    .w(24)
    .h(24)
    .flex_none()
    .flex()
    .items_center()
    .justify_center()
    .rounded(5)
    .text_size(11)
    .cursor_pointer()
    .when(on, (el) => el.bg(t["solid"]!).text_color(t["solid_foreground"]!))
    .when(!on, (el) => el.text_color(t["muted"]!))
    .child(label);
}

/** What a button looks like and does. */
export type ActionButton = {
  readonly id: string;
  readonly label: string;
  readonly enabled: boolean;
  readonly onClick: () => void;
  /** Drawn in the solid colour while it is enabled. */
  readonly solid?: boolean;
};

/**
 * A text button, greyed and inert while it is not enabled.
 *
 * @param {ActionButton} button - Its id, label, state and what a click does.
 * @param {Colors} t - The theme's colours.
 * @returns {Element} The button.
 */
export function actionButton({ id, label, enabled, onClick, solid = false }: ActionButton, t: Colors): Element {
  return Button.new(id)
    .h(24)
    .px(8)
    .flex_none()
    .flex()
    .items_center()
    .justify_center()
    .rounded(5)
    .text_size(11)
    .bg(solid && enabled ? t["solid"]! : t["raised"]!)
    .text_color(solid && enabled ? t["solid_foreground"]! : enabled ? t["foreground"]! : t["dim"]!)
    .disabled(!enabled)
    .when(enabled, (el) =>
      el
        .cursor_pointer()
        .hover((s) => s.opacity(0.85))
        .on_click(() => onClick()),
    )
    .child(label);
}
