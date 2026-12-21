// The popup of the agents section: how the list is sorted, and the cards' style, whose row opens Settings > Look where it
// is chosen (a mod reads the layout's options but cannot write them).

import { div, svg, type Element } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { TYPE_SCALE } from "@herdr-ade/look";
import { SORTS, type Model, type Theme } from "#ui/agents/model.ts";
import type { Dispatch } from "#ui/agents/view/scene.ts";
import { cardStyleLabel } from "#ui/agents/view/section.ts";
import { HAIRLINE, MENU, chromeIcon } from "#ui/agents/view/tokens.ts";

function heading(t: Theme, text: string): Element {
  return div()
    .px(MENU.headingPadX)
    .pt(MENU.headingPadTop)
    .pb(MENU.headingPadBottom)
    .text_size(TYPE_SCALE.small)
    .text_color(t.dim)
    .child(text);
}

/** One choice of the menu: its icon when it has one, its label, and a check when it is the current one. */
function row(
  t: Theme,
  id: string,
  label: string,
  iconName: string | undefined,
  on: boolean,
  choose: () => void,
): Element {
  return h_flex()
    .id(id)
    .h(MENU.rowHeight)
    .px(MENU.rowPadX)
    .gap(MENU.rowGap)
    .rounded(MENU.rowRadius)
    .items_center()
    .text_color(t.foreground)
    .hover((el) => el.bg(t.hover))
    .on_click(choose)
    .when(iconName !== undefined, (el) =>
      el.child(
        svg(chromeIcon(iconName ?? ""))
          .size(MENU.iconSize)
          .flex_none()
          .text_color(t.muted),
      ),
    )
    .child(div().flex_1().child(label))
    .when(on, (el) => el.child(svg(chromeIcon("check")).size(MENU.iconSize).flex_none().text_color(t.foreground)));
}

/**
 * The menu.
 *
 * @param {Model} model - The model, which has read the look, the layout and the sort.
 * @param {Dispatch} dispatch - Sends a message to the program.
 * @returns {Element | string} The menu; nothing until the model has read the look and the layout.
 */
export function sortMenu(model: Model, dispatch: Dispatch): Element | string {
  const { look, layout } = model;
  if (look === undefined || layout === undefined) return "";
  const t = look.theme;
  return v_flex()
    .w_full()
    .p(MENU.pad)
    .bg(t.popover)
    .text_size(TYPE_SCALE.menu)
    .child(heading(t, "Sort agents"))
    .children(
      SORTS.map((s) =>
        row(t, `sort-${s.id}`, s.label, s.icon, s.id === model.sort, () => dispatch({ type: "pickSort", id: s.id })),
      ),
    )
    .child(div().h(HAIRLINE).mx(MENU.ruleMarginX).my(MENU.ruleMarginY).bg(t.border))
    .child(heading(t, "Card style"))
    .child(
      row(t, "style-settings", `${cardStyleLabel(layout.cardStyle)} · Settings`, undefined, false, () =>
        dispatch({ type: "openLookSettings" }),
      ),
    );
}
