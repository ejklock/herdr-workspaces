// Which terminal the chat shows and its card acts for, from the model and what the field holds, and what the completion
// menu follows there. Pure: it imports no Herdr and no kit.
import type { ShownTerminal } from "#chat-view/session.ts";
import { shownTerminalOf } from "#chat-view/shown.ts";
import type { MenuSeen } from "#ui/composer/model.ts";
import type { FieldNow, Model } from "#ui/conversation/model.ts";

/**
 * The terminal the chat shows: the one its pane's props name, as the last reading of the app found it.
 *
 * @param {Pick<Model, "terminal" | "app" | "local">} model - The terminal named, its row in the app's list and the
 *   machines that run on this computer.
 * @returns {ShownTerminal | undefined} The terminal; undefined for a pane that names none, for one the app does not list
 *   and, for one on another machine, until the machines were listed.
 */
export function shownTerminal({
  terminal,
  app,
  local,
}: Pick<Model, "terminal" | "app" | "local">): ShownTerminal | undefined {
  return shownTerminalOf({
    terminal,
    terminals: app.row === undefined ? [] : [app.row],
    local: local && new Set(local),
  });
}

/**
 * The terminal the card is drawn for and acts on: the one whose draft the field holds, which is the shown terminal except
 * for the moment between a switch and the next fill, so a draft is never sent with another terminal's status.
 *
 * @param {Pick<Model, "terminal" | "app" | "local">} model - What says the terminal shown.
 * @param {string | undefined} held - The terminal whose draft the field holds; undefined until it was filled.
 * @returns {string | undefined} The terminal's address; undefined while the card acts for none.
 */
export const cardTerminalOf = (
  model: Pick<Model, "terminal" | "app" | "local">,
  held: string | undefined,
): string | undefined => held ?? shownTerminal(model)?.terminal;

/**
 * What the chat calls the agent it writes to: the program in the terminal shown.
 *
 * @param {Pick<Model, "terminal" | "app" | "local">} model - What says the terminal shown, with its row.
 * @returns {string} The program's name; "the agent" while no terminal is shown or its row names no program.
 */
export const agentNameOf = (model: Pick<Model, "terminal" | "app" | "local">): string =>
  (shownTerminal(model) && model.app.row?.program?.name) ?? "the agent";

/**
 * What the completion menu follows: the terminal whose draft the field holds, while the chat draws its conversation, with
 * the field's text and caret. In shell mode a slash starts a path and not a command, so the menu is given no text and
 * stays closed. A message the arrows brought back opens no menu while it is shown unchanged: the composer's part decides
 * that from where the arrows stand.
 *
 * @param {{ shown: string | undefined; conversation: boolean }} chat - The terminal shown and whether its conversation is drawn.
 * @param {FieldNow} field - What the field is now.
 * @returns {MenuSeen} What is followed; no terminal while the menu is to be closed.
 */
export function menuSeenOf(
  { shown, conversation }: { readonly shown: string | undefined; readonly conversation: boolean },
  { held, text, caret, shell, now }: FieldNow,
): MenuSeen {
  const terminal = conversation && held === shown ? held : undefined;
  return { terminal, draft: terminal !== undefined && shell ? "" : text, caret, now };
}
