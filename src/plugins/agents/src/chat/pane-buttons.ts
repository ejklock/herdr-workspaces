// The chat button each pane's header draws: the toggle decides which pane gets one and what it runs, and shares the
// list; the header (the agents plugin's clone of Herdr's `pane` header) only draws what it finds for its own pane.
import { CHAT_MOD, paneCommand } from "./pane-swap.ts";

/** The shared key the toggle lists the pane buttons under; the pane header reads it. */
export const PANE_BUTTONS_SHARED = "chat.pane-buttons";

/** The part of one entry of the app's pane list the buttons are decided from. */
export type ButtonPane = {
  pane: string;
  terminal: string | null;
  mod?: string | undefined;
  program?: { key: string } | null | undefined;
};

/** One pane's chat button: the icon's path, its accessible name, its tooltip and the command it runs. */
export type PaneButton = { icon: string; label: string; tooltip: string; command: string };

/**
 * The chat buttons of the pane headers: a terminal pane whose program the chat has an adapter for gets the button that
 * turns it into its chat, a chat pane the toggle opened gets the one that turns it back into its terminal, and no other
 * pane gets one. Both run the toggle on their own pane, whichever pane has the focus.
 *
 * @param {readonly ButtonPane[]} panes - Every pane, as listed now.
 * @param {ReadonlyMap<string, string>} chats - Each chat pane the toggle opened, with its terminal.
 * @param {(programKey: string) => boolean} hasChat - Whether the chat has an adapter for a program, by its key.
 * @param {(label: string) => string} tooltipFor - The text a button shows on hover, from its accessible name.
 * @returns {Record<string, PaneButton>} The button of each pane that has one, by pane.
 */
export function paneButtons(
  panes: readonly ButtonPane[],
  chats: ReadonlyMap<string, string>,
  hasChat: (programKey: string) => boolean,
  tooltipFor: (label: string) => string,
): Record<string, PaneButton> {
  const buttons: Record<string, PaneButton> = {};
  for (const row of panes) {
    const key = row.program?.key;
    if (row.terminal !== null && key !== undefined && hasChat(key)) {
      buttons[row.pane] = {
        icon: "mods/chat/message-square.svg",
        label: "Show chat",
        tooltip: tooltipFor("Show chat"),
        command: paneCommand(row.pane),
      };
    } else if (row.terminal === null && row.mod === CHAT_MOD && chats.has(row.pane)) {
      buttons[row.pane] = {
        icon: "mods/chat-view/square-terminal.svg",
        label: "Show terminal",
        tooltip: tooltipFor("Show terminal"),
        command: paneCommand(row.pane),
      };
    }
  }
  return buttons;
}
