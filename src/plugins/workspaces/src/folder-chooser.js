// The remote folder chooser. Opened with props { machine, create } by the Spaces block when a new space is made on a core that is not
// this computer: it lists the folders of `machine` from its home, and "Create space" runs `space.new { ...create, folder }` with the
// selected row's folder (a child or the folder above) or, with no row selected, the folder the last successful listing resolved; it
// is disabled while the typed path differs from that folder or a listing is pending or failed. Enter lists the typed path (or enters
// the selected row), Esc cancels.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { props, theme, closeOverlay, run, exec } from "herdr";
import {
  FOLDER_PICKER_BUTTON,
  folderChild,
  folderListArgs,
  folderListMessage,
  folderMoreLine,
  folderParent,
  folderToCreate,
  parseFolderList,
} from "#kernel/folders.ts";

const ROW_HEIGHT = 32;
const LIST_TIMEOUT_MS = 10000;

export default class FolderChooser extends View {
  init(p, cx) {
    const given = props() ?? p ?? {};
    this.machine = given.machine;
    this.create = given.create ?? {};
    this.folder = undefined;
    this.rows = [];
    this.more = 0;
    this.hidden = false;
    this.pending = false;
    this.message = undefined;
    this.at = -1;
    this.request = 0;
    this.requested = "~";
    this.made = false;
    this.text = "~";
    this.input = InputState.new({ value: this.text });
    this.input.set_selected_range({ start: 0, end: this.text.length });
    this.input.on("change", (_e, cx) => this.edited(cx));
    this.input.on("submit", (_e, cx) => this.submit(cx));
    this.inputFocused = true;
    this.input.on("focus", (_e, cx) => {
      this.inputFocused = true;
      cx.notify();
    });
    this.input.on("blur", (_e, cx) => {
      this.inputFocused = false;
      cx.notify();
    });
    this.input.focus();
    cx.timer.after(600, () => this.input.focus());
    this.handle = cx.focus_handle();
    this.list("~", cx);
  }

  // The person changed the field's text: a listing still pending must not overwrite it, and the text was not listed.
  edited(cx) {
    const value = this.input.value();
    if (value === this.text) return;
    this.text = value;
    this.at = -1;
    if (this.pending) {
      this.request++;
      this.pending = false;
    }
    cx.notify();
  }

  // Lists `path` on the machine. A failure keeps the last good listing and shows why; only the newest request may change the dialog.
  list(path, cx) {
    const request = ++this.request;
    this.requested = path;
    this.pending = true;
    cx.notify();
    cx.spawn(async (cx) => {
      const listing = exec("sh", folderListArgs(path, this.hidden), {
        on: this.machine,
        timeout: LIST_TIMEOUT_MS,
      }).catch((e) => e);
      // A machine that stops answering keeps `exec` waiting past its own timeout, so the dialog stops waiting on its own clock too.
      let timer;
      const deadline = new Promise((resolve) => {
        timer = cx.timer.after(LIST_TIMEOUT_MS, () => resolve(new Error("no answer")));
      });
      const outcome = await Promise.race([listing, deadline]);
      timer.cancel();
      if (request !== this.request) return;
      this.pending = false;
      const message = folderListMessage(outcome, this.machine, path);
      const parsed = message === undefined ? parseFolderList(outcome.stdout) : undefined;
      if (parsed) this.show(parsed);
      else this.message = message ?? `Could not list ${path} on ${this.machine}`;
      cx.notify();
    });
  }

  show(parsed) {
    this.folder = parsed.folder;
    this.rows = parsed.rows;
    this.more = parsed.more;
    this.message = undefined;
    this.at = -1;
    this.text = parsed.folder;
    this.input.set_value(parsed.folder);
  }

  // The rows the list draws: the "up" row where there is a folder above, then the child folders.
  entries() {
    const up = this.folder === undefined ? undefined : folderParent(this.folder);
    return [
      ...(up === undefined ? [] : [{ up: true, path: up }]),
      ...this.rows.map((r) => ({ ...r, path: folderChild(this.folder, r.name) })),
    ];
  }

  // The folder "Create space" would use now, or undefined: the selected row's folder, else the listed folder; never text that was not listed.
  createFolder() {
    const entry = this.entries()[this.at];
    const selected = entry && (entry.up ? { up: true } : { name: entry.name });
    return folderToCreate({
      typed: this.text,
      folder: this.folder,
      selected,
      pending: this.pending,
      failed: this.message !== undefined,
    });
  }

  canCreate() {
    return !this.made && this.createFolder() !== undefined;
  }

  // Enter: the selected row when one is selected, else the typed path.
  submit(cx) {
    const entry = this.entries()[this.at];
    this.list(entry ? entry.path : this.text.trim(), cx);
  }

  // Lists again with the new setting: the path still being listed, else the path in the field.
  toggleHidden(cx) {
    this.hidden = !this.hidden;
    this.list(this.pending ? this.requested : this.text.trim() || "~", cx);
  }

  // Runs before the dialog closes: Herdr cancels an overlay's unfinished tasks once it closes. A second click makes nothing.
  makeSpace() {
    const folder = this.createFolder();
    if (this.made || folder === undefined) return;
    this.made = true;
    run("space.new", { ...this.create, folder });
    closeOverlay(props().overlay);
  }

  key(e, cx) {
    const count = this.entries().length;
    if (e.key === "escape") {
      closeOverlay(props().overlay);
      cx.stop_propagation();
    } else if (e.key === "down" && count > 0) {
      this.at = Math.min(this.at + 1, count - 1);
      cx.notify();
    } else if (e.key === "up" && count > 0) {
      this.at = Math.max(this.at - 1, -1);
      cx.notify();
    }
  }

  row(t, entry, i) {
    return h_flex()
      .id(`fc-${i}`)
      .h(ROW_HEIGHT)
      .px(8)
      .gap(9)
      .items_center()
      .flex_none()
      .rounded(7)
      .text_color(t.foreground)
      .cursor_pointer()
      .when(i === this.at, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover))
      .on_click((e, cx) => {
        if (e.click_count >= 2) this.list(entry.path, cx);
        else {
          this.at = i;
          cx.notify();
        }
      })
      .child(
        svg(
          entry.up
            ? "mods/workspaces/chevron-left.svg"
            : entry.git
              ? "mods/workspaces/git-branch.svg"
              : "mods/workspaces/folder.svg",
        )
          .size(14)
          .flex_none()
          .text_color(t.muted),
      )
      .child(
        div()
          .flex_1()
          .truncate()
          .child(entry.up ? ".." : entry.name),
      );
  }

  render() {
    const t = theme();
    const button = (id, text, primary, enabled, action) =>
      h_flex()
        .id(id)
        .h(32)
        .px(14)
        .items_center()
        .rounded(8)
        .border_1()
        .border_color(primary ? t.solid : t.input)
        .bg(primary ? t.solid : t.raised)
        .text_color(primary ? t.solid_foreground : t.foreground)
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
    const entries = this.entries();
    return v_flex()
      .id("folder-chooser")
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx))
      .size_full()
      .min_h(0)
      .p(18)
      .bg(t.popover)
      .text_color(t.foreground)
      .child(
        h_flex()
          .items_center()
          .child(div().flex_1().text_size(15).font_semibold().child(`New space on ${this.machine}`))
          .child(div().text_size(11).text_color(t.dim).child("Esc")),
      )
      .child(div().pt(14).pb(7).text_size(11.5).text_color(t.dim).child("Folder"))
      .child(
        Input.new(this.input)
          .h(36)
          .px(10)
          .rounded(9)
          .border_1()
          .border_color(this.inputFocused ? t.accent : t.input)
          .bg(t.background)
          .text_size(12.8)
          .text_color(t.foreground),
      )
      .child(
        div()
          .id("fc-message")
          .min_h(18)
          .pt(5)
          .text_size(11.5)
          .text_color(t.ansi1)
          .child(this.message ?? ""),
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
          .border_color(t.border)
          .bg(t.background)
          .text_size(12.8)
          .children(entries.map((entry, i) => this.row(t, entry, i)))
          .when(this.more > 0, (el) =>
            el.child(
              div()
                .id("fc-more")
                .h(ROW_HEIGHT)
                .px(8)
                .flex()
                .items_center()
                .flex_none()
                .text_size(11.5)
                .text_color(t.dim)
                .child(folderMoreLine(this.more)),
            ),
          )
          .when(this.pending && this.rows.length === 0, (el) =>
            el.child(
              div()
                .id("fc-loading")
                .h(ROW_HEIGHT)
                .px(8)
                .flex()
                .items_center()
                .text_size(11.5)
                .text_color(t.dim)
                .child("Loading…"),
            ),
          ),
      )
      .child(
        h_flex()
          .pt(12)
          .gap(8)
          .items_center()
          .child(
            h_flex()
              .id("fc-hidden")
              .h(28)
              .px(6)
              .gap(7)
              .items_center()
              .rounded(7)
              .text_size(12)
              .cursor_pointer()
              .hover((s) => s.bg(t.hover))
              .on_click((_e, cx) => this.toggleHidden(cx))
              .child(
                div()
                  .size(14)
                  .flex_none()
                  .flex()
                  .items_center()
                  .justify_center()
                  .rounded(4)
                  .border_1()
                  .border_color(this.hidden ? t.accent : t.input)
                  .child(
                    svg("mods/workspaces/check.svg")
                      .size(11)
                      .text_color(t.foreground)
                      .opacity(this.hidden ? 1 : 0),
                  ),
              )
              .child("Show hidden"),
          )
          .child(div().flex_1())
          .child(button("fc-cancel", "Cancel", false, true, () => closeOverlay(props().overlay)))
          .child(button("fc-create", FOLDER_PICKER_BUTTON, true, this.canCreate(), () => this.makeSpace())),
      );
  }
}
