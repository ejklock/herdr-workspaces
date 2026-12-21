// The sent messages' part of the composer's program: which messages move where ↑ and ↓ stand among the messages the person
// sent, which commands write a message back into the field or place its caret, and where each key of the list of
// sub-agents goes. It calls the pure functions of `input-history.ts` and decides nothing of its own about which message an
// arrow brings back; what the field held is read at the press and comes in the message, never from a later read, except that
// a recall asked of the field and not yet written is what a second press finds there. Pure: it imports no Herdr and no kit.
import type { Browse, HistoryKey } from "#ui/composer/input-history.ts";
import { browseAfterEdit, pressHistoryKey, routeListKey } from "#ui/composer/input-history.ts";
import { highlightedIn, listStep, withoutHighlight } from "#ui/composer/list-update.ts";
import { followed, pressedKey } from "#ui/composer/menu-update.ts";
import type {
  ComposerModel,
  ComposerMsg,
  ComposerStep,
  HistoryReading,
  MenuSeen,
  Recalling,
} from "#ui/composer/model.ts";
import { pressKeyedList } from "#chat-view/subagent-keys.ts";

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

/** The composer with the recalls in flight for the terminal; the same composer when they are the same. */
function withRecalling(model: ComposerModel, terminal: string, recalling: Recalling | undefined): ComposerModel {
  if (model.recalling.get(terminal) === recalling) return model;
  const next = new Map(model.recalling);
  if (recalling === undefined) next.delete(terminal);
  else next.set(terminal, recalling);
  return { ...model, recalling: next };
}

/**
 * The composer once the field's text changed: the browsing of the terminal whose draft the field holds goes on while the
 * field still shows the message the arrows brought, and ends once the person edits it. A change that is a recall's own
 * writing leaves the browsing as it is: the field is written one recall at a time, and each writing is heard after the
 * browsing already stands for the last of them. A change of a field that holds no terminal's draft, or of a terminal that
 * has no browsing, leaves them all as they are.
 *
 * @param {ComposerModel} model - The composer before.
 * @param {string | undefined} terminal - The terminal whose draft the field holds.
 * @param {string} text - The field's text now.
 * @returns {ComposerModel} The composer after, the same one when no browsing ended.
 */
export function editedField(model: ComposerModel, terminal: string | undefined, text: string): ComposerModel {
  if (terminal === undefined) return model;
  const recalling = model.recalling.get(terminal);
  if (recalling?.stale.includes(text) === true) return model;
  const settled = recalling === undefined ? model : withRecalling(model, terminal, undefined);
  if (!settled.browsing.has(terminal)) return settled;
  return withBrowse(settled, terminal, browseAfterEdit(settled.browsing.get(terminal), text));
}

/**
 * What a press finds in the field: its text and caret, every text the field may hold until the recalls in flight are
 * written, and the recalls in flight when the press goes on from them.
 */
type Found = {
  readonly text: string;
  readonly start: number;
  readonly end: number;
  readonly stale: readonly string[];
  readonly flight: Recalling | undefined;
};

/** The field as a press finds it: what the recalls in flight will write while the field still holds what they were asked from, else what the press read. */
function found(model: ComposerModel, terminal: string, reading: HistoryReading): Found {
  const flight = model.recalling.get(terminal);
  const { text, selection } = reading;
  if (flight?.stale.includes(text) === true)
    return { text: flight.text, start: flight.caret, end: flight.caret, stale: [...flight.stale, flight.text], flight };
  return { text, start: selection.start, end: selection.end, stale: [text], flight: undefined };
}

/** What an arrow does to the browsing and to the field: asks for a caret, or for a message to be written. */
function pressed(model: ComposerModel, key: HistoryKey, reading: HistoryReading): ComposerStep {
  const { terminal, sent } = reading;
  if (terminal === undefined) return [model, []];
  const field = found(model, terminal, reading);
  const before = model.browsing.get(terminal);
  // A send or a switch of terminal can empty the field without a change event: browsing goes on only over its own text.
  const press = pressHistoryKey(
    {
      text: field.text,
      caret: key === "up" ? field.start : field.end,
      browse: browseAfterEdit(before, field.text),
      entries: sent,
    },
    key,
  );
  if (press.kind === "caret") {
    const moved =
      field.flight === undefined ? model : withRecalling(model, terminal, { ...field.flight, caret: press.caret });
    return [moved, [{ type: "composer.placeCaret", caret: press.caret }]];
  }
  const asked = withRecalling(model, terminal, { stale: field.stale, text: press.text, caret: press.caret });
  return [
    withoutHighlight(withBrowse(asked, terminal, press.browse)),
    [{ type: "composer.recall", terminal, from: field.text, text: press.text, caret: press.caret, before }],
  ];
}

/** The composer after what the field held changed at an answer: the menu follows it and the card is drawn again. */
function answered(model: ComposerModel, seen: MenuSeen): ComposerStep {
  const next = followed(model, seen);
  return [{ ...next.model, changes: next.model.changes + 1 }, next.reads];
}

/** A key of the list of sub-agents that the field took: a recall, a highlight, an entry opened, or Enter left to the field. */
function listed(model: ComposerModel, msg: Extract<HistoryMsg, { type: "listKey" }>): ComposerStep {
  const held = highlightedIn(model, msg.entries);
  const route = routeListKey(msg.key, held, msg.sent.length);
  if (route === "history") return pressed(model, "up", msg);
  const press = pressKeyedList(msg.entries, held, route);
  if (press.kind !== "unhandled") return listStep(model, press);
  if (route !== "enter") return [model, []];
  // Enter that no entry takes is the field's own Enter: the menu, which is closed while the list takes keys, leaves it to the card.
  const next = followed(model, msg.menu);
  const [after, commands] = pressedKey(next.model, "enter", msg.text);
  return [after, [...next.reads, ...commands]];
}

/**
 * The composer and the commands after one message of the sent messages' arrows or of the list's keys in the field. A
 * recall is taken as landed from the press, so the browsing is the model's the moment the arrow is pressed, and what the
 * field will hold is what a second press finds; the answer of a recall that did not land gives back the browsing it
 * replaced.
 *
 * @param {ComposerModel} model - The composer before.
 * @param {HistoryMsg} msg - The message.
 * @returns {ComposerStep} The composer after, the same one when nothing is to be drawn, and the commands to run.
 */
export function updateHistory(model: ComposerModel, msg: HistoryMsg): ComposerStep {
  switch (msg.type) {
    case "historyKey":
      return pressed(model, msg.key, msg);
    case "listKey":
      return listed(model, msg);
    case "historyRecalled": {
      const flight = model.recalling.get(msg.terminal);
      const settled = flight?.text === msg.text ? withRecalling(model, msg.terminal, undefined) : model;
      return answered(msg.landed ? settled : withBrowse(settled, msg.terminal, msg.before), msg.seen);
    }
    case "historyPlaced":
      return answered(model, msg.seen);
  }
}
