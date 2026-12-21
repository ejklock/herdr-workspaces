// The sent messages' part of the composer's program: which messages move where ↑ and ↓ stand among the messages the person
// sent, which commands write a message back into the field or place its caret, and where each key of the list of
// sub-agents goes. It calls the pure functions of `input-history.ts` and decides nothing of its own about which message an
// arrow brings back; what the field held is read at the press and comes in the message, never from a later read. Pure: it
// imports no Herdr and no kit.
import type { Browse, HistoryKey } from "#ui/composer/input-history.ts";
import { browseAfterEdit, pressHistoryKey, routeListKey } from "#ui/composer/input-history.ts";
import { followed } from "#ui/composer/menu-update.ts";
import type { ComposerModel, ComposerMsg, ComposerStep, HistoryReading, MenuSeen } from "#ui/composer/model.ts";

/** The messages that are the sent messages' own. */
export type HistoryMsg = Extract<ComposerMsg, { type: "historyKey" | "listKey" | "historyRecalled" | "historyPlaced" }>;

/**
 * @param {ComposerMsg} msg - A message of the composer's part of the program.
 * @returns {boolean} True when the message is the sent messages' own, which narrows it to `HistoryMsg`.
 */
export const isHistoryMsg = (msg: ComposerMsg): msg is HistoryMsg =>
  msg.type.startsWith("history") || msg.type === "listKey";

/** The composer with another browsing for the terminal; the same composer when it is the same, so nothing is drawn again. */
function withBrowse(model: ComposerModel, terminal: string, browse: Browse): ComposerModel {
  if (model.browsing.get(terminal) === browse) return model;
  const browsing = new Map(model.browsing);
  if (browse === undefined) browsing.delete(terminal);
  else browsing.set(terminal, browse);
  return { ...model, browsing };
}

/**
 * The composer once the field's text changed: the browsing of the terminal whose draft the field holds goes on while the
 * field still shows the message the arrows brought, and ends once the person edits it. A change of a field that holds no
 * terminal's draft, or of a terminal that has no browsing, leaves them all as they are.
 *
 * @param {ComposerModel} model - The composer before.
 * @param {string | undefined} terminal - The terminal whose draft the field holds.
 * @param {string} text - The field's text now.
 * @returns {ComposerModel} The composer after, the same one when no browsing ended.
 */
export function editedField(model: ComposerModel, terminal: string | undefined, text: string): ComposerModel {
  if (terminal === undefined || !model.browsing.has(terminal)) return model;
  return withBrowse(model, terminal, browseAfterEdit(model.browsing.get(terminal), text));
}

/** What an arrow does to the browsing and to the field: asks for a caret, or for a message to be written. */
function pressed(model: ComposerModel, key: HistoryKey, reading: HistoryReading): ComposerStep {
  const { terminal, text, selection, sent } = reading;
  if (terminal === undefined) return [model, []];
  const before = model.browsing.get(terminal);
  // A send or a switch of terminal can empty the field without a change event: browsing goes on only over its own text.
  const press = pressHistoryKey(
    {
      text,
      caret: key === "up" ? selection.start : selection.end,
      browse: browseAfterEdit(before, text),
      entries: sent,
    },
    key,
  );
  if (press.kind === "caret") return [model, [{ type: "composer.placeCaret", caret: press.caret }]];
  return [
    withBrowse(model, terminal, press.browse),
    [{ type: "composer.recall", terminal, from: text, text: press.text, caret: press.caret, before }],
  ];
}

/** The composer after what the field held changed at an answer: the menu follows it and the card is drawn again. */
function answered(model: ComposerModel, seen: MenuSeen): ComposerStep {
  const next = followed(model, seen);
  return [{ ...next.model, changes: next.model.changes + 1 }, next.reads];
}

/**
 * The composer and the commands after one message of the sent messages' arrows or of the list's keys. A recall is taken
 * as landed from the press, so the browsing is the model's the moment the arrow is pressed; the answer of a recall that
 * did not land gives back the browsing it replaced.
 *
 * @param {ComposerModel} model - The composer before.
 * @param {HistoryMsg} msg - The message.
 * @returns {ComposerStep} The composer after, the same one when nothing is to be drawn, and the commands to run.
 */
export function updateHistory(model: ComposerModel, msg: HistoryMsg): ComposerStep {
  switch (msg.type) {
    case "historyKey":
      return pressed(model, msg.key, msg);
    case "listKey": {
      const route = routeListKey(msg.key, msg.highlighted, msg.sent.length);
      return route === "history" ? pressed(model, "up", msg) : [model, [{ type: "composer.listKey", key: route }]];
    }
    case "historyRecalled":
      return answered(msg.landed ? model : withBrowse(model, msg.terminal, msg.before), msg.seen);
    case "historyPlaced":
      return answered(model, msg.seen);
  }
}
