// The marks that say an agent's status: the orb of a row, a group's header and the rail, and the mark that leads a card's live line.

import { div, svg, type Element } from "gpui-kit";
import { h_flex } from "gpui-base";
import {
  BLOCKED_MARK,
  COMPACT_BLOCKED_MARK,
  SPINNER_PERIOD_MS,
  STATUS_PILL_TINT,
  TYPE_SCALE,
  WORKING_DOT_BRIGHTENS,
  WORKING_DOT_DIMS,
  WORKING_DOTS,
  statusLook,
  withAlpha,
  type Color,
} from "@herdr-ade/look";
import type { Theme } from "#ui/agents/model.ts";
import { chromeIcon, ownIcon } from "#ui/agents/view/tokens.ts";
import { tone } from "#ui/agents/view/scene.ts";

/** The orb's measures: the spinner, the ring and dot of an idle or done agent, and the "Needs you" pill. */
const ORB = {
  spinner: 12,
  spinnerMargin: 1,
  dot: 7,
  dotMargin: 3,
  dotRadius: 4,
  ringStroke: 1.5,
  pillPadX: 6,
  pillHeight: 18,
  pillRadius: 5,
} as const;

/** The idle ring of a card's live line, and its measures. */
const LIVE_RING = { size: 6, margin: 1, stroke: 1 } as const;

/** The check of a card's live line. */
const LIVE_CHECK = { size: 12 } as const;

/**
 * The orb of an agent's status. `compact` draws a "!" for blocked where a header already says "Needs you". `key` names the
 * spinner, so the redraw each second and a row that moves keep its turn going instead of starting it again.
 *
 * @param {Theme} t - The theme.
 * @param {string | undefined} status - The agent's status.
 * @param {boolean} compact - Whether a header already says "Needs you".
 * @param {string} key - Names the spinner.
 * @returns {Element} The orb.
 */
export function statusOrb(t: Theme, status: string | undefined, compact: boolean, key: string): Element {
  const color = tone(t, status, t.dim);
  if (status === "working")
    return svg(chromeIcon("spinner"))
      .id(`status-spin-${key}`)
      .size(ORB.spinner)
      .mx(ORB.spinnerMargin)
      .flex_none()
      .text_color(t.working)
      .spin(SPINNER_PERIOD_MS);
  if (status === "blocked" && compact)
    return div()
      .size(COMPACT_BLOCKED_MARK.size)
      .flex_none()
      .rounded(COMPACT_BLOCKED_MARK.radius)
      .bg(withAlpha(t.blocked, COMPACT_BLOCKED_MARK.tint))
      .text_size(COMPACT_BLOCKED_MARK.glyphSize)
      .font_bold()
      .text_color(t.blocked)
      .flex()
      .items_center()
      .justify_center()
      .child(COMPACT_BLOCKED_MARK.glyph);
  if (status === "blocked")
    return div()
      .flex_none()
      .px(ORB.pillPadX)
      .h(ORB.pillHeight)
      .rounded(ORB.pillRadius)
      .bg(withAlpha(t.blocked, STATUS_PILL_TINT))
      .text_size(TYPE_SCALE.pill)
      .font_semibold()
      .text_color(t.blocked)
      .flex()
      .items_center()
      .child(statusLook("blocked").label);
  // Idle: a ring; done: a dot.
  if (status === "idle")
    return div()
      .size(ORB.dot)
      .mx(ORB.dotMargin)
      .flex_none()
      .rounded(ORB.dotRadius)
      .border(ORB.ringStroke)
      .border_color(t["idle"] ?? t.dim);
  return div()
    .size(ORB.dot)
    .mx(ORB.dotMargin)
    .flex_none()
    .rounded(ORB.dotRadius)
    .bg(status === "done" ? color : withAlpha(t.dim, "00"));
}

/**
 * The mark that leads a task card's live line and says the agent's status: three dots pulsing in turns while it works, a
 * question mark on a tinted square while it waits for the person, a check once it is done, a hollow dot while idle. The
 * dots are named by the agent, so the sidebar's redraw each second keeps them pulsing.
 *
 * @param {Theme} t - The theme.
 * @param {{ address: string, status: string }} agent - The agent.
 * @param {Color} color - The status color.
 * @returns {Element} The mark.
 */
export function liveMark(t: Theme, agent: { address: string; status: string }, color: Color): Element {
  if (agent.status === "working") {
    return h_flex()
      .flex_none()
      .gap(WORKING_DOTS.gap)
      .items_center()
      .children(
        Array.from({ length: WORKING_DOTS.count }, (_, i) =>
          div()
            .id(`ag-dot-${agent.address}-${i}`)
            .size(WORKING_DOTS.size)
            .rounded_full()
            .bg(color)
            .loop("opacity", i === 1 ? WORKING_DOT_DIMS : WORKING_DOT_BRIGHTENS),
        ),
      );
  }
  if (agent.status === "blocked") {
    return div()
      .size(BLOCKED_MARK.size)
      .flex_none()
      .rounded(BLOCKED_MARK.radius)
      .bg(withAlpha(color, BLOCKED_MARK.tint))
      .flex()
      .items_center()
      .justify_center()
      .text_size(BLOCKED_MARK.glyphSize)
      .font_bold()
      .text_color(color)
      .child(BLOCKED_MARK.glyph);
  }
  if (agent.status === "done") return svg(ownIcon("check")).size(LIVE_CHECK.size).flex_none().text_color(color);
  return div()
    .size(LIVE_RING.size)
    .mx(LIVE_RING.margin)
    .flex_none()
    .rounded_full()
    .border(LIVE_RING.stroke)
    .border_color(t.dim);
}
