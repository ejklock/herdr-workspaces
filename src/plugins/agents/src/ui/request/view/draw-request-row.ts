// Draws what the agent asked of the person as one row of the conversation, as the approved prototype draws it: a
// bordered box with the request's icon, its title in bold and a short detail, and under it each question with its
// answer. While the agent waits the icon takes the needs-you color; once answered or approved the ran color; once
// declined, rejected or denied the muted one. It draws only the row the port's values made, never the call's input.
import { div, svg } from "gpui-kit";
import type { Element } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { TOOL_RAN_THEME_KEY, type Palette } from "@herdr-ade/look";
import type { RequestRow } from "#chat-view/rows.ts";

const ROW_RADIUS = 12;
const TITLE_TEXT = 13;
const DETAIL_TEXT = 12.5;
const ICON = 14;

const ICONS: Readonly<Record<RequestRow["request"], string>> = {
  questions: "circle-help",
  plan: "square-pen",
  permission: "square-terminal",
};

/** The icon's color: the needs-you color while it waits, the ran color once answered or approved, muted otherwise. */
function tone(row: RequestRow): string {
  if (row.state === "waiting") return "blocked";
  return row.state === "answered" || row.state === "approved" ? TOOL_RAN_THEME_KEY : "muted";
}

/** One question's line: its name, muted, and its answer; "Skipped" in the faint color. */
function answerLine(palette: Palette, id: string, index: number, entry: RequestRow["answers"][number]): Element {
  const skipped = entry.answer === "Skipped";
  return h_flex()
    .id(`${id}-answer-${index}`)
    .w_full()
    .min_w(0)
    .gap(10)
    .items_start()
    .child(div().flex_shrink_0().text_size(DETAIL_TEXT).text_color(palette.get("muted")).child(entry.label))
    .child(
      div()
        .flex_1()
        .min_w(0)
        .text_size(DETAIL_TEXT)
        .text_color(palette.get(skipped ? "dim" : "foreground"))
        .child(entry.answer),
    );
}

/**
 * The row of a request the agent made of the person.
 *
 * @param {Palette} palette - The theme's colors.
 * @param {RequestRow} row - The request as the rows made it from the port's view.
 * @returns {Element} The bordered box: the icon, the title, the detail, and each question with its answer.
 */
export function drawRequestRow(palette: Palette, row: RequestRow): Element {
  const id = `chat-request-row-${row.id}`;
  const head = h_flex()
    .id(`${id}-head`)
    .w_full()
    .min_w(0)
    .items_center()
    .gap(8)
    .child(
      svg(`mods/chat-view/${ICONS[row.request]}.svg`)
        .flex_shrink_0()
        .size(ICON)
        .text_color(palette.get(tone(row))),
    )
    .child(
      div()
        .flex_shrink_0()
        .text_size(TITLE_TEXT)
        .font_semibold()
        .text_color(palette.get("foreground"))
        .child(row.title),
    )
    .children(
      row.detail === undefined
        ? []
        : [div().min_w(0).truncate().text_size(DETAIL_TEXT).text_color(palette.get("muted")).child(row.detail)],
    );
  return v_flex()
    .id(id)
    .w_full()
    .gap(6)
    .px(14)
    .py(10)
    .rounded(ROW_RADIUS)
    .border(1)
    .border_color(palette.get("border"))
    .child(head)
    .children(row.answers.map((entry, index) => answerLine(palette, id, index, entry)));
}
