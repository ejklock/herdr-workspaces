export type Binding = { section: string; keys: string; action: string };

/** The action a keys.json line names to reach this mod's toggle: `<mod>.<command>`. */
const TOGGLE_COMMAND = "chat.toggle";

/**
 * The text the chat button shows on hover: its purpose and the keys the person bound to it.
 *
 * @param {readonly Binding[]} bindings - Every key binding the app lists.
 * @returns {string} "Toggle chat", followed by the bound keys in parentheses when there are any.
 */
export function tooltipOf(bindings: readonly Binding[]): string {
  const keys = bindings.filter(binding => binding.action === TOGGLE_COMMAND).map(binding => binding.keys);
  return keys.length === 0 ? "Toggle chat" : `Toggle chat (${keys.join(", ")})`;
}
