// The search panel drawn from its model: the query with its switches, the replace controls when they are open, the include and
// exclude fields, the summary line and the results. Builds elements only.
import { div } from "gpui-kit";
import type { Element } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { themeHexColors } from "@herdr-ade/look";
import type { ViewCtx } from "@herdr-ade/view-program";
import { rowsOf, type OptionName, type SearchModel, type SearchMsg } from "./model.ts";
import { inputBox, toggle, type Colors } from "./view/controls.ts";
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
const queryBox = (model: SearchModel, ctx: Ctx, t: Colors): Element =>
  inputBox(
    {
      id: "search-query",
      field: ctx.handles.elements.query(),
      focused: model.focused === "query",
      switches: OPTIONS.map(({ id, label, title, option }) =>
        toggle(id, label, title, model[option], (on) => ctx.dispatch({ type: "optionToggled", option, on }), t),
      ),
    },
    t,
  );

/** A field that narrows the files searched. */
const globBox = (name: "include" | "exclude", model: SearchModel, ctx: Ctx, t: Colors): Element =>
  inputBox({ id: `search-${name}`, field: ctx.handles.elements[name](), focused: model.focused === name }, t);

/** The title bar, as the Files view has it: the title, the folder searched and the toggle that opens the replace controls. */
function titleBar(model: SearchModel, ctx: Ctx, t: Colors): Element {
  return h_flex()
    .h(42)
    .flex_none()
    .pl(14)
    .pr(8)
    .gap(8)
    .items_center()
    .border_b(1)
    .border_color(t["border"]!)
    .child(div().font_semibold().child("Search"))
    .child(
      div()
        .id("search-folder")
        .flex_1()
        .min_w(0)
        .truncate()
        .text_right()
        .text_size(12)
        .text_color(t["dim"]!)
        .child(model.place?.root.split(/[\\/]/).pop() ?? ""),
    )
    .child(
      toggle(
        "search-replace-toggle",
        "Replace",
        "Toggle Replace",
        model.replaceOpen,
        (open) => ctx.dispatch({ type: "replaceToggled", open }),
        t,
      )
        .h(24)
        .px(8)
        .when(!model.replaceOpen, (el) => el.bg(t["raised"]!).text_color(t["foreground"]!)),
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
    .child(titleBar(model, ctx, t))
    .child(
      v_flex()
        .flex_none()
        .p(10)
        .gap(6)
        .child(queryBox(model, ctx, t))
        .when(model.replaceOpen, (el) =>
          el.child(
            replaceControls(
              { model, field: ctx.handles.elements.replace(), totals, selectedKind, dispatch: ctx.dispatch },
              t,
            ),
          ),
        )
        .child(globBox("include", model, ctx, t))
        .child(globBox("exclude", model, ctx, t))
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
