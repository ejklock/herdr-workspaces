// The replace controls under the query: the replacement field with its case toggle, the buttons that replace a match, a file or
// everything, and the question asked before everything is replaced. Builds elements only.
import { div } from "gpui-kit";
import type { Element } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { replaceConfirmPrompt } from "#search/replace-run.ts";
import type { ResultCounts } from "#search/panel.ts";
import type { SearchMsg, SearchModel } from "../model.ts";
import { actionButton, inputBox, toggle, type Colors } from "./controls.ts";

/** What the controls are drawn from: the model, the element of the replacement field, the totals of the results and the selected row's kind. */
export type ReplaceView = {
  readonly model: SearchModel;
  readonly field: Element;
  readonly totals: ResultCounts;
  readonly selectedKind: "file" | "match" | undefined;
  readonly dispatch: (msg: SearchMsg) => void;
};

/** The question and its two buttons. */
function question({ model, dispatch }: ReplaceView, t: Colors): Element {
  const canAct = !model.replacing;
  const counts = model.confirm?.counts;
  return v_flex()
    .p(6)
    .gap(6)
    .rounded(6)
    .border_1()
    .border_color(t["border"]!)
    .bg(t["surface"]!)
    .child(
      div()
        .text_size(11)
        .text_color(t["foreground"]!)
        .child(
          counts === undefined
            ? "Counting files…"
            : replaceConfirmPrompt(counts.occurrences, counts.files, model.replace),
        ),
    )
    .child(
      h_flex()
        .gap(6)
        .justify_end()
        .child(
          actionButton(
            {
              id: "replace-cancel",
              label: "Cancel",
              enabled: canAct,
              onClick: () => dispatch({ type: "replaceCancelled" }),
            },
            t,
          ),
        )
        .child(
          actionButton(
            {
              id: "replace-confirm",
              label: "Replace",
              enabled: canAct && counts !== undefined,
              onClick: () => dispatch({ type: "replaceConfirmed" }),
              solid: true,
            },
            t,
          ),
        ),
    );
}

/**
 * The replace controls.
 *
 * @param {ReplaceView} view - What they are drawn from.
 * @param {Colors} t - The theme's colours.
 * @returns {Element} The controls.
 */
export function replaceControls(view: ReplaceView, t: Colors): Element {
  const { model, field, totals, selectedKind, dispatch } = view;
  const canAct = !model.replacing;
  return v_flex()
    .gap(6)
    .child(
      inputBox(
        {
          id: "search-replace",
          field,
          focused: model.focused === "replace",
          switches: [
            toggle(
              "search-preserve-case",
              "AB",
              "Preserve case",
              model.preserveCase,
              (on) => dispatch({ type: "preserveCaseToggled", on }),
              t,
            ),
          ],
        },
        t,
      ),
    )
    .when(totals.occurrences > 0, (el) =>
      el.child(
        h_flex()
          .gap(4)
          .items_center()
          .child(
            actionButton(
              {
                id: "replace-match",
                label: "This match",
                title: "Replace match",
                enabled: selectedKind === "match" && canAct,
                onClick: () => dispatch({ type: "replaceMatchAsked" }),
              },
              t,
            ),
          )
          .child(
            actionButton(
              {
                id: "replace-file",
                label: "This file",
                title: "Replace in file",
                enabled: selectedKind !== undefined && canAct,
                onClick: () => dispatch({ type: "replaceFileAsked" }),
              },
              t,
            ),
          )
          .child(
            actionButton(
              {
                id: "replace-all",
                label: "All files",
                title: "Replace All",
                enabled: canAct,
                onClick: () => dispatch({ type: "replaceAllAsked" }),
              },
              t,
            ),
          ),
      ),
    )
    .when(model.confirm !== undefined, (el) => el.child(question(view, t)));
}
