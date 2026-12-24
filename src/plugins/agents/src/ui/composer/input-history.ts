// ↑ and ↓ in the card's field bring back the messages the person sent, newest first, as a shell does. ↑ on the draft's
// first line (an empty draft has only that one) replaces the draft with the previous message, and again with an older
// one; ↓ on the last line goes newer, and past the newest gives back the draft the person had before browsing. On any
// other line the arrows move the caret a line, at the same column or the line's end. The messages come from the
// transcript, so they survive closing the chat, and from the messages still pending after it. An edit to a message
// brought back ends the browsing: the edited text is the draft. Pure: the composer's program keeps the browsing (`history-update.ts`) and its commands write the field.

import type { Body, Turn } from "@herdr-ade/agent-port";
import type { ListKey } from "#chat-view/subagent-keys.ts";

/** The arrow pressed. */
export type HistoryKey = "up" | "down";

/**
 * Where the browsing stands: the message the field shows (0 is the newest), the draft to give back past the newest,
 * and the text the arrows put in the field. Undefined while the person is not browsing.
 */
export type Browse = { index: number; saved: string; shown: string } | undefined;

/** The field and the sent messages, newest first, when an arrow is pressed. */
export type HistoryNow = { text: string; caret: number; browse: Browse; entries: readonly string[] };

/** What an arrow does: moves the caret, or puts a message (or the saved draft) in the field with the caret and browsing it leaves. */
export type HistoryPress =
  | { kind: "caret"; caret: number }
  | { kind: "recall"; text: string; caret: number; browse: Browse };

/**
 * The messages the arrows bring back, newest first: each whole message the person wrote in the turns, then the ones
 * sent from the card that the transcript does not hold yet. A blank message, one the transcript holds only in part and
 * a message equal to the one before it are left out.
 *
 * @param {readonly Turn[]} turns - The conversation's loaded turns, oldest first.
 * @param {readonly string[]} pending - The texts sent from the card and still pending, in the order sent.
 * @returns {string[]} The messages, newest first.
 */
export function historyOf(turns: readonly Turn[], pending: readonly string[]): string[] {
  const sent: string[] = [];
  for (const turn of turns) for (const item of turn.items) if (item.kind === "person") sent.push(wholeText(item.body));
  sent.push(...pending);
  const entries: string[] = [];
  for (const text of sent) if (text.trim() !== "" && text !== entries.at(-1)) entries.push(text);
  return entries.reverse();
}

/** The text of a body, or "" when a part of it was left out. */
function wholeText(body: Body): string {
  let text = "";
  for (const part of body) {
    if (part.kind !== "text") return "";
    text += part.text;
  }
  return text;
}

/**
 * What an arrow does in the field.
 *
 * @param {HistoryNow} now - The field's text and caret (UTF-16 offsets), the browsing, and the sent messages, newest first.
 * @param {HistoryKey} key - The arrow pressed.
 * @returns {HistoryPress} The caret's new place, or the text to put in the field.
 */
export function pressHistoryKey(now: HistoryNow, key: HistoryKey): HistoryPress {
  const { text, caret, browse, entries } = now;
  const start = lineStart(text, caret);
  if (key === "up") {
    if (start > 0)
      return { kind: "caret", caret: sameColumn(text, start - 1 - lineLength(text, start - 1, true), caret - start) };
    const older = browse === undefined ? 0 : browse.index + 1;
    if (older >= entries.length) return { kind: "caret", caret: 0 };
    return recall(entries[older] ?? "", older, browse?.saved ?? text, firstLineEnd);
  }
  const end = text.indexOf("\n", caret);
  if (end >= 0) return { kind: "caret", caret: sameColumn(text, end + 1, caret - start) };
  if (browse === undefined) return { kind: "caret", caret: text.length };
  if (browse.index === 0) return { kind: "recall", text: browse.saved, caret: browse.saved.length, browse: undefined };
  return recall(entries[browse.index - 1] ?? "", browse.index - 1, browse.saved, (whole) => whole.length);
}

/** The press that puts message `index` in the field, the caret where `caretOf` says. */
function recall(text: string, index: number, saved: string, caretOf: (text: string) => number): HistoryPress {
  return { kind: "recall", text, caret: caretOf(text), browse: { index, saved, shown: text } };
}

/** The offset where the line holding offset `at` starts; 0 at the text's start, whatever its first character is. */
function lineStart(text: string, at: number): number {
  return at <= 0 ? 0 : text.lastIndexOf("\n", at - 1) + 1;
}

/**
 * Whether the caret is on the text's first line, which ↑ leaves.
 *
 * @param {string} text - The field's text.
 * @param {number} caret - The caret's UTF-16 offset in it.
 * @returns {boolean} True when no line break comes before the caret.
 */
export function onFirstLine(text: string, caret: number): boolean {
  return lineStart(text, caret) === 0;
}

/** The end of a text's first line, where ↑ leaves the caret so the next ↑ goes on. */
function firstLineEnd(text: string): number {
  const end = text.indexOf("\n");
  return end < 0 ? text.length : end;
}

/** The length of the line that holds offset `at`, counted back from `at` when `back` (at is that line's end). */
function lineLength(text: string, at: number, back: boolean): number {
  if (back) return at - lineStart(text, at);
  const end = text.indexOf("\n", at);
  return (end < 0 ? text.length : end) - at;
}

/** The offset at `column` on the line starting at `lineStart`, or that line's end when it is shorter. */
function sameColumn(text: string, lineStart: number, column: number): number {
  return lineStart + Math.min(column, lineLength(text, lineStart, false));
}

/**
 * The browsing after the field's text changed: it goes on while the field holds what the arrows put there, and ends
 * once the person edits it, so the edited text is the draft that is sent.
 *
 * @param {Browse} browse - The browsing before the change.
 * @param {string} text - The field's text now.
 * @returns {Browse} The browsing kept, or undefined.
 */
export function browseAfterEdit(browse: Browse, text: string): Browse {
  return browse !== undefined && browse.shown === text ? browse : undefined;
}

/**
 * Whether the field takes ↑ and ↓ for the sent messages now: while the completion menu is closed, the list of
 * sub-agents does not take the arrows (the list hands ↑ over itself; see `routeListKey`), and the field is empty or
 * still shows the message the arrows brought back. Over a draft the person typed or edited the field keeps its own
 * arrows, which move the caret across its wrapped rows; the view cannot see those rows.
 *
 * @param {{ menuOpen: boolean; listKeys: boolean; text: string; browse: Browse }} now - Whether the menu is open,
 *   whether the list takes the arrows, the field's text and the browsing.
 * @returns {boolean} True when the field takes them.
 */
export function historyKeysLive(now: { menuOpen: boolean; listKeys: boolean; text: string; browse: Browse }): boolean {
  return !now.menuOpen && !now.listKeys && (now.text === "" || now.browse?.shown === now.text);
}

/**
 * Where a key goes while the list of sub-agents takes the keys (an empty field). With nothing highlighted ↑ brings
 * back the newest sent message when there is one, and ↓ enters the list at its last entry as ↑ did before; with an
 * entry highlighted every key stays the list's.
 *
 * @param {ListKey} key - The key pressed.
 * @param {string | undefined} highlighted - The highlighted entry's key; undefined while none is.
 * @param {number} sent - How many sent messages the arrows can bring back.
 * @returns {"history" | ListKey} "history" for the field's ↑, else the key the list takes.
 */
export function routeListKey(key: ListKey, highlighted: string | undefined, sent: number): "history" | ListKey {
  if (highlighted !== undefined) return key;
  if (key === "up") return sent > 0 ? "history" : "up";
  return key === "down" ? "up" : key;
}
