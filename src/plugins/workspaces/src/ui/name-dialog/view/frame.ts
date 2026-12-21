// The pieces the workspace dialog and the group dialog draw alike: the frame that tracks the keyboard and closes on Esc, the
// title row, a label, the name field, the line for a reason, and a button. Each builds elements from what it is given.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { GREY, type Color } from "@herdr-ade/look";
import type { FieldHandles } from "#ui/field/index.ts";
import type { Theme } from "#ui/switcher/workspace-look.ts";

/** A theme color by name, as the kit takes it: grey for a name the theme lacks. */
export const hex = (theme: Theme, name: string): Color => theme[name] ?? GREY;

/** How a dialog tells its program that Esc was pressed. */
type SendCancel = (msg: { readonly type: "cancelRequested" }) => void;

/**
 * The dialog's frame: it tracks the field's focus target so a key pressed in the field reaches it, and closes the dialog on Esc,
 * stopping the key there.
 *
 * @param {Theme} t - The theme.
 * @param {string} id - The frame's id.
 * @param {FieldHandles} handles - The dialog's field and its focus target.
 * @param {SendCancel} send - Sends the message of a cancel.
 * @returns {ReturnType<typeof v_flex>} The frame, to which the caller adds the rows.
 */
export const dialogFrame = (t: Theme, id: string, handles: FieldHandles, send: SendCancel) =>
  v_flex()
    .id(id)
    .track_focus(handles.frame)
    .on_key_down((event, cx) => {
      if (event.key !== "escape") return;
      send({ type: "cancelRequested" });
      cx.stop_propagation();
    })
    .w_full()
    .min_h(0)
    .p(18)
    .bg(t.popover)
    .text_color(t.foreground);

/** The row that names the dialog, with the hint that Esc closes it. */
export const dialogTitle = (t: Theme, title: string) =>
  h_flex()
    .items_center()
    .child(div().flex_1().text_size(15).font_semibold().child(title))
    .child(div().text_size(11).text_color(t.dim).child("Esc"));

/** The small heading of a row of fields. */
export const fieldLabel = (t: Theme, text: string) => div().pt(14).pb(7).text_size(11.5).text_color(t.dim).child(text);

/** The name field drawn in its frame, with the border the caller picks. */
export const nameInput = (t: Theme, handles: FieldHandles, border: Color) =>
  handles.field
    .element()
    .h(36)
    .px(10)
    .rounded(9)
    .border_1()
    .border_color(border)
    .bg(hex(t, "background"))
    .text_size(12.8)
    .text_color(t.foreground);

/** The line under the field that shows why a write was refused; it keeps its height when empty. */
export const reasonLine = (t: Theme, id: string, reason: string | undefined) =>
  div()
    .id(id)
    .h(18)
    .pt(5)
    .text_size(11.5)
    .text_color(hex(t, "ansi1"))
    .child(reason ?? "");

/** How a button looks: the dialog's main action, an ordinary one, or one that deletes. */
export type ButtonLook = "primary" | "plain" | "danger";

/**
 * A button of the dialog's bottom row.
 *
 * @param {Theme} t - The theme.
 * @param {string} id - The button's id.
 * @param {string} text - Its label.
 * @param {ButtonLook} look - How it looks.
 * @param {() => void} press - What a click does.
 * @returns {ReturnType<typeof h_flex>} The button.
 */
export function dialogButton(t: Theme, id: string, text: string, look: ButtonLook, press: () => void) {
  const primary = look === "primary";
  return h_flex()
    .id(id)
    .h(32)
    .px(14)
    .items_center()
    .rounded(8)
    .border_1()
    .border_color(primary ? hex(t, "solid") : hex(t, "input"))
    .bg(primary ? hex(t, "solid") : hex(t, "raised"))
    .text_color(primary ? hex(t, "solid_foreground") : look === "danger" ? hex(t, "ansi1") : t.foreground)
    .text_size(12.5)
    .font_medium()
    .cursor_pointer()
    .hover((s) => s.opacity(0.88))
    .on_click(press)
    .child(text);
}
