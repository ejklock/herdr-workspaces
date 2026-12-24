// The completion menu's part of the composer's program: which messages move the menu, and which reads and picks it asks
// for. It calls the pure functions of `menu.ts` and decides nothing of its own about ranking, freshness or scrolling; the
// time a read is judged by comes in each message, never from a clock. Pure: it imports no Herdr and no kit.
import {
  askMenuCommands,
  finishMenuRead,
  followMenu,
  pickMenuRow,
  pressMenu,
  reopenMenu,
  retainMenu,
  takeMenuRead,
  type MenuKey,
  type MenuModel,
  type MenuPress,
} from "#ui/composer/menu.ts";
import {
  browseOf,
  type ComposerModel,
  type ComposerMsg,
  type ComposerStep,
  type FieldCommand,
  type MenuCommand,
  type MenuSeen,
} from "#ui/composer/model.ts";

/** The messages that are the menu's own. */
export type MenuMsg = Extract<
  ComposerMsg,
  { type: "menuFollow" | "menuKey" | "menuRow" | "menuAnswered" | "menuPicked" | "menuRetain" }
>;

/**
 * @param {ComposerMsg} msg - A message of the composer's part of the program.
 * @returns {boolean} True when the message is the menu's own, which narrows it to `MenuMsg`.
 */
export const isMenuMsg = (msg: ComposerMsg): msg is MenuMsg => msg.type.startsWith("menu");

/** The composer with another menu; the same composer when the menu is the same, so nothing is drawn again. */
function withMenu(model: ComposerModel, menu: MenuModel): ComposerModel {
  return menu === model.menu ? model : { ...model, menu };
}

/**
 * The composer once its menu follows what the field holds, with the reads the menu asks for: the one the menu just
 * opened for, and the commands of a terminal just shown. A message the arrows brought back opens no menu while the field
 * shows it unchanged, wherever the caret is, so the menu follows no text then.
 *
 * @param {ComposerModel} model - The composer before.
 * @param {MenuSeen} seen - What the field held, and when.
 * @returns {{ model: ComposerModel; reads: readonly MenuCommand[] }} The composer after, the same one when nothing changed, and the reads to run.
 */
export function followed(
  model: ComposerModel,
  seen: MenuSeen,
): { readonly model: ComposerModel; readonly reads: readonly MenuCommand[] } {
  const quiet = browseOf(model, seen.terminal)?.shown === seen.draft;
  const opened = takeMenuRead(followMenu(model.menu, seen.terminal, quiet ? "" : seen.draft, seen.caret), seen.now);
  const asked = askMenuCommands(opened.model, seen.now);
  const reads = [opened.ticket, asked.ticket].flatMap((ticket): MenuCommand[] =>
    ticket === undefined ? [] : [{ type: "composer.readList", ticket }],
  );
  return { model: withMenu(model, asked.model), reads };
}

/** What a key found at the press: the terminal the card acted for and the text the field held. */
type PressedField = { readonly terminal: string | undefined; readonly text: string };

/** What a key or a click that did not pick asks of the card: Enter that the menu left is the card's to send. */
function afterPress(
  menu: MenuModel,
  press: MenuPress,
  key: MenuKey | undefined,
  { terminal, text }: PressedField,
): readonly (FieldCommand | MenuCommand)[] {
  if (press.kind === "picked") {
    return menu.terminal === undefined
      ? []
      : [
          {
            type: "composer.pickRow",
            terminal: menu.terminal,
            from: menu.draft,
            text: press.text,
            caret: press.caret,
          },
        ];
  }
  return press.kind === "unhandled" && key === "enter" ? [{ type: "composer.enterKey", terminal, text }] : [];
}

/**
 * What a key does to the menu as it stands: the menu takes it, picks a row, or leaves Enter to be sent.
 *
 * @param {ComposerModel} model - The composer, with its menu already following the field.
 * @param {MenuKey} key - The key pressed.
 * @param {PressedField} field - The terminal the card acted for and what the field held, which a send carries.
 * @returns {ComposerStep} The composer after and the commands to run.
 */
export function pressedKey(model: ComposerModel, key: MenuKey, field: PressedField): ComposerStep {
  const done = pressMenu(model.menu, key);
  return [withMenu(model, done.model), afterPress(model.menu, done.press, key, field)];
}

/** The composer and the commands after a pick that was asked of the field ended. */
function picked(model: ComposerModel, landed: boolean, seen: MenuSeen): ComposerStep {
  const base = landed ? model : withMenu(model, reopenMenu(model.menu));
  const next = followed(base, seen);
  return [next.model, next.reads];
}

/**
 * The composer and the commands after one message of the menu.
 *
 * @param {ComposerModel} model - The composer before.
 * @param {MenuMsg} msg - The menu's message.
 * @returns {ComposerStep} The composer after, the same one when the menu stayed as it was, and the commands to run.
 */
export function updateMenu(model: ComposerModel, msg: MenuMsg): ComposerStep {
  switch (msg.type) {
    case "menuFollow": {
      const next = followed(model, msg.seen);
      return [next.model, next.reads];
    }
    case "menuKey": {
      const next = followed(model, msg.seen);
      const [after, commands] = pressedKey(next.model, msg.key, msg);
      return [after, [...next.reads, ...commands]];
    }
    case "menuRow": {
      const done = pickMenuRow(model.menu, msg.index);
      return [
        withMenu(model, done.model),
        afterPress(model.menu, done.press, undefined, { terminal: undefined, text: "" }),
      ];
    }
    case "menuAnswered":
      return [withMenu(model, finishMenuRead(model.menu, msg.ticket, msg.answer, msg.now).model), []];
    case "menuPicked":
      return picked(model, msg.landed, msg.seen);
    case "menuRetain":
      return [withMenu(model, retainMenu(model.menu, new Set(msg.terminals))), []];
  }
}
