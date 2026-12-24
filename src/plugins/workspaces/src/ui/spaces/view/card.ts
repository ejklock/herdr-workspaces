// A space's card: two lines, the badge in the space's color, the name and a mark when something in the space needs you;
// then its machine, the folder its first terminal is in now and that folder's branch with ahead/behind. A worktree's card
// sits a little lower, indented under its checkout's. The narrow rail keeps a numbered row.

import { div, svg, type Element } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { badgeFill, type Color } from "@herdr-ade/look";
import { spaceCardFooter } from "#kernel/card.ts";
import type { ListedRow } from "#ui/spaces/listing.ts";
import type { Model, Theme } from "#ui/spaces/model.ts";
import { asColor, paint, when, type Send } from "#ui/spaces/view/draw.ts";

type Footer = ReturnType<typeof spaceCardFooter>;

/** A space speaks up only when something in it needs you. */
const needsYou = (status: string | null): boolean => status === "blocked" || status === "done";

/**
 * The mark a space shows for its status: a dot when something in it needs you, else a quiet one.
 *
 * @param {string | null} status - The space's most urgent agent status.
 * @returns {string} The mark.
 */
export const glyph = (status: string | null): string => (needsYou(status) ? "●" : "·");

/**
 * The color of a status's mark.
 *
 * @param {Theme} theme - The app's named theme colors.
 * @param {string | null} status - The space's most urgent agent status.
 * @returns {string} The theme's color for the status, else its unknown color.
 */
export const tone = (theme: Theme, status: string | null): Color =>
  paint(theme, status !== null && Object.hasOwn(theme, status) ? status : "unknown");

/** Two lines, the badge's and the footer's; a worktree's card a little lower, under its checkout's. */
const rowHeight = (tree: string | null): number => (tree ? 46 : 48);

/** Whether the space's card offers the focus: the pointer is over it, and drags nothing. */
const offersFocus = (model: Model, id: string): boolean => model.hovered === id && model.pressed === null;

/** The button at the card's right that puts the space in focus. The press and the release stay with it: the card selects and drags with them. */
const focusButton = (model: Model, id: string, send: Send): Element =>
  h_flex()
    .id(`space-focus-${id}`)
    .absolute()
    .right(6)
    .top(13)
    .size(22)
    .items_center()
    .justify_center()
    .rounded(6)
    .cursor_pointer()
    .text_color(paint(model.theme, "muted"))
    .bg(paint(model.theme, "selected"))
    .hover((s) => s.text_color(paint(model.theme, "foreground")))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_mouse_up("left", (_e, cx) => cx.stop_propagation())
    .on_click(() => send({ type: "focusAsked", id }))
    .tooltip("Focus on this space")
    .child(svg("mods/workspaces/focus.svg").size(14));

/** A card's first line: the badge (a worktree's indent and branch icon instead), the name, and the mark. */
function cardHead(model: Model, row: ListedRow, foot: Footer): Element {
  const { w, tree } = row;
  const t = model.theme;
  const badge = h_flex()
    .size(18)
    .flex_none()
    .rounded(5)
    .bg(asColor(badgeFill(model.colors[w.id], t)))
    .items_center()
    .justify_center()
    .text_size(9.5)
    .font_bold()
    .text_color("#ffffff")
    .child(foot.badge);
  const lead = tree
    ? h_flex()
        .h(18)
        .gap(9)
        .items_center()
        .pl(22)
        .child(svg("mods/workspace-chrome/branch.svg").size(13).flex_none().text_color(paint(t, "dim")))
    : h_flex().h(18).gap(9).items_center().child(badge);
  const named = lead.child(div().flex_1().min_w(0).truncate().text_color(paint(t, "foreground")).child(w.name));
  return when(named, needsYou(w.status) && !offersFocus(model, w.id), (el) =>
    el.child(div().flex_none().text_color(tone(t, w.status)).child(glyph(w.status))),
  );
}

/** A card's second line: the machine (this computer by its icon alone, its name in the tooltip), the folder and branch in one text that ends in "…" when too long, and the commits ahead and behind its upstream. */
function cardFoot(row: ListedRow, foot: Footer, t: Theme): Element {
  const { w, tree } = row;
  const here = foot.machine.here;
  const machine = when(h_flex().id(`space-machine-${w.id}`).min_w(0).gap(4).items_center(), here, (el) =>
    el.flex_none(),
  );
  const shrinking = when(machine, !here, (el) => el.flex_shrink_1())
    .tooltip(foot.machine.label)
    .child(svg(`mods/workspace-chrome/${foot.machine.icon}.svg`).size(11).flex_none());
  const named = when(shrinking, !here, (el) => el.child(div().min_w(0).truncate().child(foot.machine.label)));
  let line = h_flex()
    .h(16)
    .pl(tree ? 44 : 27)
    .gap(6)
    .items_center()
    .text_size(11)
    .text_color(paint(t, "dim"))
    .child(named);
  line = when(line, foot.place !== "", (el) => el.child(div().min_w(0).flex_shrink_1().truncate().child(foot.place)));
  line = when(line, foot.ahead > 0, (el) =>
    el.child(div().flex_none().text_color(paint(t, "ansi2")).child(`\u2191${foot.ahead}`)),
  );
  return when(line, foot.behind > 0, (el) =>
    el.child(div().flex_none().text_color(paint(t, "ansi1")).child(`\u2193${foot.behind}`)),
  );
}

/**
 * A space's two-line card. Click to switch, right-click for its menu, drag to reorder or onto a group's header or rows to move
 * it into the group.
 *
 * @param {Model} model - The model.
 * @param {ListedRow} row - The row.
 * @param {string | undefined} groupId - The group the row is drawn in; none for the rows in no group.
 * @param {Send} send - Tells the list what the person did.
 * @returns {Element} The card.
 */
export function spaceCard(model: Model, row: ListedRow, groupId: string | undefined, send: Send): Element {
  const { w, i, g, folder, tree, groupSpace } = row;
  const t = model.theme;
  const foot = spaceCardFooter(w, { git: g, machines: model.machines, folder });
  let card = v_flex()
    .relative()
    .id(`space-${w.id}`)
    .px(8)
    .h(rowHeight(tree))
    .flex_none()
    .justify_center()
    .gap(4)
    .rounded(8);
  card = when(card, w.active, (el) => el.bg(paint(t, "selected")));
  card = when(card, !w.active, (el) => el.hover((s) => s.bg(paint(t, "hover"))));
  card = when(card, model.pressed !== null && model.over === i && model.pressed !== i, (el) =>
    el.border_t(2).border_color(paint(t, "accent")),
  );
  card = card
    .on_hover((on) => send({ type: "rowHovered", id: w.id, on }))
    .on_mouse_down("left", () => send({ type: "rowPressed", index: i }))
    .on_mouse_up("left", () => send({ type: "rowReleased", index: i, id: w.id, groupId }))
    .on_mouse_down("right", () => send({ type: "spaceMenuAsked", id: w.id, groupSpace }))
    .child(cardHead(model, row, foot))
    .child(cardFoot(row, foot, t));
  return when(card, offersFocus(model, w.id), (el) => el.child(focusButton(model, w.id, send)));
}

/**
 * A space's row in the narrow rail: its number and its mark.
 *
 * @param {Model} model - The model.
 * @param {ListedRow} row - The row.
 * @param {Send} send - Tells the list what the person did.
 * @returns {Element} The row.
 */
export function compactRow(model: Model, row: ListedRow, send: Send): Element {
  const { w, i } = row;
  const t = model.theme;
  const base = h_flex().id(`space-${w.id}`).h(26).flex_none().justify_center().gap(4);
  return when(base, w.active, (el) => el.bg(paint(t, "raised")))
    .hover((s) => s.bg(paint(t, "hover")))
    .on_click(() => send({ type: "compactRowClicked", id: w.id }))
    .child(
      div()
        .text_color(paint(t, w.active ? "foreground" : "muted"))
        .child(String(i + 1)),
    )
    .child(div().text_color(tone(t, w.status)).child(glyph(w.status)));
}
