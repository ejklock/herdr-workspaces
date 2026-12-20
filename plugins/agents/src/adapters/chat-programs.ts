// The programs the chat has an adapter for, by their key in Herdr's program table. The chat view picks its adapter by
// this key (`chat-view/adapters.ts`), and the chat toggle offers the chat button in a pane's header only on a terminal
// whose program is one of them; a new agent joins here and in `chat-view/adapters.ts`.

/** The key of Claude Code in Herdr's program table. */
export const CLAUDE_CODE_KEY = "claude";

/**
 * @param {string} programKey - The key of the program in Herdr's program table.
 * @returns {boolean} True when the chat has an adapter for the program.
 */
export function hasChatAdapter(programKey: string): boolean {
  return programKey === CLAUDE_CODE_KEY;
}
