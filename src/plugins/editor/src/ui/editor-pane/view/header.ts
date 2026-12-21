// The editor pane's header and the notices under it: the file's name and path, the unsaved mark, the Markdown view switch, the
// Edit button of a file on another machine, the Save button, the hand-off button, the banner for a file that changed on disk, and the notice. Builds elements only.
import { div } from "gpui-kit";
import type { Element } from "gpui-kit";
import { h_flex } from "gpui-base";
import { themeHex } from "@herdr-ade/look";
import { baseName, isMarkdown, type FileView } from "#editor/language.ts";
import { canHandOff, canSave, isDirty, type EditorPaneModel, type EditorPaneMsg } from "../model.ts";
import type { ViewCtx } from "@herdr-ade/view-program";
import type { EditorPaneHandles } from "./handles.ts";

type Ctx = ViewCtx<EditorPaneMsg, EditorPaneHandles>;

function button(label: string, id: string, onPress: () => void, t: Record<string, string>): Element {
  return div()
    .id(id)
    .px(10)
    .h(24)
    .flex()
    .items_center()
    .rounded(6)
    .cursor_pointer()
    .bg(themeHex(t, "raised"))
    .hover((s) => s.bg(themeHex(t, "hover")))
    .on_click(onPress)
    .child(label);
}

function viewSwitch(model: EditorPaneModel, ctx: Ctx): Element {
  const t = model.theme;
  const choice = (label: string, view: FileView): Element =>
    div()
      .id(`editor-view-${view}`)
      .px(10)
      .h(24)
      .flex()
      .items_center()
      .rounded(6)
      .cursor_pointer()
      .bg(themeHex(t, model.view === view ? "hover" : "raised"))
      .hover((s) => s.bg(themeHex(t, "hover")))
      .on_click(() => ctx.dispatch({ type: "viewChosen", view }))
      .child(label);
  return h_flex().gap(4).child(choice("Preview", "preview")).child(choice("Source", "source"));
}

/**
 * The row above the file: its name, an unsaved mark, its path, and the controls the file allows: Edit for a file on another machine
 * that is read-only only for being there, Save while its changes are unsaved.
 *
 * @param {EditorPaneModel} model - The pane's model.
 * @param {Ctx} ctx - How to send a message.
 * @returns {Element} The header's element.
 */
export function header(model: EditorPaneModel, ctx: Ctx): Element {
  const t = model.theme;
  return h_flex()
    .h(42)
    .flex_none()
    .px(14)
    .gap(8)
    .items_center()
    .border_b(1)
    .border_color(themeHex(t, "border"))
    .child(
      div()
        .font_semibold()
        .truncate()
        .child(model.path ? baseName(model.path) : "Editor"),
    )
    .when(isDirty(model), (el) => el.child(div().text_color(themeHex(t, "blocked")).child("●")))
    .child(
      div().flex_1().min_w(0).truncate().text_right().text_size(12).text_color(themeHex(t, "dim")).child(model.path),
    )
    .when(isMarkdown(model.path), (el) => el.child(viewSwitch(model, ctx)))
    .when(model.doc.unlockable, (el) =>
      el.child(button("Edit", "editor-edit", () => ctx.dispatch({ type: "editPressed" }), t)),
    )
    .when(canSave(model), (el) =>
      el.child(button("Save", "editor-save", () => ctx.dispatch({ type: "saveKeyPressed" }), t)),
    )
    .when(canHandOff(model), (el) =>
      el.child(button("Open in Fresh", "editor-fresh", () => ctx.dispatch({ type: "freshPressed" }), t)),
    );
}

/**
 * The banner for a file that changed on disk since it was opened, with its two ways out.
 *
 * @param {EditorPaneModel} model - The pane's model.
 * @param {Ctx} ctx - How to send a message.
 * @returns {Element} The banner's element.
 */
export function conflictBanner(model: EditorPaneModel, ctx: Ctx): Element {
  const t = model.theme;
  return h_flex()
    .flex_none()
    .px(14)
    .py(8)
    .gap(8)
    .items_center()
    .border_b(1)
    .border_color(themeHex(t, "border"))
    .bg(themeHex(t, "surface"))
    .child(
      div()
        .flex_1()
        .min_w(0)
        .text_size(12)
        .text_color(themeHex(t, "blocked"))
        .child("This file changed on disk since you opened it."),
    )
    .child(button("Reload", "editor-reload", () => ctx.dispatch({ type: "reloadPressed" }), t))
    .child(button("Overwrite", "editor-overwrite", () => ctx.dispatch({ type: "overwritePressed" }), t));
}

/**
 * What the pane says about the file under its header: why an image is not shown, a failure, the reason a save was not formatted,
 * or why the file is read-only or cannot be opened.
 *
 * @param {EditorPaneModel} model - The pane's model.
 * @returns {string | undefined} The notice, or nothing.
 */
export function noticeOf(model: EditorPaneModel): string | undefined {
  const { status } = model.doc;
  return (
    model.pictureNotice ??
    model.doc.failure ??
    model.doc.notice ??
    (status.kind === "readonly" || status.kind === "unavailable" ? status.message : undefined)
  );
}
