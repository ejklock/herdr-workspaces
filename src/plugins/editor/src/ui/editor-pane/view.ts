// The editor pane drawn from its model: the header, the notices, and the body that is the file's text, its Markdown preview, or its
// image; or, in the full screen window, the one diagram. Builds elements only.
import { div, image } from "gpui-kit";
import type { Element } from "gpui-kit";
import { Editor, v_flex } from "gpui-base";
import { themeHex } from "@herdr-ade/look";
import { isImage } from "#editor/preview.ts";
import type { ViewCtx } from "@herdr-ade/view-program";
import { previewing, type EditorPaneModel, type EditorPaneMsg } from "./model.ts";
import { conflictBanner, header, noticeOf } from "./view/header.ts";
import type { EditorPaneHandles } from "./view/handles.ts";
import { markdownPreview } from "./view/preview.ts";
import { viewer } from "./view/viewer.ts";

type Ctx = ViewCtx<EditorPaneMsg, EditorPaneHandles>;

/** The words that stand in for what is not on screen yet. */
function placeholder(model: EditorPaneModel, text: string): Element {
  return div().p(14).text_color(themeHex(model.theme, "dim")).child(text);
}

/** The image's copy, or the words that stand in its place. */
function pictureBody(model: EditorPaneModel): Element {
  const t = model.theme;
  if (!model.picture) return placeholder(model, model.pictureNotice ? "" : "Loading image…");
  return div()
    .id("editor-image")
    .flex_1()
    .min_h(0)
    .flex()
    .items_center()
    .justify_center()
    .overflow_hidden()
    .p(16)
    .bg(themeHex(t, "background"))
    .child(image(model.picture).max_w("100%").max_h("100%"));
}

function body(model: EditorPaneModel, ctx: Ctx): Element {
  if (isImage(model.path)) return pictureBody(model);
  if (!model.editing) return placeholder(model, model.doc.status.kind === "loading" ? "Loading file…" : "");
  if (previewing(model)) return markdownPreview(model, ctx);
  const state = ctx.handles.field.state();
  return state ? Editor.new(state).flex_1().min_h(0) : placeholder(model, "");
}

/** The full screen window: the one diagram, filling it. */
function diagramWindow(model: EditorPaneModel, ctx: Ctx): Element {
  const t = model.theme;
  const shown = model.window;
  return v_flex()
    .id("editor-diagram-window")
    .size_full()
    .min_h(0)
    .p(8)
    .bg(themeHex(t, "background"))
    .text_color(themeHex(t, "foreground"))
    .text_size(13)
    .child(
      shown === undefined
        ? div()
        : viewer(model, { index: 0, path: shown.path, source: shown.source, label: shown.label, full: true }, ctx),
    );
}

/**
 * Draws the pane.
 *
 * @param {EditorPaneModel} model - The pane's model.
 * @param {Ctx} ctx - How to send a message, and the text field and focus targets.
 * @returns {Element} The pane's element.
 */
export function view(model: EditorPaneModel, ctx: Ctx): Element {
  if (model.window !== undefined) return diagramWindow(model, ctx);
  const t = model.theme;
  const notice = noticeOf(model);
  return v_flex()
    .id("editor")
    .key_context("EditorPane")
    .on_action("editor-save", () => ctx.dispatch({ type: "saveKeyPressed" }))
    .size_full()
    .min_h(0)
    .overflow_hidden()
    .bg(themeHex(t, "background"))
    .text_color(themeHex(t, "foreground"))
    .text_size(13)
    .child(header(model, ctx))
    .when(model.doc.conflict !== undefined, (el) => el.child(conflictBanner(model, ctx)))
    .when(notice !== undefined && notice !== "", (el) =>
      el.child(
        div()
          .flex_none()
          .px(14)
          .py(6)
          .text_size(12)
          .text_color(themeHex(t, "dim"))
          .child(notice ?? ""),
      ),
    )
    .child(body(model, ctx));
}
