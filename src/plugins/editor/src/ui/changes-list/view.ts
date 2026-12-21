// The Changes list drawn from its model: the header and the branch line (`view/frame.ts`) over the two columns, which sit over a
// draggable divider in a frame that measures itself. The upper column holds the changed files or the open commit's files in a virtual
// list, the note of a cut list, the note line and the commit box; the lower one the sections (`view/sections.ts`). Builds elements only.
import { div, list } from "gpui-kit";
import type { Element } from "gpui-kit";
import { h_flex, v_flex, v_resizable, resizable_panel, Scrollbar } from "gpui-base";
import type { ViewCtx } from "@herdr-ade/view-program";
import { commitColumnRows, type CommitMode } from "#list/column-rows.ts";
import { commitModeRow } from "#list/sections/commits.ts";
import { columnRow } from "#list/sections/files.ts";
import { lowerPanelSize } from "#list/split.ts";
import type { Colors } from "#list/view-kit.ts";
import type { ChangesModel, ChangesMsg } from "./model.ts";
import { cutNote, emptyText, rowsOf } from "./rows.ts";
import { claimsKey, ready } from "./update.ts";
import { branchLine, header } from "./view/frame.ts";
import type { ChangesHandles } from "./view/handles.ts";
import { sections } from "./view/sections.ts";

type Ctx = ViewCtx<ChangesMsg, ChangesHandles>;

/** The changed files in their own scrolling column: a virtual list that draws only the rows on screen; its one click and one right-click handler read the row's key. */
function files(model: ChangesModel, { dispatch }: Ctx, t: Colors): Element {
  const rows = rowsOf(model);
  const draw = { t, selected: model.selected, emptyText: emptyText(model) };
  return v_flex()
    .relative()
    .flex_1()
    .min_h(0)
    .child(
      list(
        "changes-list",
        rows.length,
        (i) => rows[i]!.key,
        (i) => columnRow(rows[i]!, draw),
      )
        .on_item_click((key) => dispatch({ type: "rowClicked", key }))
        .on_item_secondary_click((key) => dispatch({ type: "rowMenuAsked", key }))
        .size_full()
        .p(6),
    )
    .child(Scrollbar.vertical("changes-list").absolute().inset_0());
}

/** The open commit's files in their own scrolling column: the heading, the Back row and one row per file; a click on a file shows its change in that commit in the diff pane. */
function commitFiles(mode: CommitMode, model: ChangesModel, { dispatch }: Ctx, t: Colors): Element {
  const rows = commitColumnRows(mode);
  return v_flex()
    .relative()
    .flex_1()
    .min_h(0)
    .child(
      list(
        "commit-files",
        rows.length,
        (i) => rows[i]!.key,
        (i) => commitModeRow(rows[i]!, t, model.selected),
      )
        .on_item_click((key) => dispatch({ type: "commitRowClicked", key }))
        .size_full()
        .p(6),
    )
    .child(Scrollbar.vertical("commit-files").absolute().inset_0());
}

/** The message field and the Commit button. */
function commitBox(model: ChangesModel, { dispatch, handles }: Ctx, t: Colors): Element {
  const enabled = ready(model);
  return h_flex()
    .flex_none()
    .p(10)
    .gap(8)
    .border_t(1)
    .border_color(t["border"]!)
    .child(
      div()
        .id("commit-message")
        .flex_1()
        .min_w(0)
        .h(32)
        .px(10)
        .flex()
        .items_center()
        .rounded(8)
        .border_1()
        .border_color(model.typing ? t["accent"]! : t["border"]!)
        .cursor_text()
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .child(handles.input().h_full().text_size(12).text_color(t["foreground"]!)),
    )
    .child(
      div()
        .id("commit")
        .h(32)
        .px(14)
        .flex()
        .items_center()
        .rounded(8)
        .bg(enabled ? t["solid"]! : t["raised"]!)
        .text_color(enabled ? t["solid_foreground"]! : t["dim"]!)
        .text_size(12)
        .when(enabled, (el) => el.cursor_pointer())
        .on_click(() => dispatch({ type: "commitClicked" }))
        .child(model.committing ? "Committing…" : "Commit"),
    );
}

/** The upper column: the list, the note of a cut list, the note line and the commit box. */
function upperColumn(model: ChangesModel, ctx: Ctx): Element {
  const t = model.colors;
  const mode = model.commitMode;
  const cut = cutNote(model);
  const note = model.note;
  return v_flex()
    .size_full()
    .min_h(0)
    .child(mode === undefined ? files(model, ctx, t) : commitFiles(mode, model, ctx, t))
    .when(cut !== undefined, (el) =>
      el.child(
        div()
          .px(12)
          .py(4)
          .text_size(11)
          .text_color(t["dim"]!)
          .child(cut ?? ""),
      ),
    )
    .when(Boolean(note), (el) =>
      el.child(
        div()
          .px(10)
          .pb(8)
          .text_size(11)
          .text_color(t["ansi1"]!)
          .child(note ?? ""),
      ),
    )
    .child(commitBox(model, ctx, t));
}

/** The two columns over a divider: the upper one and the sections. The divider's place is the shared value the program reads, held between the 100 px and the frame's height less 160 px; dragging it sends the new height of the lower column. */
function columns(model: ChangesModel, ctx: Ctx): Element {
  return v_resizable("changes-split")
    .size_full()
    .on_resize((sizes) => {
      const lower = sizes[1];
      if (lower !== undefined) ctx.dispatch({ type: "splitResized", lower });
    })
    .child(resizable_panel().size_range(160).child(upperColumn(model, ctx)))
    .child(
      resizable_panel().size(lowerPanelSize(model.split, model.height)).size_range(100).child(sections(model, ctx)),
    );
}

/**
 * Draws the window: the rounded frame that holds the keyboard's focus and hears the keys, and in it the header, the branch line and,
 * under them, the two columns in a frame that measures itself so the divider's lower column is held to the room there is.
 *
 * @param {ChangesModel} model - What the program holds.
 * @param {Ctx} ctx - How to send a message, and the handles of the commit field, the input rows' fields and the frame's focus target.
 * @returns {Element} The window's element.
 */
export function view(model: ChangesModel, ctx: Ctx): Element {
  const t = model.colors;
  return v_flex()
    .id("changes")
    .size_full()
    .min_h(0)
    .rounded(10)
    .overflow_hidden()
    .bg(t["background"]!)
    .border_1()
    .border_color(t["border"]!)
    .text_color(t["foreground"]!)
    .text_size(13)
    .track_focus(ctx.handles.frame)
    .on_key_down((e, cx) => {
      if (claimsKey(model, e)) cx.stop_propagation();
      ctx.dispatch({ type: "keyPressed", key: e.key, keystroke: e.keystroke });
    })
    .child(
      v_flex()
        .size_full()
        .min_h(0)
        .child(header(model))
        .children(branchLine(model, ctx))
        .child(
          v_flex()
            .id("changes-split-frame")
            .flex_1()
            .min_h(0)
            .on_size_change((size) => ctx.dispatch({ type: "heightMeasured", height: size.height }))
            .child(columns(model, ctx)),
        ),
    );
}
