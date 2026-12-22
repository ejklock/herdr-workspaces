/** The shared key that lists the chat panes the chat toggle opened as [chat pane, terminal] pairs; the workspaces sidebar and the chat view read it. */
export const CHAT_PANES_SHARED = "chat.panes";

/** A chat pane and the terminal it stands in for. */
export type ChatPanePair = readonly [chatPane: string, terminal: string];

/**
 * The [chat pane, terminal] pairs a read of `CHAT_PANES_SHARED` holds.
 *
 * @param {unknown} value - What `shared(CHAT_PANES_SHARED)` returned.
 * @returns {ChatPanePair[]} Each entry that is a pair of two texts, in order; none when the value is missing or is not a list.
 */
export function parseChatPanePairs(value: unknown): ChatPanePair[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown): ChatPanePair[] =>
    Array.isArray(entry) && entry.length === 2 && typeof entry[0] === "string" && typeof entry[1] === "string"
      ? [[entry[0], entry[1]]]
      : [],
  );
}
