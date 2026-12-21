// The workspace dialog drawn: the name, the icons, the colors and the Core row, and the buttons. It builds elements from the model
// and sends a message for each click.
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { WORKSPACE_COLORS } from "@herdr-ade/look";
import type { ViewCtx } from "@herdr-ade/view-program";
import { WORKSPACE_ICONS } from "#kernel/store.ts";
import { iconPath, workspaceColor, type Theme } from "#ui/switcher/workspace-look.ts";
import type { CoreChoice, DialogModel, DialogMsg } from "./model.ts";
import type { FieldHandles } from "#ui/field/index.ts";
import {
  dialogButton,
  dialogFrame,
  dialogTitle,
  fieldLabel,
  hex,
  nameInput,
  reasonLine,
} from "#ui/name-dialog/view/index.ts";

type Send = ViewCtx<DialogMsg, FieldHandles>["dispatch"];

const COLOR_NAMES = Object.keys(WORKSPACE_COLORS);

/** One icon to pick, drawn in the color the workspace has now, ringed when it is the chosen one. */
const iconChoice = (t: Theme, model: DialogModel, name: string, send: Send) =>
  div()
    .id(`wd-icon-${name}`)
    .size(32)
    .flex_none()
    .flex()
    .items_center()
    .justify_center()
    .rounded(7)
    .border_1()
    .border_color(model.icon === name ? t.accent : t.border)
    .cursor_pointer()
    .hover((s) => s.bg(t.hover))
    .on_click(() => send({ type: "iconChosen", icon: name }))
    .child(svg(iconPath(name)).size(15).text_color(workspaceColor(t, model.color)));

/** One color to pick, a dot in its hue, ringed when it is the chosen one. */
const colorChoice = (t: Theme, model: DialogModel, name: string, send: Send) =>
  div()
    .id(`wd-color-${name}`)
    .size(26)
    .flex_none()
    .flex()
    .items_center()
    .justify_center()
    .rounded_full()
    .bg(workspaceColor(t, name))
    .border_2()
    .border_color(model.color === name ? t.foreground : t.popover)
    .cursor_pointer()
    .on_click(() => send({ type: "colorChosen", color: name }));

/** One chip of the Core row: a label that picks the core, or None. */
const coreChip = (t: Theme, model: DialogModel, id: string, text: string, value: string | undefined, send: Send) =>
  div()
    .id(`wd-core-${id}`)
    .h(28)
    .px(10)
    .flex()
    .items_center()
    .rounded(7)
    .text_size(12)
    .border_1()
    .border_color(model.machine === value ? t.accent : t.border)
    .cursor_pointer()
    .hover((s) => s.bg(t.hover))
    .on_click(() => send({ type: "coreChosen", machine: value }))
    .child(text);

/** A core's label: its name, with its state when it is not connected. */
const coreLabel = (core: CoreChoice): string =>
  core.state === "connected" ? core.name : `${core.name} (${core.state.replace(/_/g, " ")})`;

/** The Core row: "None" and one chip per core, or why there are none yet. */
function corePicker(t: Theme, model: DialogModel, send: Send) {
  switch (model.cores.kind) {
    case "failed":
      return div().id("wd-cores-error").text_size(11.5).text_color(hex(t, "ansi1")).child(model.cores.message);
    case "loading":
      return div().id("wd-cores-loading").text_size(11.5).text_color(t.dim).child("Loading…");
    case "listed":
      return h_flex()
        .flex_wrap()
        .gap(6)
        .children([
          coreChip(t, model, "none", "None", undefined, send),
          ...model.cores.cores.map((core) => coreChip(t, model, core.name, coreLabel(core), core.name, send)),
        ]);
  }
}

/** The Delete button, then Confirm delete, with the spacer that keeps it at the left edge; none while a workspace is made. */
function deleteControls(t: Theme, model: DialogModel, send: Send) {
  if (model.id === undefined) return [];
  const control = model.confirming
    ? dialogButton(t, "wd-confirm", "Confirm delete", "danger", () => send({ type: "deleteConfirmed" }))
    : dialogButton(t, "wd-delete", "Delete", "danger", () => send({ type: "deleteRequested" }));
  return [control, div().flex_1()];
}

/**
 * Draws the dialog from the model.
 *
 * @param {DialogModel} model - The dialog's model.
 * @param {ViewCtx<DialogMsg, FieldHandles>} ctx - Sends the message of each click, and holds the name field.
 * @returns {ReturnType<typeof dialogFrame>} The dialog's element.
 */
export function view(model: DialogModel, ctx: ViewCtx<DialogMsg, FieldHandles>) {
  const t = model.theme;
  const send = ctx.dispatch;
  return dialogFrame(t, "workspace-dialog", ctx.handles, send)
    .child(dialogTitle(t, model.id === undefined ? "New workspace" : "Edit workspace"))
    .child(fieldLabel(t, "Name"))
    .child(nameInput(t, ctx.handles, model.nameFocused ? t.accent : hex(t, "input")))
    .child(reasonLine(t, "wd-error", model.error))
    .child(fieldLabel(t, "Icon"))
    .child(
      h_flex()
        .flex_wrap()
        .gap(6)
        .children(WORKSPACE_ICONS.map((name) => iconChoice(t, model, name, send))),
    )
    .child(fieldLabel(t, "Color"))
    .child(
      h_flex()
        .gap(8)
        .children(COLOR_NAMES.map((name) => colorChoice(t, model, name, send))),
    )
    .child(fieldLabel(t, "Core"))
    .child(corePicker(t, model, send))
    .child(div().flex_1())
    .child(
      h_flex()
        .pt(16)
        .gap(8)
        .justify_end()
        .children(deleteControls(t, model, send))
        .child(dialogButton(t, "wd-cancel", "Cancel", "plain", () => send({ type: "cancelRequested" })))
        .child(
          dialogButton(t, "wd-save", model.id === undefined ? "Create" : "Save", "primary", () =>
            send({ type: "saveRequested" }),
          ),
        ),
    );
}
