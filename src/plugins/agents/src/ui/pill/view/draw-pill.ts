// Draws the mark `../running-pill.ts` describes, floating at the bottom right of the chat's column, above the input
// card, so it lines up with the conversation and the card at any chat width: a turning ring while the agent works, a pulsing dot in the needs-you color while it waits for the person, a
// check once it is done. It carries no words: the input card's status line says what the agent does, for how long and
// with how many sub-agents. It fades out when it stops showing.
import { div, svg } from "gpui-kit";
import type { Element } from "gpui-kit";
import { h_flex } from "gpui-base";
import { ENTER, STATUS_PULSE, type Palette } from "@herdr-ade/look";
import type { ColumnWidth } from "#kernel/options.ts";
import type { PillMark } from "#ui/pill/model.ts";
import { PILL_BOX } from "#ui/pill/running-pill.ts";

const ICON = 18;
const DOT = 9;
const SPIN_MS = 900;

/** The theme key of each kind's color. */
const COLOR = { working: "working", blocked: "blocked", done: "done" } as const;

/** The mark: a turning ring, a pulsing dot or a check. */
function mark(palette: Palette, kind: keyof typeof COLOR): Element {
  if (kind === "working")
    return svg("mods/chat-view/loader-circle.svg")
      .id("chat-pill-spin")
      .size(ICON)
      .flex_shrink_0()
      .text_color(palette.get("working"))
      .spin(SPIN_MS);
  if (kind === "blocked")
    return div()
      .id("chat-pill-dot")
      .size(DOT)
      .flex_shrink_0()
      .rounded_full()
      .bg(palette.get("blocked"))
      .loop("opacity", STATUS_PULSE);
  return svg("mods/chat-view/check.svg").size(ICON).flex_shrink_0().text_color(palette.get("done"));
}

/**
 * The mark, placed at the bottom of a relative container that holds the conversation, at the right edge of the
 * chat's centered column.
 *
 * @param {Palette} palette - The theme's colors.
 * @param {PillMark} pill - What the mark shows.
 * @param {{ column: ColumnWidth; sidePadding: number }} place - The column's largest width and the pane's side padding,
 *   as the conversation and the card take them.
 * @returns {Element[]} The mark, or nothing when it is hidden.
 */
export function drawPill(
  palette: Palette,
  pill: PillMark,
  place: { column: ColumnWidth; sidePadding: number },
): Element[] {
  if (pill.kind === "hidden") return [];
  const markBox = h_flex()
    .id("chat-pill")
    .size(PILL_BOX.height)
    .justify_center()
    .items_center()
    .opacity(pill.visible ? 1 : 0)
    .transition("opacity", ENTER)
    .child(mark(palette, pill.kind));
  return [
    h_flex()
      .absolute()
      .bottom(PILL_BOX.inset)
      .left(0)
      .right(0)
      .px(place.sidePadding)
      .justify_center()
      .child(h_flex().w_full().max_w(place.column).justify_end().child(markBox)),
  ];
}
