// The sub-agents under an agent's card: a card of their own when they are agents themselves, a slim row when they are not.

import { div, type Element } from "gpui-kit";
import { h_flex } from "gpui-base";
import { TYPE_SCALE } from "@herdr-ade/look";
import { kidAsAgent } from "#kernel/card.ts";
import { kidStatus } from "#ui/agents/listing.ts";
import type { AgentFact, Sub } from "#ui/agents/model.ts";
import { agentCard } from "#ui/agents/view/card.ts";
import { statusOrb } from "#ui/agents/view/orb.ts";
import { programIcon, type Scene } from "#ui/agents/view/scene.ts";
import { KID_INDENT, KID_STRIP, SUB_ROW } from "#ui/agents/view/tokens.ts";

/** A sub-agent that is an agent itself (it reports what it is) as a card like its parent's, indented by its depth in the tree. */
export function kidCard(scene: Scene, sub: Sub, parent: AgentFact): Element {
  const { t } = scene;
  const kid: AgentFact = {
    ...kidAsAgent(sub.t, parent, kidStatus(sub.t, scene.derived.listed), scene.shown ?? undefined),
    program: sub.t.program,
  };
  return h_flex()
    .id(`kid-${kid.address}`)
    .flex_none()
    .pl(KID_INDENT * sub.lines.length)
    .child(
      div()
        .w(KID_STRIP.width)
        .flex_none()
        .self_stretch()
        .my(KID_STRIP.marginY)
        .mr(KID_STRIP.marginRight)
        .rounded_full()
        .bg(t.input),
    )
    .child(
      div()
        .flex_1()
        .min_w(0)
        .child(agentCard(scene, kid, [])),
    );
}

/** The slim row of a sub-agent that is not an agent itself: its tree lines, its icon, its name and its status. */
export function subRow(scene: Scene, sub: Sub, compact: boolean): Element {
  const { t, dispatch } = scene;
  const kid = sub.t;
  const status = kidStatus(kid, scene.derived.listed);
  const pic = programIcon(kid.program, SUB_ROW.iconSize, t.foreground);
  const on = kid.address === scene.shown;
  return h_flex()
    .id(`sub-${kid.address}`)
    .pl(SUB_ROW.padLeft)
    .pr(SUB_ROW.padRight)
    .rounded(SUB_ROW.radius)
    .h(SUB_ROW.height)
    .flex_none()
    .gap(0)
    .items_center()
    .text_size(TYPE_SCALE.control)
    .when(on, (el) => el.bg(t.raised))
    .hover((s) => s.bg(t.hover))
    .on_click(() => dispatch({ type: "peek", terminal: kid.address }))
    .children(
      sub.lines.map((line) =>
        div()
          .self_start()
          .mt(SUB_ROW.lineRaise)
          .w(SUB_ROW.lineWidth)
          .h(SUB_ROW.lineHeight)
          .mr(SUB_ROW.lineGap)
          .flex_none()
          .when(Boolean(line), (el) => el.border_l(SUB_ROW.lineStroke).border_color(t.input))
          .when(line === "└" || line === "├", (el) => el.border_b(SUB_ROW.lineStroke).rounded_bl(SUB_ROW.lineCorner)),
      ),
    )
    .when(pic !== undefined, (el) => (pic === undefined ? el : el.child(div().mr(SUB_ROW.iconGap).child(pic))))
    .child(
      div()
        .flex_1()
        .truncate()
        .text_color(on ? t.foreground : t.muted)
        .child(kid.name || kid.template || kid.program?.name || kid.address),
    )
    .child(statusOrb(t, status, compact, `row-${kid.address}`));
}
