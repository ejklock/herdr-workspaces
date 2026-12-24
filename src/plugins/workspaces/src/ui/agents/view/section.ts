// The agents section: its title row, its list of groups and cards, and the foot that collapses the sidebar into the rail.

import { div, svg, type Element } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { TYPE_SCALE } from "@herdr-ade/look";
import { CARD_STYLES, isAgentTerminal } from "#kernel/card.ts";
import { RANK, SORTS, type AgentFact, type Group } from "#ui/agents/model.ts";
import { agentCard, railRow } from "#ui/agents/view/card.ts";
import { statusOrb } from "#ui/agents/view/orb.ts";
import { tone, type Scene } from "#ui/agents/view/scene.ts";
import { kidCard, subRow } from "#ui/agents/view/subagents.ts";
import { EMPTY_TEXT, GROUP_HEADER, HAIRLINE, NO_PROJECT_AGENTS, PANEL, chromeIcon } from "#ui/agents/view/tokens.ts";

/** What the sort button says, and the icon it shows. */
export const sortEntry = (id: string): (typeof SORTS)[number] => SORTS.find((s) => s.id === id) ?? SORTS[0];

/** The label of the card style that is chosen. */
export const cardStyleLabel = (id: string): string =>
  (CARD_STYLES.find((s) => s.id === id) ?? CARD_STYLES[0])?.label ?? "";

/** A group's header; it folds the group. Folded, it says how many and the most urgent state. */
function groupHeader(scene: Scene, group: Group): Element {
  const { t, dispatch } = scene;
  const byPriority = scene.sort === "priority";
  const open = !scene.folded.has(group.id);
  const top = group.members.reduce<string | undefined>(
    (m, a) => ((RANK[a.status] ?? 0) > (RANK[m ?? ""] ?? 0) ? a.status : m),
    undefined,
  );
  return h_flex()
    .id(group.id)
    .px(GROUP_HEADER.padX)
    .pt(GROUP_HEADER.padTop)
    .h(GROUP_HEADER.height)
    .flex_none()
    .gap(GROUP_HEADER.gap)
    .items_center()
    .text_size(TYPE_SCALE.small)
    .font_medium()
    .cursor_pointer()
    .hover((s) => s.text_color(t.foreground))
    .on_click(() => dispatch({ type: "toggleFold", key: group.id }))
    .child(
      div()
        .truncate()
        .text_color(tone(t, group.status, t.dim))
        .child(group.label),
    )
    .when(byPriority || !open, (el) => el.child(div().text_color(t.dim).child(String(group.members.length))))
    .child(div().flex_1())
    .when(!open, (el) =>
      el
        .when(!byPriority && top !== undefined && top !== "idle", (el2) =>
          el2.child(statusOrb(t, top, true, `group-${group.id}`)),
        )
        .child(svg(chromeIcon("chevron-right")).size(GROUP_HEADER.chevron).flex_none().text_color(t.dim)),
    );
}

/** An agent's row: its card, or its number in the rail, and under it its sub-agents unless they are folded. */
function agentRows(scene: Scene, agent: AgentFact, index: number): Element[] {
  const collapsed = scene.layout.collapsed;
  const subs = collapsed ? [] : (scene.derived.subs.get(agent.address) ?? []);
  const row = collapsed ? railRow(scene, agent, index) : agentCard(scene, agent, subs);
  if (scene.folded.has(agent.address)) return [row];
  return [
    row,
    ...subs.map((s) => (isAgentTerminal(s.t) ? kidCard(scene, s, agent) : subRow(scene, s, scene.sort === "priority"))),
  ];
}

/** The rows of the list: each group's header (none for a space's group, whose cards name the space), then its agents with their sub-agents. */
function listRows(scene: Scene): Element[] {
  const { derived, layout } = scene;
  if (layout.collapsed) return derived.list.flatMap((a, i) => agentRows(scene, a, i));
  return derived.groups.flatMap((g) =>
    g.id.startsWith("sp-")
      ? g.members.flatMap((a, i) => agentRows(scene, a, i))
      : [groupHeader(scene, g), ...(scene.folded.has(g.id) ? [] : g.members.flatMap((a, i) => agentRows(scene, a, i)))],
  );
}

/** The button that opens the menu of the sort and the card style. */
function sortButton(scene: Scene): Element {
  const { t, dispatch } = scene;
  const sort = sortEntry(scene.sort);
  return div()
    .id("ag-sort")
    .text_size(TYPE_SCALE.small)
    .text_color(t.dim)
    .hover((s) => s.text_color(t.foreground))
    .on_click(() => dispatch({ type: "openSortMenu" }))
    .tooltip(`Sort agents: ${sort.label}. Card style: ${cardStyleLabel(scene.layout.cardStyle)}`)
    .child(svg(chromeIcon(sort.icon)).size(PANEL.sortIcon));
}

/** The button that opens Herdr's menu of what a new tab runs. */
const newAgentButton = ({ t, dispatch }: Scene): Element =>
  div()
    .id("ag-new")
    .flex_none()
    .text_color(t.dim)
    .cursor_pointer()
    .hover((s) => s.text_color(t.foreground))
    .on_click(() => dispatch({ type: "newAgent" }))
    .tooltip("New agent")
    .child(svg(chromeIcon("plus")).size(PANEL.sortIcon));

/** The title row: "Agents" with how many the project in focus has, the sort button and, for a project, the one that starts an agent. */
function titleRow(scene: Scene): Element {
  const { t } = scene;
  return h_flex()
    .px(PANEL.titlePadX)
    .h(PANEL.titleHeight)
    .pt(PANEL.titlePadTop)
    .pb(PANEL.titlePadBottom)
    .flex_none()
    .items_center()
    .justify_between()
    .child(
      h_flex()
        .gap(PANEL.titleGap)
        .text_size(TYPE_SCALE.body)
        .text_color(t.dim)
        .child(div().font_medium().child("Agents"))
        .when(scene.inProject, (el) => el.child(String(scene.derived.list.length))),
    )
    .child(
      h_flex()
        .gap(PANEL.titleButtonGap)
        .items_center()
        .child(sortButton(scene))
        .when(scene.inProject, (el) => el.child(newAgentButton(scene))),
    );
}

/**
 * The agents section.
 *
 * @param {Scene} scene - What the list draws from.
 * @returns {Element} The section: the title row, the list and the foot.
 */
export function agentsSection(scene: Scene): Element {
  const { t, dispatch } = scene;
  const collapsed = scene.layout.collapsed;
  const list = v_flex()
    .id("ag-list")
    .flex_1()
    .min_h(0)
    .px(collapsed ? 0 : PANEL.listPadX)
    .overflow_y_scrollbar()
    .mode("always")
    .children(listRows(scene));
  const foot = h_flex()
    .h(PANEL.footHeight)
    .px(PANEL.footPadX)
    .items_center()
    .justify_end()
    .when(collapsed, (el) => el.justify_center().px(0))
    .child(
      div()
        .id("collapse")
        .text_size(TYPE_SCALE.base)
        .text_color(t.dim)
        .hover((s) => s.text_color(t.foreground))
        .on_click(() => dispatch({ type: "toggleSidebar" }))
        .child(collapsed ? "»" : ""),
    );
  const empty = div()
    .px(PANEL.emptyPadX)
    .text_size(TYPE_SCALE.row)
    .text_color(t.dim)
    .child(scene.inProject ? NO_PROJECT_AGENTS : EMPTY_TEXT);
  // The title row and the empty text are part of the list's frame only while the cards are drawn, not the rail.
  const parts = collapsed
    ? [list, foot]
    : [
        titleRow(scene),
        ...(scene.derived.list.length === 0 ? [empty] : []),
        list,
        // The foot holds the rail's control alone, so a project's list has its height.
        ...(scene.inProject ? [] : [foot]),
      ];
  return v_flex()
    .size_full()
    .min_h(0)
    .bg(t.chrome)
    .border_t(HAIRLINE)
    .border_color(t.border)
    .text_size(TYPE_SCALE.base)
    .children(parts);
}
