// The button right of the tab bar and the chat.toggle key: both swap the selected tab's main area between its terminals
// and the chat, and this block keeps which tabs show the chat while the window runs.
import { View, div, svg } from "gpui-kit";
import type { Context, AsyncContext, Element } from "gpui-kit";
import { Button, h_flex } from "gpui-base";
import { focused, keys, nextCommand, run, spaces, theme } from "herdr";
import { Palette } from "../look/palette.ts";
import { HIGHLIGHT } from "../look/motion.ts";
import { decide, type Child } from "./tab-memory.ts";
import { tooltipOf } from "./tooltip.ts";

const STACK = "main-stack";
const TOGGLE = "toggle";
/** The command the chat view receives when the terminals take the main area back. */
const CHAT_HIDDEN = "chat-view.hidden";
/** How much of the hover highlight shows while the chat is the tab's main area. */
const SHOWING_HIGHLIGHT = 0.6;
/** How often the selected tab is compared with the child the window shows. */
const WATCH_MS = 100;
const BUTTON = 28;
const ICON = 16;

export default class ChatToggle extends View {
  private chatTabs: ReadonlySet<string> = new Set();
  private shown: Child | undefined;
  private hovered = false;

  override init(_props: unknown, cx: AsyncContext): void {
    cx.spawn(async cx => {
      for (;;) {
        if ((await nextCommand()) === TOGGLE) this.sync(true, cx);
      }
    });
    cx.timer.every(WATCH_MS, cx => this.sync(false, cx));
  }

  /**
   * Compares the selected tab with the child the window shows and selects the child the tab wants.
   *
   * @param {boolean} toggle - True when the person asked to swap the selected tab.
   * @param {Context} cx - The context that redraws the button when the memory changed.
   */
  private sync(toggle: boolean, cx: Context): void {
    const before = this.chatTabs;
    const decision = decide({
      chatTabs: before,
      shown: this.shown,
      tab: focused()?.tab,
      openTabs: spaces().flatMap(space => space.tabs.map(tab => tab.id)),
      toggle,
    });
    this.chatTabs = decision.chatTabs;
    if (decision.select !== undefined) {
      // The chat view exists only once it has shown, so only a view that was showing is told it will be hidden; a
      // view the stack has already hidden no longer takes commands.
      if (this.shown === "chat") run(CHAT_HIDDEN);
      this.shown = decision.select;
      run("layout.select", { stack: STACK, child: decision.select });
    }
    if (decision.select !== undefined || decision.chatTabs.size !== before.size) cx.notify();
  }

  render(): Element {
    const palette = new Palette(theme());
    const showing = this.chatTabs.has(focused()?.tab ?? "");
    // The block ends the tab bar's bottom hairline, which the tabs block draws up to its own edge. The toggle is a
    // Button because Herdr gives an accessible name only to a Button, a Link or a Checkbox: a div's label is dropped,
    // so a screen reader or an AT-SPI test finds nothing to press.
    return h_flex().id("chat-button-bar").size_full().items_center().justify_center().bg(palette.get("chrome"))
      .border_b(1).border_color(palette.get("border")).child(
        Button.new("chat-toggle").size(BUTTON).relative().flex().items_center().justify_center().rounded(7).cursor_pointer()
          .tooltip(tooltipOf(keys()))
          .accessibility_label("Toggle chat")
          .on_click((_event, cx) => this.sync(true, cx))
          .on_hover((hovered, cx) => {
            this.hovered = hovered;
            cx.notify();
          })
          .child(this.highlight(palette, showing))
          .child(svg("mods/chat/message-square.svg").size(ICON).text_color(palette.get(showing ? "accent" : "muted"))),
      );
  }

  /** The button's background: a layer whose opacity eases between idle, showing and hovered. */
  private highlight(palette: Palette, showing: boolean): Element {
    return div().id("chat-toggle-highlight").absolute().inset_0().rounded(7).bg(palette.get("hover"))
      .opacity(this.hovered ? 1 : showing ? SHOWING_HIGHLIGHT : 0)
      .transition("opacity", HIGHLIGHT);
  }
}
