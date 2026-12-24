// The terminals of the project in focus, under its agents: a header that opens a new one, and a row per terminal.
import { div, svg, type Element } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { TYPE_SCALE } from "@herdr-ade/look";
import type { TerminalRow } from "#ui/agents/model.ts";
import { programIcon, type Scene } from "#ui/agents/view/scene.ts";
import { HAIRLINE, PANEL, TERMINALS, chromeIcon } from "#ui/agents/view/tokens.ts";

/**
 * The button at the end of a list's header that starts a new one.
 *
 * @param {Scene} scene - What the list draws from.
 * @param {string} id - The button's id.
 * @param {string} tip - Its tooltip.
 * @param {() => void} action - What a click does.
 * @returns {Element} The button.
 */
export const addButton = (scene: Scene, id: string, tip: string, action: () => void): Element =>
  div()
    .id(id)
    .flex_none()
    .text_color(scene.t.dim)
    .cursor_pointer()
    .hover((s) => s.text_color(scene.t.foreground))
    .on_click(action)
    .tooltip(tip)
    .child(svg(chromeIcon("plus")).size(PANEL.sortIcon));

/** A terminal's row: what it runs, its name and whether it is running; a click shows its pane. */
function terminalRow(scene: Scene, row: TerminalRow): Element {
  const { t, dispatch } = scene;
  const color = row.focused ? t.foreground : t.muted;
  const icon =
    programIcon(row.program, TERMINALS.icon, color) ??
    svg(chromeIcon("terminal")).size(TERMINALS.icon).flex_none().text_color(color);
  return h_flex()
    .id(`term-${row.pane}`)
    .h(TERMINALS.rowHeight)
    .px(TERMINALS.rowPadX)
    .gap(TERMINALS.rowGap)
    .flex_none()
    .items_center()
    .rounded(TERMINALS.rowRadius)
    .text_size(TYPE_SCALE.row)
    .text_color(color)
    .when(row.focused, (el) => el.bg(t.selected))
    .hover((s) => s.bg(t.hover))
    .cursor_pointer()
    .on_click(() => dispatch({ type: "focusPane", pane: row.pane }))
    .child(icon)
    .child(div().flex_1().min_w(0).truncate().child(row.title))
    .child(
      div()
        .flex_none()
        .text_size(TYPE_SCALE.small)
        .text_color(t.dim)
        .child(row.running ? "running" : "idle"),
    );
}

/**
 * The terminals of the project: never taller than a few rows, so the agents above keep their place.
 *
 * @param {Scene} scene - What the list draws from.
 * @returns {Element} The header with its count, and the rows.
 */
export function terminalsSection(scene: Scene): Element {
  const { t, dispatch, derived } = scene;
  const header = h_flex()
    .h(TERMINALS.headerHeight)
    .px(PANEL.titlePadX)
    .gap(PANEL.titleGap)
    .flex_none()
    .items_center()
    .text_size(TYPE_SCALE.body)
    .text_color(t.dim)
    .child(div().font_medium().child("Terminals"))
    .child(String(derived.terminals.length))
    .child(div().flex_1())
    .child(addButton(scene, "term-new", "New terminal", () => dispatch({ type: "newTerminal" })));
  const rows = v_flex()
    .id("term-list")
    .max_h(TERMINALS.rowHeight * TERMINALS.shownRows)
    .px(PANEL.listPadX)
    .overflow_y_scroll()
    .children(derived.terminals.map((row) => terminalRow(scene, row)));
  return v_flex()
    .flex_none()
    .pb(TERMINALS.padBottom)
    .border_t(HAIRLINE)
    .border_color(t.border)
    .children(derived.terminals.length === 0 ? [header] : [header, rows]);
}
