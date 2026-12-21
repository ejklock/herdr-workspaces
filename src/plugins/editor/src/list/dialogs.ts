import { div } from "gpui-kit";
import type { AsyncContext } from "gpui-kit";
import type { Delegate } from "@herdr-ade/view-program";
import { v_flex, h_flex } from "gpui-base";
import type { FocusHandle } from "gpui";
import { runHost } from "#adapters/host.ts";
import { CONFIRMED_KEY, nextSeq, parseConfirmProps, type Action, type ConfirmProps } from "./confirm.ts";
import { PICKED_KEY, parseMenuProps, type MenuProps } from "./menus.ts";
import { themeHexColors, type Color } from "@herdr-ade/look";

/** The confirmation dialog: it only records the confirmed action in the shared key and closes, because Herdr cancels a closed overlay's tasks and the Changes view runs it. */
export class Confirm implements Delegate {
  private ask!: ConfirmProps;
  private done = false;
  private handle!: FocusHandle;

  init(p: unknown, cx: AsyncContext): void {
    const given = parseConfirmProps(runHost({ verb: "props" }) ?? p);
    if (given !== undefined) this.ask = given;
    this.handle = cx.focus_handle();
    this.handle.focus();
    cx.timer.after(600, () => this.handle.focus());
  }

  private dismiss(): void {
    runHost({ verb: "closeOverlay", id: runHost({ verb: "props" }).overlay });
  }

  private accept(action: Action = this.ask.action): void {
    if (this.done) return;
    this.done = true;
    runHost({
      verb: "setShared",
      key: CONFIRMED_KEY,
      value: { seq: nextSeq(runHost({ verb: "shared", key: CONFIRMED_KEY })), action },
    });
    this.dismiss();
  }

  render() {
    const t = themeHexColors(runHost({ verb: "theme" }));
    if (this.ask === undefined) return div().p(18).child("editor-changes: the confirmation has no action");
    const button = (id: string, text: string, color: Color | undefined, action: () => void) =>
      h_flex()
        .id(id)
        .h(32)
        .px(14)
        .items_center()
        .rounded(8)
        .border_1()
        .border_color(color ?? t["input"]!)
        .bg(color ?? t["raised"]!)
        .text_color(color === undefined ? t["foreground"]! : t["solid_foreground"]!)
        .text_size(12.5)
        .font_medium()
        .cursor_pointer()
        .hover((s) => s.opacity(0.88))
        .on_click(action)
        .child(text);
    return v_flex()
      .id("confirm")
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape") {
          this.dismiss();
          cx.stop_propagation();
        } else if (e.key === "enter") {
          this.accept();
          cx.stop_propagation();
        }
      })
      .w_full()
      .h_full()
      .p(18)
      .bg(t["popover"]!)
      .text_color(t["foreground"]!)
      .child(div().text_size(15).font_semibold().child(this.ask.title))
      .child(div().pt(10).text_size(12.5).text_color(t["dim"]!).child(this.ask.body))
      .child(div().flex_1())
      .child(
        h_flex()
          .pt(12)
          .gap(8)
          .justify_end()
          .child(button("confirm-cancel", "Cancel", undefined, () => this.dismiss()))
          .when(this.ask.extra !== undefined, (el) =>
            el.child(
              button("confirm-extra", this.ask.extra!.label, undefined, () => this.accept(this.ask.extra!.action)),
            ),
          )
          .child(
            button("confirm-accept", this.ask.confirm, this.ask.tone === "danger" ? t["ansi1"]! : t["solid"]!, () =>
              this.accept(),
            ),
          ),
      );
  }
}

/** The right-click menu of a row: its items only record the chosen one in the shared key and close, because the Changes view runs it; Escape closes without a choice. */
export class Menu implements Delegate {
  private menu!: MenuProps;
  private done = false;
  private handle!: FocusHandle;

  init(p: unknown, cx: AsyncContext): void {
    const given = parseMenuProps(runHost({ verb: "props" }) ?? p);
    if (given !== undefined) this.menu = given;
    this.handle = cx.focus_handle();
    this.handle.focus();
    cx.timer.after(600, () => this.handle.focus());
  }

  private dismiss(): void {
    runHost({ verb: "closeOverlay", id: runHost({ verb: "props" }).overlay });
  }

  private choose(item: string): void {
    if (this.done) return;
    this.done = true;
    const { root, on, target } = this.menu;
    runHost({
      verb: "setShared",
      key: PICKED_KEY,
      value: { seq: nextSeq(runHost({ verb: "shared", key: PICKED_KEY })), pick: { root, on, target, item } },
    });
    this.dismiss();
  }

  render() {
    const t = themeHexColors(runHost({ verb: "theme" }));
    if (this.menu === undefined) return div().p(18).child("editor-changes: the menu has no row");
    return v_flex()
      .id("menu")
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape") {
          this.dismiss();
          cx.stop_propagation();
        }
      })
      .w_full()
      .h_full()
      .p(8)
      .gap(2)
      .bg(t["popover"]!)
      .text_color(t["foreground"]!)
      .text_size(12.5)
      .children(
        this.menu.items.map((item) =>
          h_flex()
            .id(`menu-${item.id}`)
            .h(32)
            .flex_none()
            .px(10)
            .items_center()
            .rounded(7)
            .cursor_pointer()
            .hover((s) => s.bg(t["hover"]!))
            .text_color(item.tone === "danger" ? t["ansi1"]! : t["foreground"]!)
            .on_click(() => this.choose(item.id))
            .child(item.label),
        ),
      );
  }
}
