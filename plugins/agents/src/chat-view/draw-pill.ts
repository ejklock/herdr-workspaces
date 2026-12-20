// Draws the pill `running-pill.ts` describes, floating at the bottom right of the conversation area, above the input
// card: a turning ring while the agent works, a pulsing dot in the needs-you color while it waits for the person, a
// check once it is done; then the words, the turn's time, the running sub-agents and, while the next Esc would interrupt
// the agent, "Esc interrupt". It fades out when it stops showing.
import { div, svg } from "gpui-kit";
import type { Element } from "gpui-kit";
import { h_flex } from "gpui-base";
import { ENTER, PULSE } from "../look/motion.ts";
import type { Palette } from "../look/palette.ts";
import type { PillView } from "./running-pill.ts";

const LABEL_TEXT = 12;
const HEIGHT = 30;
const INSET = 14;
const ICON = 13;
const DOT = 8;
const SPIN_MS = 900;

/** The theme key of each kind's color. */
const COLOR = { working: "working", blocked: "blocked", done: "done" } as const;

/** The mark before the words: a turning ring, a pulsing dot or a check. */
function mark(palette: Palette, kind: keyof typeof COLOR): Element {
  if (kind === "working") return svg("mods/chat-view/loader-circle.svg").id("chat-pill-spin").size(ICON).flex_shrink_0().text_color(palette.get("working")).spin(SPIN_MS);
  if (kind === "blocked") return div().id("chat-pill-dot").size(DOT).flex_shrink_0().rounded_full().bg(palette.get("blocked")).loop("opacity", PULSE);
  return svg("mods/chat-view/check.svg").size(ICON).flex_shrink_0().text_color(palette.get("done"));
}

/**
 * The pill, placed in the bottom right corner of a relative container that holds the conversation.
 *
 * @param {Palette} palette - The theme's colors.
 * @param {PillView} view - What the pill shows.
 * @returns {Element[]} The pill, or nothing when it is hidden.
 */
export function drawPill(palette: Palette, view: PillView): Element[] {
  if (view.kind === "hidden") return [];
  const muted = (text: string): Element => div().text_size(LABEL_TEXT).whitespace_nowrap().text_color(palette.get("muted")).child(`· ${text}`);
  const extras = [view.time, view.subAgents, view.hint].filter((text): text is string => text !== undefined).map(muted);
  return [
    h_flex().id("chat-pill").absolute().bottom(INSET).right(INSET).h(HEIGHT).px(12).gap(7).items_center().rounded_full()
      .bg(palette.get("raised")).border(1).border_color(palette.get(COLOR[view.kind])).shadow_md()
      .opacity(view.visible ? 1 : 0).transition("opacity", ENTER)
      .child(mark(palette, view.kind))
      .child(div().text_size(LABEL_TEXT).font_medium().whitespace_nowrap().text_color(palette.get(COLOR[view.kind])).child(view.label))
      .children(extras),
  ];
}
