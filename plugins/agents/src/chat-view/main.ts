// The chat that replaces a tab's main area: it names the focused agent and says what it can show.
import { View, div, svg } from "gpui-kit";
import type { Context, AsyncContext, Element } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, focused, knownAgents, nextCommand, panes, run, theme } from "herdr";
import { Palette } from "../look/palette.ts";
import { ENTER, ENTER_DELAY_MS, ENTER_RISE, PULSE } from "../look/motion.ts";
import { chatStateOf, type ChatState, type Status } from "./state.ts";

/** Sent by the toggle block when the terminals take the main area back, so the next showing starts its entrance anew. */
const HIDDEN = "hidden";
const SIDE_PADDING = 16;
const CONTENT_WIDTH = 960;
const DOT = 7;
const BODY_TEXT = 14;
const LABEL_TEXT = 12;
const BUTTON_HEIGHT = 28;

export default class ChatView extends View {
  private entered = false;
  private agentPrograms: ReadonlySet<string> = new Set();

  override init(_props: unknown, cx: AsyncContext): void {
    cx.spawn(async cx => {
      this.agentPrograms = new Set((await knownAgents()).map(program => program.key));
      cx.notify();
    });
    cx.spawn(async cx => {
      for (;;) {
        if ((await nextCommand()) === HIDDEN) {
          this.entered = false;
          cx.notify();
        }
      }
    });
  }

  /**
   * Starts the entrance when the chat has just been laid out: the content is drawn at its start first, then moved to its place.
   *
   * @param {Context} cx - The context of the layout event.
   */
  private reveal(cx: Context): void {
    if (this.entered) return;
    cx.timer.after(ENTER_DELAY_MS, cx => {
      this.entered = true;
      cx.notify();
    });
  }

  render(): Element {
    const palette = new Palette(theme());
    const state = chatStateOf({ focus: focused(), agents: agents(), panes: panes(), agentPrograms: this.agentPrograms });
    return v_flex().id("chat-root").size_full().bg(palette.get("background")).text_color(palette.get("foreground"))
      .on_size_change((_size, cx) => this.reveal(cx))
      .child(
        v_flex().id("chat-content").flex_1().relative().items_center().justify_center().px(SIDE_PADDING)
          .opacity(this.entered ? 1 : 0).top(this.entered ? 0 : ENTER_RISE)
          .transition("opacity", ENTER).transition("top", ENTER)
          .child(v_flex().w_full().max_w(CONTENT_WIDTH).items_center().gap(10).children(this.content(state, palette))),
      );
  }

  private content(state: ChatState, palette: Palette): Element[] {
    const rows: Element[] = [];
    if (state.kind === "unlinked") rows.push(this.agentRow(state, palette));
    rows.push(div().text_size(BODY_TEXT).child(state.headline));
    if (state.kind === "unlinked") rows.push(div().text_size(LABEL_TEXT).text_color(palette.get("muted")).child(state.hint));
    rows.push(this.terminalButton(state, palette));
    return rows;
  }

  private agentRow(state: Extract<ChatState, { kind: "unlinked" }>, palette: Palette): Element {
    const row = h_flex().items_center().gap(8)
      .child(svg("mods/chat-view/bot.svg").size(16).text_color(palette.get("muted")));
    if (state.status !== undefined) row.child(this.statusDot(state.status, palette));
    row.child(div().text_size(BODY_TEXT).font_medium().child(state.program));
    if (state.status !== undefined) row.child(div().text_size(LABEL_TEXT).text_color(palette.get("dim")).child(state.status));
    return row;
  }

  /** A working agent's dot pulses; any other status holds still. */
  private statusDot(status: Status, palette: Palette): Element {
    const dot = div().id(`chat-status-${status}`).size(DOT).rounded_full().bg(palette.get(status));
    return status === "working" ? dot.loop("opacity", PULSE) : dot;
  }

  private terminalButton(state: ChatState, palette: Palette): Element {
    return h_flex().id("chat-terminal").h(BUTTON_HEIGHT).px(12).gap(6).mt(6).items_center().rounded_full().cursor_pointer()
      .bg(palette.get("raised")).text_color(palette.get("foreground"))
      .hover(style => style.bg(palette.get("hover")))
      .on_click(() => run("chat.toggle"))
      .child(svg("mods/chat-view/square-terminal.svg").size(14).text_color(palette.get("muted")))
      .child(div().text_size(LABEL_TEXT).font_medium().child(state.action));
  }
}
