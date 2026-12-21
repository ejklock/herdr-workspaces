// The Markdown text drawn: its frontmatter box, then its text and diagrams in order. A diagram is drawn as the model holds it:
// waiting, a picture in a viewer, the renderer missing, or the reason it failed. Builds elements only.
import { div } from "gpui-kit";
import type { Element } from "gpui-kit";
import { TextView, v_flex } from "gpui-base";
import { diagramColors, themeHex } from "@herdr-ade/look";
import { diagramLabel, diagramNames } from "#editor/mermaid.ts";
import { splitFrontmatter, type Segment } from "#editor/preview.ts";
import { previewSegments } from "../diagrams.ts";
import type { DiagramState, EditorPaneModel, EditorPaneMsg } from "../model.ts";
import type { ViewCtx } from "@herdr-ade/view-program";
import type { EditorPaneHandles } from "./handles.ts";
import { viewer } from "./viewer.ts";

type Ctx = ViewCtx<EditorPaneMsg, EditorPaneHandles>;

/** The lines of a diagram's source, or of a frontmatter block, in the code font. */
function lines(source: readonly string[]): Element[] {
  return source.map((line) =>
    div()
      .min_w(0)
      .child(line === "" ? " " : line),
  );
}

function diagram(
  model: EditorPaneModel,
  index: number,
  source: string,
  state: DiagramState,
  font: string,
  ctx: Ctx,
): Element {
  const t = model.theme;
  if (state.kind === "svg")
    return div()
      .my(8)
      .child(viewer(model, { index, path: state.path, source, label: diagramLabel(source), full: false }, ctx));
  if (state.kind === "pending") return div().my(8).text_color(themeHex(t, "dim")).child("Rendering diagram…");
  const note = state.kind === "missing" ? "Install @mermaid-js/mermaid-cli (mmdc) to draw this diagram" : state.message;
  return v_flex()
    .my(8)
    .gap(4)
    .child(
      v_flex()
        .p(10)
        .rounded(6)
        .border(1)
        .border_color(themeHex(t, "border"))
        .bg(themeHex(t, "raised"))
        .font_family(font)
        .text_size(12)
        .children(lines(source.split("\n").slice(0, -1))),
    )
    .child(div().text_size(12).text_color(themeHex(t, "dim")).child(note));
}

function segment(model: EditorPaneModel, part: Segment, index: number, font: string, ctx: Ctx): Element {
  if (part.kind === "text")
    return TextView.markdown(index === 0 ? "editor-markdown" : `editor-markdown-${index}`, part.text).selectable(true);
  const key = diagramNames(part.source, diagramColors(model.theme), model.typography?.sans ?? "").svg;
  return diagram(model, index, part.source, model.diagrams.get(key) ?? { kind: "pending" }, font, ctx);
}

/**
 * The Markdown text drawn.
 *
 * @param {EditorPaneModel} model - The pane's model.
 * @param {Ctx} ctx - How to send a message, and the focus targets.
 * @returns {Element} The preview's element.
 */
export function markdownPreview(model: EditorPaneModel, ctx: Ctx): Element {
  const t = model.theme;
  const { frontmatter } = splitFrontmatter(model.text);
  // The editor's code font, else the theme's mono face, as the editor itself falls back.
  const font = model.font.family || (model.typography?.mono ?? "");
  return div()
    .id("editor-preview")
    .flex_1()
    .min_h(0)
    .overflow_y_scroll()
    .p(16)
    .bg(themeHex(t, "background"))
    .text_color(themeHex(t, "foreground"))
    .when(frontmatter !== undefined, (el) =>
      el.child(
        v_flex()
          .id("editor-frontmatter")
          .mb(12)
          .p(10)
          .rounded(6)
          .border(1)
          .border_color(themeHex(t, "border"))
          .bg(themeHex(t, "raised"))
          .font_family(font)
          .text_size(12)
          .text_color(themeHex(t, "dim"))
          .children(lines(frontmatter ?? [])),
      ),
    )
    .children(previewSegments(model.text).map((part, index) => segment(model, part, index, font, ctx)));
}
