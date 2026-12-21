// The remote folder chooser drawn: a title, the path field, the list of folders, and the Show hidden, Cancel and Create space
// controls. It builds elements from the model and sends a message for each click and key.
import { div, svg, type Element } from "gpui-kit";
import type { FocusHandle } from "gpui";
import { h_flex, v_flex } from "gpui-base";
import { themeHex } from "@herdr-ade/look";
import type { ViewCtx } from "@herdr-ade/view-program";
import { FOLDER_PICKER_BUTTON, folderMoreLine } from "#kernel/folders.ts";
import { canCreate, entriesOf, type ChooserEntry } from "./entries.ts";
import type { PathField } from "./field.ts";
import type { FolderChooserModel, FolderChooserMsg } from "./model.ts";

/** What the view keeps for the life of the dialog: the focus handle of its frame, and the path field with the element that draws it. */
export type ChooserHandles = {
  readonly frame: FocusHandle;
  readonly field: PathField & { readonly element: () => Element };
};

type Send = ViewCtx<FolderChooserMsg, ChooserHandles>["dispatch"];

const ROW_HEIGHT = 32;

/** A theme color of the model, as hex. */
const color = (model: FolderChooserModel, name: string) => themeHex(model.theme, name);

/** The icon of a row: a chevron for the folder above, a branch for a repository, else a folder. */
const iconOf = (entry: ChooserEntry): string =>
  entry.kind === "up"
    ? "mods/workspaces/chevron-left.svg"
    : entry.git
      ? "mods/workspaces/git-branch.svg"
      : "mods/workspaces/folder.svg";

/** One row of the list: a click selects it and a double click lists it. */
function row(model: FolderChooserModel, entry: ChooserEntry, index: number, send: Send) {
  return h_flex()
    .id(`fc-${index}`)
    .h(ROW_HEIGHT)
    .px(8)
    .gap(9)
    .items_center()
    .flex_none()
    .rounded(7)
    .text_color(color(model, "foreground"))
    .cursor_pointer()
    .when(index === model.at, (el) => el.bg(color(model, "selected")))
    .hover((s) => s.bg(color(model, "hover")))
    .on_click((e) => {
      if (e.click_count >= 2) send({ type: "folderEntered", path: entry.path });
      else send({ type: "rowSelected", index });
    })
    .child(svg(iconOf(entry)).size(14).flex_none().text_color(color(model, "muted")))
    .child(
      div()
        .flex_1()
        .truncate()
        .child(entry.kind === "up" ? ".." : entry.name),
    );
}

/** A button of the dialog's foot: the primary one is solid, and a disabled one is faded and does nothing. */
function button(
  model: FolderChooserModel,
  look: { id: string; text: string; primary: boolean; enabled: boolean },
  action: () => void,
) {
  const { id, text, primary, enabled } = look;
  return h_flex()
    .id(id)
    .h(32)
    .px(14)
    .items_center()
    .rounded(8)
    .border_1()
    .border_color(color(model, primary ? "solid" : "input"))
    .bg(color(model, primary ? "solid" : "raised"))
    .text_color(color(model, primary ? "solid_foreground" : "foreground"))
    .text_size(12.5)
    .font_medium()
    .when(enabled, (el) =>
      el
        .cursor_pointer()
        .hover((s) => s.opacity(0.88))
        .on_click(action),
    )
    .when(!enabled, (el) => el.opacity(0.4))
    .child(text);
}

/** The line that says how many folders a capped listing leaves out, or that the first listing is still coming. */
function listNotes(model: FolderChooserModel) {
  const note = (id: string, text: string) =>
    div()
      .id(id)
      .h(ROW_HEIGHT)
      .px(8)
      .flex()
      .items_center()
      .flex_none()
      .text_size(11.5)
      .text_color(color(model, "dim"))
      .child(text);
  return [
    ...(model.more > 0 ? [note("fc-more", folderMoreLine(model.more))] : []),
    ...(model.pending && model.rows.length === 0 ? [note("fc-loading", "Loading…")] : []),
  ];
}

/** The Show hidden checkbox with its label. */
function hiddenToggle(model: FolderChooserModel, send: Send) {
  return h_flex()
    .id("fc-hidden")
    .h(28)
    .px(6)
    .gap(7)
    .items_center()
    .rounded(7)
    .text_size(12)
    .cursor_pointer()
    .hover((s) => s.bg(color(model, "hover")))
    .on_click(() => send({ type: "hiddenToggled" }))
    .child(
      div()
        .size(14)
        .flex_none()
        .flex()
        .items_center()
        .justify_center()
        .rounded(4)
        .border_1()
        .border_color(color(model, model.hidden ? "accent" : "input"))
        .child(
          svg("mods/workspaces/check.svg")
            .size(11)
            .text_color(color(model, "foreground"))
            .opacity(model.hidden ? 1 : 0),
        ),
    )
    .child("Show hidden");
}

/**
 * Draws the chooser from the model.
 *
 * @param {FolderChooserModel} model - The chooser's model.
 * @param {ViewCtx<FolderChooserMsg, ChooserHandles>} ctx - Sends the message of each click and key, and holds the dialog's handles.
 * @returns {ReturnType<typeof v_flex>} The dialog's element.
 */
export function view(model: FolderChooserModel, ctx: ViewCtx<FolderChooserMsg, ChooserHandles>) {
  const send = ctx.dispatch;
  return v_flex()
    .id("folder-chooser")
    .track_focus(ctx.handles.frame)
    .on_key_down((e, cx) => {
      if (e.key === "escape") {
        send({ type: "cancelled" });
        cx.stop_propagation();
      } else if (e.key === "down" || e.key === "up") send({ type: "arrowPressed", direction: e.key });
    })
    .size_full()
    .min_h(0)
    .p(18)
    .bg(color(model, "popover"))
    .text_color(color(model, "foreground"))
    .child(
      h_flex()
        .items_center()
        .child(div().flex_1().text_size(15).font_semibold().child(`New space on ${model.machine}`))
        .child(div().text_size(11).text_color(color(model, "dim")).child("Esc")),
    )
    .child(div().pt(14).pb(7).text_size(11.5).text_color(color(model, "dim")).child("Folder"))
    .child(
      ctx.handles.field
        .element()
        .h(36)
        .px(10)
        .rounded(9)
        .border_1()
        .border_color(color(model, model.fieldFocused ? "accent" : "input"))
        .bg(color(model, "background"))
        .text_size(12.8)
        .text_color(color(model, "foreground")),
    )
    .child(
      div()
        .id("fc-message")
        .min_h(18)
        .pt(5)
        .text_size(11.5)
        .text_color(color(model, "ansi1"))
        .child(model.message ?? ""),
    )
    .child(
      v_flex()
        .id("fc-list")
        .flex_1()
        .min_h(0)
        .overflow_y_scroll()
        .p(5)
        .rounded(9)
        .border_1()
        .border_color(color(model, "border"))
        .bg(color(model, "background"))
        .text_size(12.8)
        .children(entriesOf(model).map((entry, index) => row(model, entry, index, send)))
        .children(listNotes(model)),
    )
    .child(
      h_flex()
        .pt(12)
        .gap(8)
        .items_center()
        .child(hiddenToggle(model, send))
        .child(div().flex_1())
        .child(
          button(model, { id: "fc-cancel", text: "Cancel", primary: false, enabled: true }, () =>
            send({ type: "cancelled" }),
          ),
        )
        .child(
          button(model, { id: "fc-create", text: FOLDER_PICKER_BUTTON, primary: true, enabled: canCreate(model) }, () =>
            send({ type: "spaceRequested" }),
          ),
        ),
    );
}
