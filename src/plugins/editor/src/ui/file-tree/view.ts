// The file tree drawn from its model: the header with the folder's name, and the rows with their chevrons, icons and git marks.
// Builds elements only.
import { div, svg, image } from "gpui-kit";
import type { Element } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { themeHexColors, type Color } from "@herdr-ade/look";
import type { NoHandles, ViewCtx } from "@herdr-ade/view-program";
import { iconId } from "#files/icons.ts";
import iconTable from "#files/icon-table.ts";
import type { FileTreeModel, FileTreeMsg } from "./model.ts";
import { treeRows, type TreeRow } from "./rows.ts";

type Colors = Record<string, Color>;
type Ctx = ViewCtx<FileTreeMsg, NoHandles>;

const markColor = (mark: string | undefined, t: Colors): Color =>
  mark === "A" ? t["ansi2"]! : mark === "D" || mark === "U" ? t["ansi1"]! : t["blocked"]!;

const chevron = (dir: boolean, open: boolean, t: Colors): Element =>
  dir
    ? svg(`mods/editor-files/chevron-${open ? "down" : "right"}.svg`)
        .size(12)
        .flex_none()
        .text_color(t["dim"]!)
    : div().w(12).flex_none();

/** One row: its chevron, its icon, its name and its git mark; a click folds or opens a folder, and opens a file in the editor. */
function row(entry: TreeRow, model: FileTreeModel, t: Colors, ctx: Ctx): Element {
  const icon = iconId(iconTable, entry.path, { dir: entry.dir, open: entry.open, dark: model.dark });
  return h_flex()
    .id(`file-${entry.path}`)
    .h(28)
    .flex_none()
    .pl(8 + entry.depth * 18)
    .pr(8)
    .gap(7)
    .items_center()
    .rounded(7)
    .cursor_pointer()
    .hover((s) => s.bg(t["hover"]!))
    .on_click(() => ctx.dispatch({ type: entry.dir ? "folderToggled" : "fileOpened", path: entry.path }))
    .child(chevron(entry.dir, entry.open, t))
    .child(image(`mods/editor-files/icons/${icon}.svg`).size(16).flex_none())
    .child(div().flex_1().min_w(0).truncate().child(entry.name))
    .when(Boolean(entry.mark), (el) =>
      el.child(
        div()
          .text_size(11)
          .text_color(markColor(entry.mark, t))
          .child(entry.mark ?? ""),
      ),
    );
}

/** What stands in the place of the rows when there are none: the error, the state of the load, or why the tree is empty. */
function status(model: FileTreeModel): string {
  if (model.error) return model.error;
  if (model.loading) return "Loading files…";
  return model.root ? "No files" : "No folder";
}

/**
 * Draws the tree.
 *
 * @param {FileTreeModel} model - The tree's model.
 * @param {Ctx} ctx - How to send a message.
 * @returns {Element} The tree's element.
 */
export function view(model: FileTreeModel, ctx: Ctx): Element {
  const t = themeHexColors(model.theme);
  return v_flex()
    .id("files")
    .size_full()
    .min_h(0)
    .rounded(10)
    .overflow_hidden()
    .bg(t["background"]!)
    .border_1()
    .border_color(t["border"]!)
    .text_color(t["foreground"]!)
    .text_size(13)
    .child(
      h_flex()
        .h(42)
        .flex_none()
        .px(14)
        .gap(8)
        .items_center()
        .border_b(1)
        .border_color(t["border"]!)
        .child(div().font_semibold().child("Files"))
        .child(
          div()
            .flex_1()
            .min_w(0)
            .truncate()
            .text_right()
            .text_size(12)
            .text_color(t["dim"]!)
            .child(model.root?.split(/[\\/]/).pop() ?? ""),
        ),
    )
    .child(
      v_flex()
        .id("files-tree")
        .flex_1()
        .min_h(0)
        .overflow_y_scrollbar()
        .p(6)
        .children(treeRows(model).map((entry) => row(entry, model, t, ctx)))
        .when(Boolean(model.error) || !model.entries.get("")?.length, (el) =>
          el.child(div().p(8).text_size(12).text_color(t["dim"]!).child(status(model))),
        )
        .when(model.limited, (el) =>
          el.child(
            div()
              .p(8)
              .text_size(11)
              .text_color(t["dim"]!)
              .child("File list limited to 500 entries per folder and 5,000 total"),
          ),
        ),
    );
}
