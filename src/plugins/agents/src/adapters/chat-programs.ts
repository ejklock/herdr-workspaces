// The programs the chat has an adapter for, by their key in Herdr's program table. The registry (`registry.ts`) picks
// its adapter by this key, and the chat toggle offers the chat button in a pane's header only on a terminal whose
// program is one of them. The list stands apart from the registry because the toggle's mod reads only the list: the
// registry holds each harness's whole adapter, which the toggle's bundle must not carry. A new agent joins the list
// below, and the type checker then asks for its chat support in the registry.
/** The key of Claude Code in Herdr's program table. */
export const CLAUDE_CODE_KEY = "claude";

/** The key of Pi in Herdr's program table. */
export const PI_KEY = "pi";

/**
 * Every program the chat offers its button on; the registry keys its chat support by this list's type. Pi's chat is
 * wired in the registry, but its key joins this list only once a Pi can be bound however it was started.
 */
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
