// The branch name row and the stash message row of the Changes list drawn from its model, above the sections while each is open. A
// row's field is retained (`view/handles.ts`); what it holds and its keyboard are the model's. Builds elements only.
import { div } from "gpui-kit";
import type { Element } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { ViewCtx } from "@herdr-ade/view-program";
import { shortSha } from "#list/branches.ts";
import type { Colors } from "#list/view-kit.ts";
import type { ChangesModel, ChangesMsg, NameRow, RowId } from "../model.ts";
import type { ChangesHandles } from "./handles.ts";

type Ctx = ViewCtx<ChangesMsg, ChangesHandles>;

/** The label of the name row: the branch it renames or the commit the new branch starts at; none for a branch from HEAD. */
function nameLabel({ from, start }: NameRow): string | undefined {
  if (from !== undefined) return `Rename ${from}`;
  return start === undefined ? undefined : `Branch at ${shortSha(start)}`;
}

/** An input row; `label` names what the input creates, drawn before it. */
function inputRow(id: string, row: RowId, { handles }: Ctx, t: Colors, label?: string) {
  return h_flex()
    .flex_none()
    .h(30)
    .px(8)
    .gap(6)
    .items_center()
    .when(label !== undefined, (el) =>
      el.child(
        div()
          .flex_none()
          .text_size(11)
          .text_color(t["dim"]!)
          .child(label ?? ""),
      ),
    )
    .child(
      div()
        .id(id)
        .flex_1()
        .min_w(0)
        .h(26)
        .px(8)
        .flex()
        .items_center()
        .rounded(6)
        .border_1()
        .border_color(t["accent"]!)
        .cursor_text()
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .child(handles.rowInput(row).h_full().text_size(12).text_color(t["foreground"]!)),
    );
}

/**
 * The branch name row and the stash message row, each while open.
 *
 * @param {ChangesModel} model - What the program holds.
 * @param {Ctx} ctx - How to send a message, and the handles that draw the rows' fields.
 * @returns {Element | undefined} The rows' element, or none while both are closed.
 */
export function inputRows(model: ChangesModel, ctx: Ctx): Element | undefined {
  const { nameRow, stashRow, colors: t } = model;
  if (nameRow === undefined && stashRow === undefined) return undefined;
  return v_flex()
    .flex_none()
    .px(6)
    .pt(6)
    .when(nameRow !== undefined, (el) => el.child(inputRow("branch-name", "name", ctx, t, nameLabel(nameRow!))))
    .when(stashRow !== undefined, (el) => el.child(inputRow("stash-message", "stash", ctx, t)));
}
