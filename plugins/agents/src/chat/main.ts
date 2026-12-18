// The button right of the tab bar and the chat.toggle key: both turn the focused terminal pane into that terminal's chat
// in the same place, and a focused chat pane back into its terminal; every other pane of the tab keeps what it shows.
// This block keeps which chat pane it opened for which terminal, stored so a restart that keeps the pane ids still knows them.
import { View, div, svg } from "gpui-kit";
import type { Context, AsyncContext, Element } from "gpui-kit";
import { Button, h_flex } from "gpui-base";
import { focused, keys, nextCommand, notify, panes, run, theme } from "herdr";
import { Palette } from "../look/palette.ts";
import { HIGHLIGHT } from "../look/motion.ts";
import { chatsFromText, chatsToText, decide, focusAfter, forgetClosed, landed, recovery, remembered, resolve, showsChat, type FocusRow, type PaneRow, type PendingSwap, type Step } from "./pane-swap.ts";
import { tooltipOf } from "./tooltip.ts";

const TOGGLE = "toggle";
/** The storage key of the chat panes the toggle opened. */
const CHATS_KEY = "chat-panes";
/** How much of the hover highlight shows while the focused pane is a chat pane. */
const SHOWING_HIGHLIGHT = 0.6;
/** How often the pane list is looked at, to forget closed chat panes and to redraw the button when the focus moves. */
const WATCH_MS = 100;
/** How often, and for how long at most, the pane list is looked at for a step to land before the next one runs. */
const LAND_POLL_MS = 50;
const LAND_TIMEOUT_MS = 5000;
const BUTTON = 28;
const ICON = 16;

/**
 * The app's focus, as the toggle reads it.
 *
 * @returns {FocusRow | undefined} The focused pane and terminal; undefined when nothing has the focus.
 */
const focusNow = (): FocusRow | undefined => focused() ?? undefined;

export default class ChatToggle extends View {
  /** Each chat pane this block opened, with the terminal it stands in for. */
  private chats: ReadonlyMap<string, string> = new Map();
  /** True while the steps of one toggle run, so a second press waits for none of them and is ignored. */
  private swapping = false;
  private showing = false;
  private hovered = false;

  override init(_props: unknown, cx: AsyncContext): void {
    this.chats = chatsFromText(localStorage.getItem(CHATS_KEY));
    cx.spawn(async cx => {
      for (;;) {
        if ((await nextCommand()) === TOGGLE) this.toggle(cx);
      }
    });
    cx.timer.every(WATCH_MS, cx => this.watch(cx));
  }

  /**
   * Forgets the chat panes that are gone and redraws the button when the focus moved onto or off a chat pane.
   *
   * @param {Context} cx - The context that redraws the button.
   */
  private watch(cx: Context): void {
    const listed = panes();
    // The pane list is empty while the app restores its tabs after a start; forgetting then would drop every chat pane.
    if (!this.swapping && listed.length > 0) this.remember(forgetClosed(this.chats, listed));
    const showing = showsChat(focusNow(), listed);
    if (showing !== this.showing) {
      this.showing = showing;
      cx.notify();
    }
  }

  /**
   * Turns the focused pane into its chat, or a focused chat pane back into its terminal.
   *
   * @param {Context} cx - The context the steps run from.
   */
  private toggle(cx: Context): void {
    if (this.swapping) return;
    const steps = decide({ focus: focusNow(), panes: panes(), chats: this.chats });
    if (steps.length === 0) return;
    this.swapping = true;
    cx.spawn(async cx => {
      try {
        await this.perform(steps, cx);
      } finally {
        this.swapping = false;
        cx.notify();
      }
    });
  }

  /**
   * Runs the steps in order, each once the one before shows in the pane list: parking and keeping finish in the
   * background, and a step run before that would act on a pane list that is about to change. A step that never lands
   * stops the rest and is followed by the recovery the decision gives, which tries to give a parked terminal a pane
   * again and is waited on like any step; a warning names the step and says whether the terminal got its pane back. A
   * chat pane that shows only after that is not adopted. A swap whose pane is not listed stops the rest too. After a split the new chat pane gets the focus, after a keep the terminal's pane does, and after a
   * swap the pane it moved, whatever Herdr focused.
   *
   * @param {readonly (Step | PendingSwap)[]} steps - The commands the decision gave.
   * @param {AsyncContext} cx - The context that waits between looks at the pane list.
   */
  private async perform(steps: readonly (Step | PendingSwap)[], cx: AsyncContext): Promise<void> {
    const ran: Step[] = [];
    for (const planned of steps) {
      const before = panes();
      const step = resolve(planned, before, this.chats);
      if (step === undefined) {
        notify({ title: "The chat toggle stopped", body: "Herdr did not list the pane to move left.", level: "warning" });
        return;
      }
      run(step.command, step.args);
      if (!(await this.lands(step, before, cx))) {
        await this.recover(ran, step, cx);
        return;
      }
      ran.push(step);
      const after = panes();
      this.remember(remembered(this.chats, step, before, after));
      const focus = focusAfter(step, before, after);
      if (focus !== undefined) run(focus.command, focus.args);
    }
  }

  /**
   * Runs the recovery for a step that never landed, waits for each of its steps like any other, and shows a warning
   * naming the step and whether the terminal got its pane back.
   *
   * @param {readonly Step[]} ran - The steps that landed before it.
   * @param {Step} failed - The step that never landed.
   * @param {AsyncContext} cx - The context that waits between looks at the pane list.
   */
  private async recover(ran: readonly Step[], failed: Step, cx: AsyncContext): Promise<void> {
    const undo = recovery(ran, failed);
    let restored = true;
    for (const back of undo) {
      const prior = panes();
      run(back.command, back.args);
      restored = (await this.lands(back, prior, cx)) && restored;
    }
    const outcome = undo.length === 0 ? "" : restored ? " Its terminal was put back in the tab." : " Its terminal has no pane yet: place it from the sidebar's Unplaced list.";
    notify({ title: "The chat toggle stopped", body: `${failed.command} did not finish within ${LAND_TIMEOUT_MS / 1000} s.${outcome}`, level: "warning" });
  }

  /**
   * Waits for a step to show in the pane list.
   *
   * @param {Step} step - The step that ran.
   * @param {readonly PaneRow[]} before - The panes listed before it ran.
   * @param {AsyncContext} cx - The context that waits between looks at the pane list.
   * @returns {Promise<boolean>} True once it shows; false when it has not after the landing timeout.
   */
  private async lands(step: Step, before: readonly PaneRow[], cx: AsyncContext): Promise<boolean> {
    for (let waited = 0; !landed(step, before, panes()); waited += LAND_POLL_MS) {
      if (waited >= LAND_TIMEOUT_MS) return false;
      await cx.sleep(LAND_POLL_MS);
    }
    return true;
  }

  /**
   * Keeps the chat panes, and stores them when they changed so a restart that keeps their pane ids still knows them.
   *
   * @param {ReadonlyMap<string, string>} chats - The chat panes the toggle knows now.
   */
  private remember(chats: ReadonlyMap<string, string>): void {
    const text = chatsToText(chats);
    if (text !== chatsToText(this.chats)) localStorage.setItem(CHATS_KEY, text);
    this.chats = chats;
  }

  render(): Element {
    const palette = new Palette(theme());
    const showing = this.showing;
    // The block ends the tab bar's bottom hairline, which the tabs block draws up to its own edge. The toggle is a
    // Button because Herdr gives an accessible name only to a Button, a Link or a Checkbox: a div's label is dropped,
    // so a screen reader or an AT-SPI test finds nothing to press.
    return h_flex().id("chat-button-bar").size_full().items_center().justify_center().bg(palette.get("chrome"))
      .border_b(1).border_color(palette.get("border")).child(
        Button.new("chat-toggle").size(BUTTON).relative().flex().items_center().justify_center().rounded(7).cursor_pointer()
          .tooltip(tooltipOf(keys()))
          .accessibility_label("Toggle chat")
          .on_click((_event, cx) => this.toggle(cx))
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
