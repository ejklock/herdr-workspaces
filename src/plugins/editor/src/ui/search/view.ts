// The search panel drawn from its model: the query with its switches, the replace controls when they are open, the include and
// exclude fields, the summary line and the results. Builds elements only.
import { div } from "gpui-kit";
import type { Element } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { themeHexColors } from "@herdr-ade/look";
import type { ViewCtx } from "@herdr-ade/view-program";
import { rowsOf, type OptionName, type SearchModel, type SearchMsg } from "./model.ts";
import { foldArrow, inputBox, toggle, type Colors } from "./view/controls.ts";
import type { SearchHandles } from "./view/handles.ts";
import { replaceControls } from "./view/replace.ts";
import { results } from "./view/results.ts";

type Ctx = ViewCtx<SearchMsg, SearchHandles>;

/** The three switches beside the query: what each is called, what it says and which option it turns. */
const OPTIONS: readonly { id: string; label: string; title: string; option: OptionName }[] = [
  { id: "search-case", label: "Aa", title: "Match case", option: "matchCase" },
  { id: "search-word", label: "ab", title: "Match whole word", option: "wholeWord" },
  { id: "search-regex", label: ".*", title: "Use regular expression", option: "regex" },
];

/** The line under the fields: a note when there is one, else what the search is doing or came to. */
function lineOf(model: SearchModel): string | undefined {
  return model.note ?? (model.searching && model.outcome === undefined ? "Searching…" : model.summary);
}

/** The query field with its three switches. */
function queryLine(model: SearchModel, ctx: Ctx, t: Colors): Element {
  return h_flex()
    .gap(4)
    .items_center()
    .child(inputBox("search-query", ctx.handles.elements.query(), t))
    .children(
      OPTIONS.map(({ id, label, title, option }) =>
        toggle(id, label, title, model[option], (on) => ctx.dispatch({ type: "optionToggled", option, on }), t),
      ),
    );
}

/** The title and the toggle that opens the replace controls. */
function titleLine(model: SearchModel, ctx: Ctx, t: Colors): Element {
  return h_flex()
    .items_center()
    .justify_between()
    .child(div().font_semibold().child("Search"))
    .child(
      toggle(
        "search-replace-toggle",
        foldArrow(!model.replaceOpen, model.replaceOpen ? t["solid_foreground"]! : t["muted"]!),
        "Toggle Replace",
        model.replaceOpen,
        (open) => ctx.dispatch({ type: "replaceToggled", open }),
        t,
      ),
    );
}

/**
 * The panel drawn from its model.
 *
 * @param {SearchModel} model - What the panel shows.
 * @param {Ctx} ctx - How to send a message and the fields and frame the view keeps.
 * @returns {Element} The panel.
 */
export function view(model: SearchModel, ctx: Ctx): Element {
  const t = themeHexColors(model.theme);
  const rows = rowsOf(model);
  const totals = model.rows.totals();
  const selectedKind = model.selectedKey === undefined ? undefined : model.rows.rowKind(model.selectedKey);
  const summary = lineOf(model);
  return v_flex()
    .id("search")
    .size_full()
    .min_h(0)
    .rounded(10)
    .overflow_hidden()
    .bg(t["background"]!)
    .border_1()
    .border_color(t["border"]!)
    .text_color(t["foreground"]!)
    .text_size(13)
    .track_focus(ctx.handles.frame)
    .child(
      v_flex()
        .flex_none()
        .p(8)
        .gap(6)
        .child(titleLine(model, ctx, t))
        .child(queryLine(model, ctx, t))
        .when(model.replaceOpen, (el) =>
          el.child(
            replaceControls(
              { model, field: ctx.handles.elements.replace(), totals, selectedKind, dispatch: ctx.dispatch },
              t,
            ),
          ),
        )
        .child(h_flex().child(inputBox("search-include", ctx.handles.elements.include(), t)))
        .child(h_flex().child(inputBox("search-exclude", ctx.handles.elements.exclude(), t)))
        .when(summary !== undefined, (el) =>
          el.child(
            div()
              .id("search-summary")
              .text_size(11)
              .text_color(t["muted"]!)
              .child(summary ?? ""),
          ),
        ),
    )
    .child(
      results(
        rows,
        model.selectedKey,
        {
          clicked: (key) => ctx.dispatch({ type: "rowClicked", key }),
          secondaryClicked: (key) => ctx.dispatch({ type: "rowSecondaryClicked", key }),
        },
        t,
      ),
    );
}
