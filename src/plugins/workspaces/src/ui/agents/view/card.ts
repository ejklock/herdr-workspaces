// An agent's card in the chosen style (the task card or the activity card), its fold control, and its row in the rail.

import { div, svg, type Element } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import {
  TASK_CARD,
  TYPE_SCALE,
  badgeFill,
  statusLook,
  titleCharactersPerLine,
  withAlpha,
  STATUS_DOT,
  STATUS_PILL_TINT,
  WORKING_DOT_BRIGHTENS,
  WORKING_DOT_DIMS,
  type Color,
} from "@herdr-ade/look";
import { cardFooter, cardTarget, cardTitle, clampTitle, elapsedText, liveLine, monogram } from "#kernel/card.ts";
import { RANK, type AgentFact, type Sub } from "#ui/agents/model.ts";
import { kidStatus } from "#ui/agents/listing.ts";
import { cardActions, pinButton } from "#ui/agents/view/actions.ts";
import { liveMark, statusOrb } from "#ui/agents/view/orb.ts";
import { inMono, programIcon, sinceOf, tone, type Scene } from "#ui/agents/view/scene.ts";
import {
  ACTIVITY_CARD,
  BADGE,
  FOLD_BUTTON,
  HAIRLINE,
  RAIL_ROW,
  TASK_CARD_RADIUS,
  TASK_LINE,
  TASK_TITLE,
  chromeIcon,
} from "#ui/agents/view/tokens.ts";

/** What a card says, worked out for one agent. */
type CardData = {
  title: string;
  live: string;
  branch: string | null | undefined;
  elapsed: string;
  fill: Color;
  subs: readonly Sub[];
  chat: boolean;
  isPinned: boolean;
};

/** The fold chevron; folded, the count too, colored by the most urgent sub-agent. */
function foldButton(scene: Scene, agent: AgentFact, subs: readonly Sub[]): Element {
  const { t, dispatch } = scene;
  const top = subs
    .map((s) => kidStatus(s.t, scene.derived.listed))
    .reduce<string | undefined>((m, s) => ((RANK[s] ?? 0) > (RANK[m ?? ""] ?? 0) ? s : m), undefined);
  const open = !scene.folded.has(agent.address);
  return div()
    .id(`fold-${agent.address}`)
    .h(FOLD_BUTTON.height)
    .px(FOLD_BUTTON.padX)
    .gap(FOLD_BUTTON.gap)
    .flex()
    .items_center()
    .rounded(FOLD_BUTTON.radius)
    .text_size(TYPE_SCALE.small)
    .text_color(open ? t.dim : tone(t, top, t.dim))
    .cursor_pointer()
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .on_click((_e, cx) => {
      cx.stop_propagation();
      dispatch({ type: "toggleFold", key: agent.address });
    })
    .child(
      svg(chromeIcon(`chevron-${open ? "down" : "right"}`))
        .size(FOLD_BUTTON.iconSize)
        .flex_none(),
    )
    .when(!open, (el) => el.child(String(subs.length)));
}

/** The program's icon; with sub-agents, clicking it folds them. */
function iconCell(scene: Scene, agent: AgentFact, pic: Element, subs: readonly Sub[]): Element {
  return div()
    .id(`agent-fold-${agent.address}`)
    .flex_none()
    .when(subs.length > 0, (el) =>
      el.on_click((_e, cx) => {
        cx.stop_propagation();
        scene.dispatch({ type: "toggleFold", key: agent.address });
      }),
    )
    .child(pic);
}

/** What both card styles share: the focus highlight over the card's resting background, hover tracking (for the actions) and the click that focuses the agent. */
function cardFrame(scene: Scene, agent: AgentFact, base: Element, resting: Color | undefined): Element {
  const { t, dispatch } = scene;
  const background = agent.focused ? t.selected : resting;
  const framed = base.id(`ag-${agent.address}`).flex_none();
  return (background === undefined ? framed : framed.bg(background))
    .cursor_pointer()
    .hover((s) => s.bg(t.hover))
    .on_hover((on) => dispatch({ type: "hover", address: agent.address, on }))
    .on_click(() => {
      const target = cardTarget(agent);
      dispatch(
        target.kind === "peek" ? { type: "peek", terminal: agent.address } : { type: "focusAgent", pane: target.pane },
      );
    });
}

/**
 * The task card's live line: the status mark, the live text (in the status color while the agent waits for the person),
 * the agent's logo (its monogram when the program has no icon; a click folds the sub-agents), the fold, the pin and the
 * time in its box, wider only for a time over an hour, which the actions replace while the pointer is over the card.
 */
function taskLiveRow(scene: Scene, agent: AgentFact, card: CardData, color: Color): Element {
  const { t, dispatch } = scene;
  const { live, elapsed, subs, isPinned } = card;
  const hovered = scene.hovered === agent.address && cardTarget(agent).kind === "pane";
  const pic =
    programIcon(agent.program, TASK_LINE.iconSize, t.dim) ??
    div().text_size(TYPE_SCALE.programMonogram).font_bold().text_color(t.dim).child(monogram(agent.program?.name));
  return h_flex()
    .h(TASK_LINE.height)
    .gap(TASK_LINE.gap)
    .items_center()
    .min_w(0)
    .child(liveMark(t, agent, color))
    .child(
      div()
        .flex_1()
        .min_w(0)
        .truncate()
        .text_size(TYPE_SCALE.body)
        .text_color(agent.status === "blocked" ? color : t.muted)
        .child(live),
    )
    .child(iconCell(scene, agent, pic, subs))
    .when(subs.length > 0, (el) => el.child(foldButton(scene, agent, subs)))
    .when(!hovered && isPinned, (el) =>
      el.child(svg(chromeIcon("pin")).size(TASK_LINE.iconSize).flex_none().text_color(t.dim)),
    )
    .when(!hovered && Boolean(elapsed), (el) =>
      el.child(
        inMono(
          scene,
          div()
            .min_w(TASK_CARD.timeWidth)
            .flex_none()
            .whitespace_nowrap()
            .text_right()
            .text_size(TYPE_SCALE.small)
            .text_color(color)
            .child(elapsed),
        ),
      ),
    )
    .when(hovered, (el) => el.child(cardActions(t, agent, card, dispatch)));
}

/** The badge that carries a space's initials. */
function spaceBadge(fill: Color, name: string): Element {
  return h_flex()
    .size(BADGE.size)
    .flex_none()
    .rounded(BADGE.radius)
    .bg(fill)
    .items_center()
    .justify_center()
    .text_size(TYPE_SCALE.badgeOnCard)
    .font_bold()
    .text_color(BADGE.textColor)
    .child(monogram(name));
}

/** The tag with the agent's machine on the task card: an icon and a name that is cut when it is long. */
function machineTag(machine: { icon: string; name: string }): Element {
  return h_flex()
    .flex_none()
    .max_w(TASK_LINE.tagMaxWidth)
    .gap(TASK_LINE.tagGap)
    .items_center()
    .child(svg(chromeIcon(machine.icon)).size(TASK_LINE.tagIcon).flex_none())
    .child(div().min_w(0).truncate().child(machine.name));
}

/** The line a checkout has to itself, under the badge and the name of its space: the branch icon and as much of the text as fits the card. */
function checkoutLine(text: string, gap: number): Element {
  return h_flex()
    .h(TASK_LINE.height)
    .gap(gap)
    .items_center()
    .min_w(0)
    .flex_none()
    .child(
      h_flex()
        .w(BADGE.size)
        .flex_none()
        .justify_center()
        .child(svg(chromeIcon("git-branch")).size(TASK_LINE.tagIcon).flex_none()),
    )
    .child(div().flex_1().min_w(0).truncate().child(text));
}

/**
 * What tells a card's checkout from the others in a project's own list: its branch, else the name of a space that is not the one
 * in focus; empty when there is nothing to tell.
 */
const checkoutOf = (scene: Scene, agent: AgentFact, branch: string | null | undefined): string =>
  branch || (agent.space === scene.project ? "" : agent.space_name);

/** The task card's line with the space's badge and name and the machine. */
function taskWhereRow(agent: AgentFact, card: CardData): Element {
  return h_flex()
    .h(TASK_LINE.height)
    .gap(TASK_LINE.gap)
    .items_center()
    .min_w(0)
    .child(spaceBadge(card.fill, agent.space_name))
    .child(
      div()
        .flex_1()
        .min_w(0)
        .truncate()
        .child(agent.space_name || ""),
    )
    .child(machineTag(cardFooter(agent.address, card.branch).machine));
}

/** A line of the task card that says where the agent works, in the terminal's monospaced face. */
const whereText = (scene: Scene, line: Element): Element =>
  inMono(scene, line.text_size(TYPE_SCALE.small).text_color(scene.t.muted));

/**
 * The task style, with no status icon. The task's title leads, on up to two lines across the whole card (the program's
 * name once when no title is left); then the live line, the space and machine, and the branch when there is one. In a
 * project's own list the header names the space and the status bar its machine, so its cards say only the checkout. It
 * shows what the activity card shows, laid out otherwise.
 */
function taskCard(scene: Scene, agent: AgentFact, card: CardData): Element {
  const { t } = scene;
  const color = tone(t, statusLook(agent.status).color, t.muted);
  const perLine = titleCharactersPerLine(scene.layout.sidebarWidth);
  const checkout = scene.inProject
    ? checkoutOf(scene, agent, card.branch)
    : (cardFooter(agent.address, card.branch).branch ?? "");
  const heading = div()
    .w_full()
    .max_h(TASK_TITLE.maxHeight)
    .overflow_hidden()
    .text_size(TYPE_SCALE.title)
    .line_height(TASK_TITLE.lineHeight)
    .font_semibold()
    .text_color(agent.status === "idle" && !agent.focused ? t.muted : t.foreground)
    .child(clampTitle(card.title || agent.program?.name || "", perLine));
  return cardFrame(
    scene,
    agent,
    v_flex()
      .px(TASK_CARD.padX)
      .py(TASK_CARD.padY)
      .my(TASK_CARD.marginY)
      .gap(TASK_CARD.lineGap)
      .rounded(TASK_CARD_RADIUS),
    undefined,
  )
    .child(heading)
    .child(taskLiveRow(scene, agent, card, color))
    .when(!scene.inProject, (el) => el.child(whereText(scene, taskWhereRow(agent, card))))
    .when(checkout !== "", (el) => el.child(whereText(scene, checkoutLine(checkout, TASK_LINE.gap))));
}

/**
 * The activity card's bar: while the agent works its thirds light up in turns, as the task card's dots do. Each is a box with
 * a background and nothing in it, which Herdr can fade without drawing the sidebar again; one that moves is not.
 */
function activityBar(scene: Scene, agent: AgentFact, color: Color): Element {
  const { t } = scene;
  return h_flex()
    .gap(0)
    .w_full()
    .h(ACTIVITY_CARD.barHeight)
    .flex_none()
    .rounded_full()
    .overflow_hidden()
    .bg(t.border)
    .when(agent.status === "working", (el) =>
      el.children(
        Array.from({ length: 3 }, (_, i) =>
          div()
            .id(`ag-bar-${agent.address}-${i}`)
            .flex_1()
            .h_full()
            .bg(color)
            .loop("opacity", i === 1 ? WORKING_DOT_DIMS : WORKING_DOT_BRIGHTENS),
        ),
      ),
    );
}

/** The activity card's footer: the space's badge and name, the time and the machine (the pin while the pointer is over the card). */
function activityFooter(scene: Scene, agent: AgentFact, card: CardData, color: Color): Element {
  const { t, dispatch } = scene;
  const { branch, elapsed, fill, isPinned } = card;
  const { machine } = cardFooter(agent.address, branch);
  const over = scene.hovered === agent.address;
  const reachesPane = cardTarget(agent).kind === "pane";
  return h_flex()
    .h(ACTIVITY_CARD.footerHeight)
    .gap(ACTIVITY_CARD.footerGap)
    .items_center()
    .flex_none()
    .text_size(TYPE_SCALE.small)
    .text_color(t.dim)
    .child(
      h_flex()
        .flex_1()
        .min_w(0)
        .gap(ACTIVITY_CARD.footerLeftGap)
        .items_center()
        .child(spaceBadge(fill, agent.space_name))
        .child(
          div()
            .min_w(0)
            .truncate()
            .child(agent.space_name || agent.program?.name || ""),
        ),
    )
    .when(Boolean(elapsed), (el) => el.child(div().flex_none().text_color(color).child(elapsed)))
    .child(
      h_flex()
        .flex_none()
        .max_w(ACTIVITY_CARD.machineMaxWidth)
        .gap(ACTIVITY_CARD.footerTagGap)
        .items_center()
        .child(svg(chromeIcon(machine.icon)).size(ACTIVITY_CARD.footerIcon).flex_none())
        .child(div().min_w(0).truncate().child(machine.name)),
    )
    .when(over && reachesPane, (el) => el.child(pinButton(t, agent, isPinned, dispatch)))
    .when(!over && isPinned, (el) =>
      el.child(svg(chromeIcon("pin")).size(ACTIVITY_CARD.footerIcon).flex_none().text_color(t.dim)),
    );
}

/** The activity style: a card in soft relief. Header: logo, title, status in a pill. A monospace well with the live line. Footer, the branch on its own line when there is one, and a thin bar at the bottom that runs while the agent works. */
function activityCard(scene: Scene, agent: AgentFact, card: CardData): Element {
  const { t } = scene;
  const { title, live, subs } = card;
  const branch = cardFooter(agent.address, card.branch).branch ?? "";
  const look = statusLook(agent.status);
  const color = tone(t, look.color, t.muted);
  const pic = programIcon(agent.program, ACTIVITY_CARD.logoSize, t.foreground);
  const pill = h_flex()
    .flex_none()
    .h(ACTIVITY_CARD.pillHeight)
    .px(ACTIVITY_CARD.pillPadX)
    .gap(ACTIVITY_CARD.pillGap)
    .rounded_full()
    .items_center()
    .bg(withAlpha(color, STATUS_PILL_TINT))
    .text_size(TYPE_SCALE.pill)
    .font_semibold()
    .text_color(color)
    .child(div().size(STATUS_DOT.size).flex_none().rounded_full().bg(color))
    .child(look.label);
  const well = h_flex()
    .w_full()
    .h(ACTIVITY_CARD.wellHeight)
    .px(ACTIVITY_CARD.wellPadX)
    .flex_none()
    .items_center()
    .rounded(ACTIVITY_CARD.wellRadius)
    .bg(t.chrome)
    .text_size(TYPE_SCALE.body)
    .text_color(t.muted)
    .when(scene.fontFamily !== "", (el) => el.font_family(scene.fontFamily))
    .child(div().min_w(0).truncate().child(live));
  return cardFrame(
    scene,
    agent,
    v_flex()
      .mt(ACTIVITY_CARD.marginY)
      .mb(ACTIVITY_CARD.marginY)
      .h(ACTIVITY_CARD.height + (branch === "" ? 0 : ACTIVITY_CARD.branchGap + TASK_LINE.height))
      .p(ACTIVITY_CARD.pad)
      .gap(ACTIVITY_CARD.gap)
      .rounded(ACTIVITY_CARD.radius)
      .border(HAIRLINE)
      .border_color(t.border),
    t.raised,
  )
    .child(
      h_flex()
        .h(ACTIVITY_CARD.headerHeight)
        .gap(ACTIVITY_CARD.headerGap)
        .items_center()
        .flex_none()
        .when(pic !== undefined, (el) => (pic === undefined ? el : el.child(iconCell(scene, agent, pic, subs))))
        .child(
          div()
            .flex_1()
            .min_w(0)
            .truncate()
            .text_size(TYPE_SCALE.base)
            .font_medium()
            .text_color(agent.status === "idle" && !agent.focused ? t.muted : t.foreground)
            .child(title),
        )
        .when(subs.length > 0, (el) => el.child(foldButton(scene, agent, subs)))
        .child(pill),
    )
    .child(well)
    .child(
      v_flex()
        .flex_none()
        .gap(ACTIVITY_CARD.branchGap)
        .child(activityFooter(scene, agent, card, color))
        .when(branch !== "", (el) =>
          el.child(checkoutLine(branch, ACTIVITY_CARD.footerLeftGap).text_size(TYPE_SCALE.small).text_color(t.dim)),
        ),
    )
    .child(activityBar(scene, agent, color));
}

/**
 * The agent as a card in the chosen style.
 *
 * @param {Scene} scene - What the list draws from.
 * @param {AgentFact} agent - The agent.
 * @param {readonly Sub[]} subs - Its live sub-agents.
 * @returns {Element} The card.
 */
export function agentCard(scene: Scene, agent: AgentFact, subs: readonly Sub[]): Element {
  const { t, layout, derived } = scene;
  const title = cardTitle(derived.detail.get(agent.address), agent.title, agent.program?.name);
  const card: CardData = {
    title,
    live: liveLine(agent.title, derived.detail.get(agent.address), agent.status, title, agent.program?.name),
    branch: agent.pane === null ? undefined : derived.branches.get(agent.pane),
    elapsed: elapsedText(sinceOf(scene, agent), scene.now),
    // The fill is a stored #rrggbb or a theme color, which the theme names as #rrggbb.
    fill: badgeFill(layout.spaceColors[agent.space], t) as Color,
    subs,
    chat: layout.chat,
    isPinned: scene.pins.includes(agent.address),
  };
  return layout.cardStyle === "activity" ? activityCard(scene, agent, card) : taskCard(scene, agent, card);
}

/** The agent's row in the rail: its number and its status mark. */
export function railRow(scene: Scene, agent: AgentFact, index: number): Element {
  const { t, dispatch } = scene;
  return h_flex()
    .id(`ag-${agent.address}`)
    .h(RAIL_ROW.height)
    .px(RAIL_ROW.padX)
    .flex_none()
    .items_center()
    .gap(RAIL_ROW.gap)
    .hover((s) => s.bg(t.hover))
    .on_click(() => {
      if (agent.pane !== null) dispatch({ type: "focusPane", pane: agent.pane });
    })
    .child(
      div()
        .flex_1()
        .min_w(0)
        .whitespace_nowrap()
        .text_right()
        .text_color(t.muted)
        .child(String(index + 1)),
    )
    .child(
      h_flex()
        .w(RAIL_ROW.markWidth)
        .flex_none()
        .items_center()
        .justify_center()
        .child(statusOrb(t, agent.status, true, `rail-${agent.address}`)),
    );
}
