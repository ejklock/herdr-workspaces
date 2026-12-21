// The group dialog drawn: the name field and the buttons. It builds elements from the model and sends a message for each click.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import type { ViewCtx } from "@herdr-ade/view-program";
import {
  dialogButton,
  dialogFrame,
  dialogTitle,
  fieldLabel,
  nameInput,
  reasonLine,
} from "#ui/name-dialog/view/index.ts";
import type { FieldHandles } from "#ui/field/index.ts";
import type { GroupDialogModel, GroupDialogMsg } from "./model.ts";

/**
 * Draws the dialog from the model.
 *
 * @param {GroupDialogModel} model - The dialog's model.
 * @param {ViewCtx<GroupDialogMsg, FieldHandles>} ctx - Sends the message of each click, and holds the name field.
 * @returns {ReturnType<typeof dialogFrame>} The dialog's element.
 */
export function view(model: GroupDialogModel, ctx: ViewCtx<GroupDialogMsg, FieldHandles>) {
  const t = model.theme;
  const send = ctx.dispatch;
  const renaming = model.group !== undefined;
  return dialogFrame(t, "group-dialog", ctx.handles, send)
    .child(dialogTitle(t, renaming ? "Rename group" : "New group"))
    .child(fieldLabel(t, "Name"))
    .child(nameInput(t, ctx.handles, t.accent))
    .child(reasonLine(t, "gd-error", model.error))
    .child(div().flex_1())
    .child(
      h_flex()
        .pt(12)
        .gap(8)
        .justify_end()
        .child(dialogButton(t, "gd-cancel", "Cancel", "plain", () => send({ type: "cancelRequested" })))
        .child(
          dialogButton(t, "gd-save", renaming ? "Save" : "Create", "primary", () => send({ type: "saveRequested" })),
        ),
    );
}
