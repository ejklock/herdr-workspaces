// The header of the pane: the file's name, what changed in it, the buttons that step through the changes, turn wrapping on and
// off and open the file in the editor. Elements only.
import { div } from "gpui-kit";
import type { Element } from "gpui-kit";
import { h_flex } from "gpui-base";
import { isNewFile, openButtonLabel, stepsOf, stops } from "#changes/nav.ts";
import { shortCommitOf } from "#kernel/view-targets.ts";
import type { DiffPaneModel, DiffPaneMsg } from "../model.ts";
import { color, icon, type Paint } from "./paint.ts";

const BUTTON_SIZE = 26;

type Dispatch = (msg: DiffPaneMsg) => void;

/** What a header button shows and does. */
type ButtonSpec = {
  readonly id: string;
  /** The Lucide icon of this mod's folder, drawn in the button's color. */
  readonly icon: string;
  readonly enabled: boolean;
  readonly onClick: () => void;
  readonly background?: string;
  /** The button's tooltip and accessible name. */
  readonly label: string;
};

function button(spec: ButtonSpec, paint: Paint): Element {
  const tone = spec.enabled ? color(paint, "foreground") : color(paint, "dim");
  return div()
    .id(spec.id)
    .w(BUTTON_SIZE)
    .h(BUTTON_SIZE)
    .flex_none()
    .flex()
    .items_center()
    .justify_center()
    .rounded(6)
    .bg(color(paint, spec.background ?? "raised"))
    .text_color(tone)
    .when(spec.enabled, (el) =>
      el
        .cursor_pointer()
        .hover((s) => s.bg(color(paint, "hover")))
        .on_click(() => spec.onClick()),
    )
    .accessibility_label(spec.label)
    .tooltip(spec.label)
    .child(icon(spec.icon, 16, tone));
}

/** The file's folder in the dim color and its name in bold, with the line a file shown at a line is on, and the commit a diff of a commit is of. */
function title(model: DiffPaneModel, paint: Paint): Element {
  const { target } = model;
  const path = target?.path ?? "Diff";
  const slash = path.lastIndexOf("/");
  const place = target?.kind === "at" ? `:${target.line + 1}` : target?.kind === "replace" ? " (Replace Preview)" : "";
  const bar = h_flex().flex_1().min_w(0).overflow_hidden();
  if (slash >= 0) {
    bar.child(
      div()
        .min_w(0)
        .truncate()
        .text_color(color(paint, "dim"))
        .child(path.slice(0, slash + 1)),
    );
  }
  bar.child(
    div()
      .flex_none()
      .whitespace_nowrap()
      .font_bold()
      .child(path.slice(slash + 1) + place),
  );
  const commit = shortCommitOf(target);
  if (commit === undefined) return bar;
  return bar.child(
    div()
      .flex_none()
      .ml(8)
      .px(6)
      .rounded(4)
      .bg(color(paint, "raised"))
      .text_size(11)
      .text_color(color(paint, "dim"))
      .child(commit),
  );
}

/** The `+n` and `−n` of the lines added and removed. */
function counts(model: DiffPaneModel, paint: Paint): Element[] {
  const added = model.rows.filter((row) => row.kind === "change" && row.right).length;
  const removed = model.rows.filter((row) => row.kind === "change" && row.left).length;
  return [
    div().flex_none().text_color(color(paint, "ansi2")).child(`+${added}`),
    div().flex_none().text_color(color(paint, "ansi1")).child(`\u2212${removed}`),
  ];
}

/** How many changes there are, or which one the cursor is on. */
function position(cursor: number | undefined, count: number): string {
  return cursor === undefined ? `${count} ${count === 1 ? "change" : "changes"}` : `${cursor + 1}/${count}`;
}

/** The button that turns long-line wrapping on and off, lit while wrapping. */
function wrapButton(model: DiffPaneModel, paint: Paint, dispatch: Dispatch): Element {
  return button(
    {
      id: "diff-wrap",
      icon: "text-wrap",
      enabled: true,
      onClick: () => dispatch({ type: "wrapToggled" }),
      background: model.wrap ? "selected" : "raised",
      label: "Wrap lines",
    },
    paint,
  );
}

/** What a diff's header adds after the title: the counts, the position and the two buttons that step through the changes. */
function stepping(model: DiffPaneModel, paint: Paint, dispatch: Dispatch): Element[] {
  const starts = stops(model.shown);
  const can = stepsOf(model.cursor, starts.length);
  return [
    ...(isNewFile(model.rows) ? [div().flex_none().text_color(color(paint, "ansi2")).child("New file")] : []),
    ...counts(model, paint),
    div().flex_none().text_color(color(paint, "dim")).child(position(model.cursor, starts.length)),
    button(
      {
        id: "diff-previous",
        icon: "arrow-up",
        enabled: can.previous,
        onClick: () => dispatch({ type: "stepped", direction: "previous" }),
        label: "Previous change",
      },
      paint,
    ),
    button(
      {
        id: "diff-next",
        icon: "arrow-down",
        enabled: can.next,
        onClick: () => dispatch({ type: "stepped", direction: "next" }),
        label: "Next change",
      },
      paint,
    ),
    wrapButton(model, paint, dispatch),
  ];
}

/**
 * The header bar.
 *
 * @param {DiffPaneModel} model - The pane's model.
 * @param {Paint} paint - The colors of the draw.
 * @param {Dispatch} dispatch - Sends a message to the program.
 * @returns {Element} The header's element.
 */
export function header(model: DiffPaneModel, paint: Paint, dispatch: Dispatch): Element {
  const { target } = model;
  const bar = h_flex()
    .h(36)
    .flex_none()
    .px(12)
    .gap(8)
    .items_center()
    .border_b(1)
    .border_color(color(paint, "border"))
    .child(title(model, paint));
  if (model.message === undefined) {
    if (target?.kind === "at") bar.child(wrapButton(model, paint, dispatch));
    else bar.children(stepping(model, paint, dispatch));
  }
  if (target && !model.deleted) {
    bar.child(
      button(
        {
          id: "diff-open",
          icon: "external-link",
          enabled: true,
          onClick: () => dispatch({ type: "openRequested" }),
          label: openButtonLabel(target.path, shortCommitOf(target) !== undefined),
        },
        paint,
      ),
    );
  }
  return bar;
}
