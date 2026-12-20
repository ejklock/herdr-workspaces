// The programs the chat has an adapter for, by their key in Herdr's program table. The chat view picks its adapter by
// this key (`chat-view/adapters.ts`), and the chat toggle offers the chat button in a pane's header only on a terminal
// whose program is one of them. A new agent joins the list below, and the type checker then asks for its adapter in
// every table of `chat-view/adapters.ts`.

/** The key of Claude Code in Herdr's program table. */
export const CLAUDE_CODE_KEY = "claude";

/** Every program the chat has an adapter for; `chat-view/adapters.ts` keys its tables by this list's type. */
export const CHAT_PROGRAM_KEYS = [CLAUDE_CODE_KEY] as const;

/** The key of a program the chat has an adapter for. */
export type ChatProgramKey = (typeof CHAT_PROGRAM_KEYS)[number];

/**
 * @param {string} programKey - The key of the program in Herdr's program table.
 * @returns {boolean} True when the chat has an adapter for the program, which narrows the key to `ChatProgramKey`.
 */
export function hasChatAdapter(programKey: string): programKey is ChatProgramKey {
  return (CHAT_PROGRAM_KEYS as readonly string[]).includes(programKey);
}
