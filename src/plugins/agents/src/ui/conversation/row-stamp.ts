// What a row of the conversation is drawn from, in a short string: the rows of a turn are made anew at each line the agent
// writes, and two that draw the same are told by it. Pure: it imports no Herdr and no kit.
import type { ChatRow, FoldedRow, ToolResultRow } from "#chat-view/rows.ts";

/**
 * What changes in a call once it is written, whose input is complete before that.
 *
 * @param {ToolResultRow | undefined} result - The call's outcome; undefined while it runs.
 * @returns {string} The stamp.
 */
export const resultStamp = (result: ToolResultRow | undefined): string =>
  result === undefined ? "running" : `${result.failed}:${result.images.length}:${result.text.length}`;

/**
 * What a row's height depends on beside the column and what the person opened.
 *
 * @param {ChatRow | FoldedRow} row - The row.
 * @returns {string} The same for two rows of one id that draw the same.
 */
export function rowStamp(row: ChatRow | FoldedRow): string {
  switch (row.kind) {
    case "person":
      return `${row.text.length}:${row.images.length}`;
    case "agent-text":
      // An agent's text only grows while it is written, so its length tells two apart.
      return String(row.markdown.length);
    case "tool-group":
      return `${row.defaultOpen}|${row.calls.map(({ result }) => resultStamp(result)).join("|")}`;
    case "edit":
      return resultStamp(row.result);
    case "worked":
      return row.rows.map(rowStamp).join("|");
    case "notice":
      return row.text;
    case "request":
      return `${row.state}:${row.title}:${row.detail ?? ""}:${row.answers.map(({ answer }) => answer).join("|")}`;
    case "sub-agent":
      return `${row.state}:${row.summary ?? ""}`;
  }
}
