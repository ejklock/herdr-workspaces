// The list of sub-agents under the card, and Esc, in the composer's program: which entry the keys highlighted, which keys
// open an entry, and what an Esc does. A key's highlight is the model's, so a second key pressed before the chat draws finds
// what the first one left; Esc is decided from the model and from what the chat saw at the press: the menu the last draw
// showed, or one an edit opened since, and the list's entries. It calls the pure functions of
// `#chat-view/subagent-keys.ts`, `escape-key.ts` and `menu.ts` and decides nothing of its own about which key does what;
// the time an Esc is judged by comes in each message, never from a clock. Pure: it imports no Herdr and no kit.
import { escapeAction, sameEscPress } from "#ui/composer/escape-key.ts";
import { menuView, pressMenu } from "#ui/composer/menu.ts";
import type { ComposerModel, ComposerMsg, ComposerStep } from "#ui/composer/model.ts";
import { pressKeyedList, type KeyedPress } from "#chat-view/subagent-keys.ts";

/** The messages that are the list's and Esc's own, besides the list's keys that come from the field. */
export type ListMsg = Extract<ComposerMsg, { type: "paneListKey" | "escape" | "escapeTaken" }>;

/**
 * @param {ComposerMsg} msg - A message of the composer's part of the program.
 * @returns {boolean} True when the message is the list's or Esc's own, which narrows it to `ListMsg`.
 */
export const isListMsg = (msg: ComposerMsg): msg is ListMsg =>
  msg.type === "paneListKey" || msg.type === "escape" || msg.type === "escapeTaken";

/** The composer with another highlight; the same composer when it is the same, so nothing is drawn again. */
function withHighlight(model: ComposerModel, highlighted: string | undefined): ComposerModel {
  return model.highlighted === highlighted ? model : { ...model, highlighted };
}

/**
 * The composer with the highlight cleared, the same composer when none was set.
 *
 * @param {ComposerModel} model - The composer before.
 * @returns {ComposerModel} The composer after.
 */
export const withoutHighlight = (model: ComposerModel): ComposerModel => withHighlight(model, undefined);

/**
 * The highlighted entry's key while the list still holds it: an entry that left the list counts as none.
 *
 * @param {ComposerModel} model - The composer.
 * @param {readonly string[]} entries - The list's entries in order: `MAIN_ENTRY`, then each sub-agent's call id.
 * @returns {string | undefined} The key; undefined while none is highlighted.
 */
export function highlightedIn(model: ComposerModel, entries: readonly string[]): string | undefined {
  return model.highlighted !== undefined && entries.includes(model.highlighted) ? model.highlighted : undefined;
}

/**
 * The composer and the commands after a key that the list took: a new highlight, or the opening of an entry.
 *
 * @param {ComposerModel} model - The composer before.
 * @param {Exclude<KeyedPress, { kind: "unhandled" }>} press - What the key does to the list.
 * @returns {ComposerStep} The composer after and the commands to run.
 */
export function listStep(model: ComposerModel, press: Exclude<KeyedPress, { kind: "unhandled" }>): ComposerStep {
  if (press.kind === "highlight") return [withHighlight(model, press.key), []];
  return [withoutHighlight(model), [{ type: "composer.openEntry", key: press.key }]];
}

/**
 * Whether an open menu is there for Esc to close: as the last draw showed it, or opened since. While the card's field is
 * not drawn no menu is on the screen, so an open one stays as it is and takes no Esc.
 */
const menuTakes = (model: ComposerModel, msg: Extract<ListMsg, { type: "escape" }>): boolean =>
  msg.fieldDrawn && (msg.menuOpen || menuView(model.menu).kind !== "closed");

/**
 * What Esc does for what the chat saw at the press, in the order `escapeAction` says. A menu that opened after the last
 * draw has no key of its own on the screen yet, so this Esc closes it; one the last draw showed is closed by its own key.
 */
function escaped(model: ComposerModel, msg: Extract<ListMsg, { type: "escape" }>): ComposerStep {
  if (sameEscPress(model.lastEscAt, msg.at)) return [model, []];
  const stamped: ComposerModel = { ...model, lastEscAt: msg.at };
  const action = escapeAction({
    menuOpen: menuTakes(model, msg),
    highlighted: highlightedIn(model, msg.entries) !== undefined,
    subAgentShown: msg.subAgentShown,
    pinned: msg.pinned,
    stopping: msg.stopping,
    status: msg.status,
  });
  switch (action) {
    case "clear-highlight":
      return [withoutHighlight(stamped), []];
    case "leave-sub-agent":
      return [stamped, [{ type: "composer.leaveSubAgent" }]];
    case "interrupt":
      return [
        stamped,
        msg.terminal === undefined ? [] : [{ type: "composer.interrupt", terminal: msg.terminal, status: msg.status }],
      ];
    case "close-menu":
      return [msg.menuOpen ? stamped : { ...stamped, menu: pressMenu(model.menu, "escape").model }, []];
    case "none":
      return [stamped, []];
  }
}

/**
 * The composer and the commands after one message of the list's keys in a view that draws no field, or of Esc.
 *
 * @param {ComposerModel} model - The composer before.
 * @param {ListMsg} msg - The message.
 * @returns {ComposerStep} The composer after, the same one when nothing is to be drawn, and the commands to run.
 */
export function updateList(model: ComposerModel, msg: ListMsg): ComposerStep {
  switch (msg.type) {
    case "paneListKey": {
      const press = pressKeyedList(msg.entries, highlightedIn(model, msg.entries), msg.key);
      return press.kind === "unhandled" ? [model, []] : listStep(model, press);
    }
    case "escape":
      return escaped(model, msg);
    case "escapeTaken":
      return [{ ...model, lastEscAt: msg.at }, []];
  }
}
