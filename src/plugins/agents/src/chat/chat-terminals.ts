// The terminal behind each chat pane. Herdr gives a mod's pane no terminal, so no program, title nor status; whoever draws a pane
// or its tab reads them here from the terminal the chat stands in for. Pure: it imports nothing of Herdr or the kit.
import { parseChatPanePairs, shownAgentStatus } from "@herdr-ade/kernel";
import { programOf, type Status, type TerminalProgram } from "#chat-view/state.ts";

/** What a chat pane's terminal shows of itself. */
export type ChatTerminal = {
  readonly address: string;
  readonly title: string;
  readonly status: Status | undefined;
  readonly program: TerminalProgram | undefined;
};

/**
 * The terminal behind each chat pane the toggle opened. O(chats + terminals), and the terminals are read only while there is a
 * chat, since a view that reads them is drawn again when they change.
 *
 * @param {unknown} chatPanes - What the toggle shared under `CHAT_PANES_SHARED`.
 * @param {() => readonly Readonly<Record<string, unknown>>[]} terminals - Herdr's list of terminals, parked ones included.
 * @returns {ReadonlyMap<string, ChatTerminal>} The terminals by chat pane; none for a chat whose terminal is gone.
 */
export function chatTerminals(
  chatPanes: unknown,
  terminals: () => readonly Readonly<Record<string, unknown>>[],
): ReadonlyMap<string, ChatTerminal> {
  const pairs = parseChatPanePairs(chatPanes);
  if (pairs.length === 0) return new Map();
  const rows = new Map(terminals().map((row) => [row["address"], row]));
  return new Map(
    pairs.flatMap(([pane, address]) => {
      const row = rows.get(address);
      if (row === undefined) return [];
      const title = typeof row["title"] === "string" ? row["title"] : "";
      const program = programOf({ address, program: row["program"] });
      return [[pane, { address, title, status: shownAgentStatus(row), program }] as const];
    }),
  );
}

/**
 * The status to show of a chat that may be in front of the person: a turn that ends there is no news, and the chat marks it as
 * looked at, which comes back from the core a moment later.
 *
 * @param {Status | undefined} status - The status of the terminal behind the chat.
 * @param {boolean} looking - Whether the chat is on screen in the active window.
 * @returns {Status | undefined} The status, a done one as idle while the person looks.
 */
export const statusInFront = (status: Status | undefined, looking: boolean): Status | undefined =>
  looking && status === "done" ? "idle" : status;
